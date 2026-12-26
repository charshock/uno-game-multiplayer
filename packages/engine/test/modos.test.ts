import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createGame,
  DEFAULT_CONFIG,
  legalActions,
  removePlayer,
  type Action,
  type Card,
  type GameConfig,
  type GameEvent,
  type GameState,
} from '../src/index.js';

let uid = 0;
const C = (color: Card['color'], kind: Card['kind'], value?: number): Card => ({
  id: `m${uid++}`,
  color,
  kind,
  value,
});

function cfg(partial: Partial<GameConfig> = {}): GameConfig {
  return {
    packs: { ...DEFAULT_CONFIG.packs, ...(partial.packs ?? {}) },
    modes: { ...DEFAULT_CONFIG.modes, ...(partial.modes ?? {}) },
    houseRules: { ...DEFAULT_CONFIG.houseRules, ...(partial.houseRules ?? {}) },
    handSize: partial.handSize ?? 7,
  };
}
const LIAR = cfg({ modes: { liar: true, noMercy: false } });
const MERCY = cfg({ modes: { liar: false, noMercy: true } });

function makeState(
  hands: Card[][],
  top: Card,
  config: GameConfig,
  opts: Partial<GameState> = {},
): GameState {
  const ids = hands.map((_, i) => `p${i}`);
  const base = createGame(ids, 7, config);
  base.players = ids.map((id, i) => ({
    id,
    hand: hands[i],
    connected: true,
    calledUno: false,
    eliminated: false,
  }));
  base.discardPile = [top];
  base.currentColor = top.color ?? 'red';
  base.turnIndex = 0;
  base.direction = 1;
  base.pendingDraw = 0;
  base.pendingKind = null;
  base.lastPenaltyValue = 0;
  base.pendingFromId = null;
  base.speedRemaining = 0;
  base.liarPending = null;
  base.faceDownTop = null;
  base.lastLiar = null;
  base.phase = 'awaitingPlay';
  base.drawnCardId = null;
  base.unoWindow = null;
  base.pendingWinnerId = null;
  base.roundWinnerId = null;
  Object.assign(base, opts);
  return base;
}

function ok(result: ReturnType<typeof applyAction>): GameState {
  if ('error' in result) throw new Error(`Error inesperado: ${result.error}`);
  return result.state;
}
function okEvents(result: ReturnType<typeof applyAction>): GameEvent[] {
  if ('error' in result) throw new Error(`Error inesperado: ${result.error}`);
  return result.events;
}
const manyCards = (n: number): Card[] =>
  Array.from({ length: n }, (_, i) => C('blue', 'number', i % 10));

describe('mentiroso: ventana, historial y carta oculta', () => {
  it('sin reto la carta sigue oculta y se coincide contra el anuncio, no contra la real', () => {
    const real = C('blue', 'number', 9);
    let s = makeState(
      [
        [real, C('red', 'number', 1)],
        [C('green', 'number', 2), C('green', 'number', 3)],
        [C('red', 'number', 7), C('blue', 'number', 7), C('yellow', 'number', 5), C('green', 'number', 1)],
      ],
      C('red', 'number', 4),
      LIAR,
    );
    // p0 miente: baja azul 9 anunciando rojo 5.
    s = ok(applyAction(s, {
      type: 'playFaceDown', playerId: 'p0', cardId: real.id,
      announced: { color: 'red', kind: 'number', value: 5 },
    }));
    expect(s.liarPending?.playerId).toBe('p0');
    // p1 no reta: roba (no tiene rojo ni 5) y la ventana cierra.
    const drawResult = applyAction(s, { type: 'drawCard', playerId: 'p1' });
    const events = okEvents(drawResult);
    s = ok(drawResult);
    if (s.phase === 'awaitingDrawPlay') {
      s = ok(applyAction(s, { type: 'passAfterDraw', playerId: 'p1' }));
    }
    expect(events.some((e) => e.type === 'liarAccepted')).toBe(true);
    expect(s.liarPending).toBeNull();
    expect(s.faceDownTop).toEqual({ color: 'red', kind: 'number', value: 5 });
    expect(s.lastLiar?.outcome).toBe('unchallenged');
    expect(s.lastLiar?.card).toBeNull(); // la real jamás se revela
    // Turno de p2: coincide rojo (anuncio) y 5 (anuncio), no azul ni 9.
    const legal = legalActions(s, 'p2')
      .filter((a) => a.type === 'playCard')
      .map((a) => (a as { cardId: string }).cardId);
    const hand = s.players[2].hand;
    expect(legal).toContain(hand[0].id); // rojo 7
    expect(legal).not.toContain(hand[1].id); // azul 7 (color real oculto)
    expect(legal).toContain(hand[2].id); // amarillo 5
    expect(legal).not.toContain(hand[3].id); // verde 1
    // Al bajar encima, el anuncio deja de mandar.
    s = ok(applyAction(s, { type: 'playCard', playerId: 'p2', cardId: hand[0].id }));
    expect(s.faceDownTop).toBeNull();
  });

  it('tras robar solo la robada puede bajar boca abajo', () => {
    const drawn = C('green', 'number', 8);
    const other = C('blue', 'number', 2);
    const s = makeState(
      [[drawn, other], [C('red', 'number', 1), C('red', 'number', 2)]],
      C('red', 'number', 4),
      LIAR,
      { phase: 'awaitingDrawPlay', drawnCardId: drawn.id },
    );
    const bad = applyAction(s, {
      type: 'playFaceDown', playerId: 'p0', cardId: other.id,
      announced: { color: 'red', kind: 'wild' },
    });
    expect('error' in bad).toBe(true);
    const legalFaceDown = legalActions(s, 'p0')
      .filter((a) => a.type === 'playFaceDown')
      .map((a) => (a as { cardId: string }).cardId);
    expect(legalFaceDown).toEqual([drawn.id]);
    const good = applyAction(s, {
      type: 'playFaceDown', playerId: 'p0', cardId: drawn.id,
      announced: { color: 'red', kind: 'wild' },
    });
    expect('error' in good).toBe(false);
  });

  it('mentira sobre castigo previo: se cancela lo anunciado y el mentiroso enfrenta lo de antes', () => {
    const real = C('green', 'number', 3);
    let s = makeState(
      [
        [C('red', 'number', 1), C('red', 'number', 2)],
        [real, C('blue', 'number', 6)],
        [C('yellow', 'number', 1), C('yellow', 'number', 2)],
      ],
      C('red', 'draw2'),
      LIAR,
      {
        turnIndex: 1,
        pendingDraw: 2,
        pendingKind: 'draw2',
        lastPenaltyValue: 2,
        pendingFromId: 'p0',
        phase: 'awaitingStack',
      },
    );
    // p1 anuncia +2 rojo pero baja un verde 3: castigo sube a 4, turno p2.
    s = ok(applyAction(s, {
      type: 'playFaceDown', playerId: 'p1', cardId: real.id,
      announced: { color: 'red', kind: 'draw2' },
    }));
    expect(s.pendingDraw).toBe(4);
    expect(s.players[s.turnIndex].id).toBe('p2');
    // p2 reta y acierta: p1 roba 4, el +2 anunciado se cancela y el +2
    // original lo enfrenta p1, no p2.
    s = ok(applyAction(s, { type: 'challengeLiar', playerId: 'p2' }));
    expect(s.pendingDraw).toBe(2);
    expect(s.players[s.turnIndex].id).toBe('p1');
    expect(s.phase).toBe('awaitingStack');
    expect(s.players[1].hand.length).toBe(1 + 4);
    expect(s.lastLiar?.outcome).toBe('lie');
    expect(s.lastLiar?.card?.id).toBe(real.id);
    expect(s.currentColor).toBe('green'); // color de la carta real
  });

  it('mentira con comodín real: el color anunciado se cancela y vuelve el anterior', () => {
    const real = C(null, 'wild');
    let s = makeState(
      [
        [real, C('red', 'number', 1)],
        [C('blue', 'number', 2), C('blue', 'number', 3)],
      ],
      C('red', 'number', 4),
      LIAR,
    );
    s = ok(applyAction(s, {
      type: 'playFaceDown', playerId: 'p0', cardId: real.id,
      announced: { color: 'blue', kind: 'number', value: 4 },
    }));
    expect(s.currentColor).toBe('blue');
    s = ok(applyAction(s, { type: 'challengeLiar', playerId: 'p1' }));
    expect(s.currentColor).toBe('red');
    expect(s.players[s.turnIndex].id).toBe('p1');
  });

  it('verdad con última carta: el acusador roba 4 y el mentiroso gana', () => {
    const real = C('red', 'number', 5);
    let s = makeState(
      [
        [real],
        [C('blue', 'number', 2), C('blue', 'number', 3)],
        [C('green', 'number', 1), C('green', 'number', 2)],
      ],
      C('red', 'number', 4),
      LIAR,
    );
    s = ok(applyAction(s, {
      type: 'playFaceDown', playerId: 'p0', cardId: real.id,
      announced: { color: 'red', kind: 'number', value: 5 },
    }));
    expect(s.pendingWinnerId).toBe('p0');
    const events = okEvents(applyAction(s, { type: 'challengeLiar', playerId: 'p1' }));
    s = ok(applyAction(s, { type: 'challengeLiar', playerId: 'p1' }));
    expect(s.phase).toBe('roundEnd');
    expect(s.roundWinnerId).toBe('p0');
    expect(s.players[1].hand.length).toBe(2 + 4);
    expect(events.some((e) => e.type === 'liarRevealed')).toBe(true);
    expect(s.lastLiar?.outcome).toBe('truth');
  });

  it('última carta boca abajo sin reto: gana cuando el siguiente completa su jugada', () => {
    const real = C('blue', 'number', 9);
    let s = makeState(
      [
        [real],
        [C('red', 'number', 2), C('red', 'number', 3)],
      ],
      C('red', 'number', 4),
      LIAR,
    );
    s = ok(applyAction(s, {
      type: 'playFaceDown', playerId: 'p0', cardId: real.id,
      announced: { color: 'red', kind: 'number', value: 5 },
    }));
    const events = okEvents(applyAction(s, { type: 'drawCard', playerId: 'p1' }));
    s = ok(applyAction(s, { type: 'drawCard', playerId: 'p1' }));
    expect(s.phase).toBe('roundEnd');
    expect(s.roundWinnerId).toBe('p0');
    expect(events.map((e) => e.type)).toContain('liarAccepted');
    expect(s.lastLiar?.card).toBeNull();
  });

  it('expulsar al mentiroso a media ventana: el anuncio vale y la carta sigue oculta', () => {
    const real = C('blue', 'number', 9);
    let s = makeState(
      [
        [real, C('red', 'number', 1)],
        [C('green', 'number', 2), C('green', 'number', 3)],
        [C('yellow', 'number', 1), C('yellow', 'number', 2)],
      ],
      C('red', 'number', 4),
      LIAR,
    );
    s = ok(applyAction(s, {
      type: 'playFaceDown', playerId: 'p0', cardId: real.id,
      announced: { color: 'red', kind: 'number', value: 5 },
    }));
    const result = removePlayer(s, 'p0');
    if ('error' in result) throw new Error(result.error);
    s = result.state;
    expect(s.liarPending).toBeNull();
    expect(s.faceDownTop).toEqual({ color: 'red', kind: 'number', value: 5 });
    expect(s.lastLiar?.outcome).toBe('unchallenged');
  });
});

describe('sin piedad: bordes y balance', () => {
  it('+10 solo se apila con +10; +6 acepta +6 y +10, no +4', () => {
    const draw10 = C(null, 'draw10');
    const draw6 = C(null, 'draw6');
    const wild4 = C(null, 'wild4');
    let s = makeState(
      [
        [draw10, C('red', 'number', 1)],
        [draw6, wild4, C('blue', 'number', 2)],
        [C('green', 'number', 1), C('green', 'number', 2)],
      ],
      C('red', 'number', 4),
      MERCY,
    );
    s = ok(applyAction(s, {
      type: 'playCard', playerId: 'p0', cardId: draw10.id, chosenColor: 'red',
    }));
    expect(s.pendingDraw).toBe(10);
    const legal = legalActions(s, 'p1')
      .filter((a) => a.type === 'playCard')
      .map((a) => (a as { cardId: string }).cardId);
    expect(legal).not.toContain(draw6.id);
    expect(legal).not.toContain(wild4.id);
    // p1 roba los 10 y sigue vivo con 13.
    s = ok(applyAction(s, { type: 'drawCard', playerId: 'p1' }));
    expect(s.players[1].hand.length).toBe(13);
    expect(s.players[1].eliminated).toBe(false);
  });

  it('+10 apilado con +10 elimina a quien roba 20 y su mano vuelve al mazo', () => {
    const d10a = C(null, 'draw10');
    const d10b = C(null, 'draw10');
    let s = makeState(
      [
        [d10a, C('red', 'number', 1)],
        [d10b, C('blue', 'number', 2)],
        manyCards(7),
        [C('green', 'number', 1), C('green', 'number', 2)],
      ],
      C('red', 'number', 4),
      MERCY,
    );
    const totalBefore =
      s.drawPile.length + s.discardPile.length +
      s.players.reduce((n, p) => n + p.hand.length, 0);
    s = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: d10a.id, chosenColor: 'red' }));
    s = ok(applyAction(s, { type: 'playCard', playerId: 'p1', cardId: d10b.id, chosenColor: 'blue' }));
    expect(s.pendingDraw).toBe(20);
    const events = okEvents(applyAction(s, { type: 'drawCard', playerId: 'p2' }));
    s = ok(applyAction(s, { type: 'drawCard', playerId: 'p2' }));
    expect(events.some((e) => e.type === 'playerEliminated' && e.playerId === 'p2')).toBe(true);
    expect(s.players[2].eliminated).toBe(true);
    expect(s.players[2].hand.length).toBe(0);
    // Ninguna carta se pierde: la mano del eliminado volvió al mazo.
    const totalAfter =
      s.drawPile.length + s.discardPile.length +
      s.players.reduce((n, p) => n + p.hand.length, 0);
    expect(totalAfter).toBe(totalBefore);
    // El turno salta al eliminado.
    expect(s.players[s.turnIndex].id).toBe('p3');
  });

  it('el 7 como última carta: quien recibe la mano vacía gana la ronda', () => {
    const seven = C('red', 'number', 7);
    let s = makeState(
      [
        [seven],
        [C('blue', 'number', 2), C('blue', 'number', 3)],
        [C('green', 'number', 1), C('green', 'number', 2)],
      ],
      C('red', 'number', 4),
      MERCY,
    );
    s = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: seven.id, targetId: 'p1' }));
    expect(s.phase).toBe('roundEnd');
    expect(s.roundWinnerId).toBe('p1');
  });

  it('el 0 como última carta pasa la mano vacía y esa persona gana', () => {
    const zero = C('red', 'number', 0);
    let s = makeState(
      [
        [zero],
        [C('blue', 'number', 2), C('blue', 'number', 3)],
        [C('green', 'number', 1), C('green', 'number', 2)],
      ],
      C('red', 'number', 4),
      MERCY,
    );
    s = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: zero.id }));
    expect(s.phase).toBe('roundEnd');
    expect(s.roundWinnerId).toBe('p1');
  });

  it('mazo agotado robando: el color rota para no trabar la ronda', () => {
    const s = makeState(
      [
        [C('blue', 'number', 1), C('blue', 'number', 2)],
        [C('green', 'number', 3), C('green', 'number', 4)],
      ],
      C('red', 'number', 9),
      MERCY,
      { drawPile: [] },
    );
    const events = okEvents(applyAction(s, { type: 'drawCard', playerId: 'p0' }));
    const next = ok(applyAction(s, { type: 'drawCard', playerId: 'p0' }));
    expect(events.some((e) => e.type === 'deckExhausted')).toBe(true);
    expect(next.currentColor).toBe('yellow'); // red → yellow
    expect(next.players[next.turnIndex].id).toBe('p1');
  });

  it('robar hasta jugable elimina al llegar a 25 aunque la carta sirviera', () => {
    const s = makeState(
      [
        manyCards(24),
        [C('green', 'number', 1), C('green', 'number', 2)],
        [C('yellow', 'number', 1), C('yellow', 'number', 2)],
      ],
      C('red', 'number', 4),
      MERCY,
      { drawPile: [C('blue', 'number', 8), C('red', 'number', 6)] },
    );
    // La primera que sale del mazo (pop) es el rojo 6, jugable, pero es la 25.
    const next = ok(applyAction(s, { type: 'drawCard', playerId: 'p0' }));
    expect(next.players[0].eliminated).toBe(true);
    expect(next.players[next.turnIndex].id).toBe('p1');
  });

  it('partidas simuladas de 6 jugadores terminan sin eternizarse', () => {
    for (const seed of [11, 222, 3333, 44444, 555555]) {
      let s = createGame(['a', 'b', 'c', 'd', 'e', 'f'], seed, MERCY);
      let rng = seed;
      const rand = () => {
        rng = (Math.imul(rng, 1103515245) + 12345) >>> 0;
        return rng / 4294967296;
      };
      let actions = 0;
      while (s.phase !== 'roundEnd' && actions < 3000) {
        const turnId = s.players[s.turnIndex].id;
        const legal = legalActions(s, turnId).filter(
          (a) => a.type === 'playCard' || a.type === 'drawCard' || a.type === 'passAfterDraw',
        );
        // Estrategia familiar: bajar si se puede (80%), si no robar/pasar.
        const plays = legal.filter((a) => a.type === 'playCard');
        let action: Action;
        if (plays.length > 0 && rand() < 0.85) {
          action = plays[Math.floor(rand() * plays.length)];
        } else {
          action = legal[Math.floor(rand() * legal.length)];
        }
        const result = applyAction(s, action);
        if ('error' in result) throw new Error(`seed ${seed}: ${result.error}`);
        s = result.state;
        actions++;
      }
      expect(s.phase, `seed ${seed} acciones ${actions}`).toBe('roundEnd');
      expect(actions).toBeLessThan(1500);
    }
  });
});
