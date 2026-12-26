import { describe, expect, it } from 'vitest';
import {
  applyAction,
  buildDeck,
  createGame,
  legalActions,
  removePlayer,
  topCard,
  type Card,
  type GameState,
} from '../src/index.js';

let uid = 0;
const C = (color: Card['color'], kind: Card['kind'], value?: number): Card => ({
  id: `t${uid++}`,
  color,
  kind,
  value,
});

/** Estado a la medida para probar reglas sin depender del barajado. */
function makeState(hands: Card[][], top: Card, opts: Partial<GameState> = {}): GameState {
  const ids = hands.map((_, i) => `p${i}`);
  const base = createGame(ids, 42);
  base.players = ids.map((id, i) => ({ id, hand: hands[i], connected: true, calledUno: false }));
  base.discardPile = [top];
  base.currentColor = top.color ?? 'red';
  base.turnIndex = 0;
  base.direction = 1;
  base.pendingDraw = 0;
  base.pendingKind = null;
  base.phase = 'awaitingPlay';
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

describe('mazo y reparto', () => {
  it('el mazo tiene 112 cartas con la composición clásica', () => {
    const deck = buildDeck();
    expect(deck).toHaveLength(112);
    expect(deck.filter((c) => c.kind === 'wild')).toHaveLength(7);
    expect(deck.filter((c) => c.kind === 'swap')).toHaveLength(1);
    expect(deck.filter((c) => c.kind === 'wild4')).toHaveLength(4);
    for (const color of ['red', 'yellow', 'green', 'blue'] as const) {
      const ofColor = deck.filter((c) => c.color === color);
      expect(ofColor).toHaveLength(25);
      expect(ofColor.filter((c) => c.value === 0)).toHaveLength(1);
      expect(ofColor.filter((c) => c.kind === 'skip')).toHaveLength(2);
      expect(ofColor.filter((c) => c.kind === 'draw2')).toHaveLength(2);
    }
    expect(new Set(deck.map((c) => c.id)).size).toBe(112);
  });

  it('reparte 7 a cada quien y voltea carta inicial no comodín', () => {
    const s = createGame(['a', 'b', 'c', 'd'], 7);
    for (const p of s.players) expect(p.hand).toHaveLength(7);
    expect(s.drawPile.length + s.discardPile.length).toBe(112 - 28);
    expect(topCard(s).kind).not.toBe('wild');
    expect(topCard(s).kind).not.toBe('wild4');
  });

  it('es determinista con la misma semilla', () => {
    const a = createGame(['a', 'b'], 123);
    const b = createGame(['a', 'b'], 123);
    expect(a.players[0].hand.map((c) => c.id)).toEqual(b.players[0].hand.map((c) => c.id));
  });

  it('rechaza menos de 2 o más de 10 jugadores', () => {
    expect(() => createGame(['a'], 1)).toThrow();
    expect(() => createGame(Array.from({ length: 11 }, (_, i) => `p${i}`), 1)).toThrow();
  });
});

describe('jugadas básicas', () => {
  it('acepta mismo color, mismo número y mismo símbolo; rechaza lo demás', () => {
    const top = C('red', 'number', 5);
    const byColor = C('red', 'number', 9);
    const byNumber = C('blue', 'number', 5);
    const invalid = C('blue', 'number', 9);
    const s = makeState([[byColor, byNumber, invalid], [C('green', 'number', 1)]], top);
    expect(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: invalid.id })).toHaveProperty('error');
    const s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: byNumber.id }));
    expect(s2.currentColor).toBe('blue');
    expect(s2.turnIndex).toBe(1);
    const s3 = makeState([[C('blue', 'skip'), C('red', 'number', 1)], [C('green', 'number', 1)]], C('red', 'skip'));
    expect(ok(applyAction(s3, { type: 'playCard', playerId: 'p0', cardId: s3.players[0].hand[0].id })).currentColor).toBe('blue');
  });

  it('no deja jugar fuera de turno ni cartas que no tienes', () => {
    const s = makeState([[C('red', 'number', 1)], [C('red', 'number', 2)]], C('red', 'number', 5));
    expect(applyAction(s, { type: 'playCard', playerId: 'p1', cardId: s.players[1].hand[0].id })).toHaveProperty('error');
    expect(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: 'no-existe' })).toHaveProperty('error');
  });

  it('Salta brinca al siguiente jugador', () => {
    const skip = C('red', 'skip');
    const s = makeState([[skip, C('red', 'number', 1)], [C('red', 'number', 2)], [C('red', 'number', 3)]], C('red', 'number', 5));
    const s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: skip.id }));
    expect(s2.turnIndex).toBe(2);
  });

  it('Reversa cambia dirección con 4 jugadores y actúa como Salta con 2', () => {
    const rev = C('red', 'reverse');
    const s = makeState(
      [[rev, C('red', 'number', 1)], [C('red', 'number', 2)], [C('red', 'number', 3)], [C('red', 'number', 4)]],
      C('red', 'number', 5),
    );
    const s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: rev.id }));
    expect(s2.direction).toBe(-1);
    expect(s2.turnIndex).toBe(3);

    const rev2 = C('red', 'reverse');
    const t = makeState([[rev2, C('red', 'number', 1)], [C('red', 'number', 2)]], C('red', 'number', 5));
    const t2 = ok(applyAction(t, { type: 'playCard', playerId: 'p0', cardId: rev2.id }));
    expect(t2.turnIndex).toBe(0);
  });

  it('comodín exige color y lo aplica', () => {
    const wild = C(null, 'wild');
    const s = makeState([[wild, C('red', 'number', 1)], [C('red', 'number', 2)]], C('red', 'number', 5));
    expect(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: wild.id })).toHaveProperty('error');
    const s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: wild.id, chosenColor: 'green' }));
    expect(s2.currentColor).toBe('green');
  });

  it('robar: si la robada sirve puede bajarla; si no, pasa el turno', () => {
    const s = makeState([[C('blue', 'number', 9)], [C('red', 'number', 2)]], C('red', 'number', 5));
    s.drawPile = [C('green', 'number', 3), C('red', 'number', 7)]; // pop() = roja 7
    const s2 = ok(applyAction(s, { type: 'drawCard', playerId: 'p0' }));
    expect(s2.phase).toBe('awaitingDrawPlay');
    expect(s2.turnIndex).toBe(0);
    // No puede bajar otra que no sea la robada
    expect(applyAction(s2, { type: 'playCard', playerId: 'p0', cardId: s2.players[0].hand[0].id })).toHaveProperty('error');
    const s3 = ok(applyAction(s2, { type: 'passAfterDraw', playerId: 'p0' }));
    expect(s3.turnIndex).toBe(1);

    const t = makeState([[C('blue', 'number', 9)], [C('red', 'number', 2)]], C('red', 'number', 5));
    t.drawPile = [C('green', 'number', 3)];
    const t2 = ok(applyAction(t, { type: 'drawCard', playerId: 'p0' }));
    expect(t2.phase).toBe('awaitingPlay');
    expect(t2.turnIndex).toBe(1);
    expect(t2.players[0].hand).toHaveLength(2);
  });
});

describe('apilado +2/+4', () => {
  it('+2 → +2 → robo del acumulado y pérdida de turno', () => {
    const d1 = C('red', 'draw2');
    const d2 = C('blue', 'draw2');
    const s = makeState(
      [[d1, C('red', 'number', 1)], [d2, C('red', 'number', 2)], [C('red', 'number', 3), C('red', 'number', 4)]],
      C('red', 'number', 5),
    );
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: d1.id }));
    expect(s2.pendingDraw).toBe(2);
    expect(s2.turnIndex).toBe(1);
    // p1 no puede bajar una carta normal ante el castigo
    expect(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: s2.players[1].hand[1].id })).toHaveProperty('error');
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: d2.id }));
    expect(s2.pendingDraw).toBe(4);
    expect(s2.turnIndex).toBe(2);
    const before = s2.players[2].hand.length;
    s2 = ok(applyAction(s2, { type: 'drawCard', playerId: 'p2' }));
    expect(s2.players[2].hand).toHaveLength(before + 4);
    expect(s2.pendingDraw).toBe(0);
    expect(s2.turnIndex).toBe(0);
  });

  it('+2 → +4 y +4 → +4; ante +4 no se puede apilar +2', () => {
    const d1 = C('red', 'draw2');
    const w4 = C(null, 'wild4');
    const d2 = C('blue', 'draw2');
    const s = makeState(
      [[d1, C('red', 'number', 1)], [w4, C('red', 'number', 2)], [d2, C('red', 'number', 3)]],
      C('red', 'number', 5),
    );
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: d1.id }));
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: w4.id, chosenColor: 'green' }));
    expect(s2.pendingDraw).toBe(6);
    expect(s2.pendingKind).toBe('wild4');
    expect(s2.currentColor).toBe('green');
    expect(applyAction(s2, { type: 'playCard', playerId: 'p2', cardId: d2.id })).toHaveProperty('error');
    const before = s2.players[2].hand.length;
    s2 = ok(applyAction(s2, { type: 'drawCard', playerId: 'p2' }));
    expect(s2.players[2].hand).toHaveLength(before + 6);
  });

  it('terminar la ronda con +4: el siguiente roba y luego se cuentan puntos', () => {
    const w4 = C(null, 'wild4');
    const s = makeState([[w4], [C('red', 'number', 5), C('blue', 'skip')]], C('red', 'number', 5));
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: w4.id, chosenColor: 'red' }));
    expect(s2.phase).toBe('awaitingStack');
    expect(s2.pendingWinnerId).toBe('p0');
    s2 = ok(applyAction(s2, { type: 'drawCard', playerId: 'p1' }));
    expect(s2.phase).toBe('roundEnd');
    expect(s2.roundWinnerId).toBe('p0');
    expect(s2.players[1].hand).toHaveLength(6);
    expect(s2.lastRoundPoints).toBeGreaterThan(25); // 5 + 20 + lo robado
    expect(s2.scores['p0']).toBe(s2.lastRoundPoints);
  });
});

describe('gritar UNO y cachar', () => {
  it('si grita, no lo pueden cachar', () => {
    const play = C('red', 'number', 3);
    const s = makeState([[play, C('red', 'number', 1)], [C('red', 'number', 2), C('red', 'number', 4)]], C('red', 'number', 5));
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: play.id }));
    expect(s2.unoWindow).toEqual({ playerId: 'p0', called: false });
    s2 = ok(applyAction(s2, { type: 'callUno', playerId: 'p0' }));
    expect(applyAction(s2, { type: 'catchUno', playerId: 'p1', targetId: 'p0' })).toHaveProperty('error');
  });

  it('si no grita y lo cachan, roba 2', () => {
    const play = C('red', 'number', 3);
    const s = makeState([[play, C('red', 'number', 1)], [C('red', 'number', 2), C('red', 'number', 4)]], C('red', 'number', 5));
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: play.id }));
    s2 = ok(applyAction(s2, { type: 'catchUno', playerId: 'p1', targetId: 'p0' }));
    expect(s2.players[0].hand).toHaveLength(3);
    expect(s2.unoWindow).toBeNull();
  });

  it('la ventana cierra cuando el siguiente completa su jugada', () => {
    const play = C('red', 'number', 3);
    const next = C('red', 'number', 2);
    const s = makeState([[play, C('red', 'number', 1)], [next, C('red', 'number', 4)]], C('red', 'number', 5));
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: play.id }));
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: next.id }));
    // La ventana de p0 cerró; ahora la ventana es de p1, que bajó a una carta
    expect(s2.unoWindow?.playerId).toBe('p1');
    expect(applyAction(s2, { type: 'catchUno', playerId: 'p1', targetId: 'p0' })).toHaveProperty('error');
  });

  it('gritar antes de bajar a una carta también vale', () => {
    const play = C('red', 'number', 3);
    const s = makeState([[play, C('red', 'number', 1)], [C('red', 'number', 2), C('red', 'number', 4)]], C('red', 'number', 5));
    let s2 = ok(applyAction(s, { type: 'callUno', playerId: 'p0' }));
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p0', cardId: play.id }));
    expect(s2.unoWindow?.called).toBe(true);
  });
});

describe('fin de ronda, rebarajar y expulsión', () => {
  it('puntos: números su valor, acción 20, comodín 50', () => {
    const last = C('red', 'number', 3);
    const s = makeState(
      [[last], [C('blue', 'number', 9), C('green', 'skip'), C(null, 'wild')]],
      C('red', 'number', 5),
    );
    const s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: last.id }));
    expect(s2.phase).toBe('roundEnd');
    expect(s2.lastRoundPoints).toBe(9 + 20 + 50);
    expect(s2.scores['p0']).toBe(79);
  });

  it('rebaraja el descarte conservando la carta superior', () => {
    const s = makeState([[C('blue', 'number', 9)], [C('red', 'number', 2)]], C('red', 'number', 5));
    s.config.houseRules.drawUntilPlayable = false; // oficial: roba solo 1
    s.drawPile = [];
    s.discardPile = [C('green', 'number', 1), C('yellow', 'number', 2), C('red', 'number', 5)];
    const s2 = ok(applyAction(s, { type: 'drawCard', playerId: 'p0' }));
    expect(s2.discardPile).toHaveLength(1);
    expect(topCard(s2).value).toBe(5);
    expect(s2.players[0].hand).toHaveLength(2);
  });

  it('expulsar a quien tiene el turno pasa el turno y la partida sigue', () => {
    const s = makeState(
      [[C('red', 'number', 1)], [C('red', 'number', 2)], [C('red', 'number', 3)]],
      C('red', 'number', 5),
      { turnIndex: 1 },
    );
    const s2 = ok(removePlayer(s, 'p1'));
    expect(s2.players.map((p) => p.id)).toEqual(['p0', 'p2']);
    expect(s2.players[s2.turnIndex].id).toBe('p2');
    expect(s2.phase).toBe('awaitingPlay');
  });

  it('expulsar y quedar 1 jugador termina la ronda', () => {
    const s = makeState([[C('red', 'number', 1)], [C('red', 'number', 2)]], C('red', 'number', 5));
    const s2 = ok(removePlayer(s, 'p1'));
    expect(s2.phase).toBe('roundEnd');
    expect(s2.roundWinnerId).toBe('p0');
  });

  it('legalActions refleja turno, apilado y cachar', () => {
    const s = makeState([[C('red', 'number', 1), C('blue', 'number', 9)], [C('red', 'number', 2)]], C('red', 'number', 5));
    const mine = legalActions(s, 'p0');
    expect(mine.filter((a) => a.type === 'playCard')).toHaveLength(1);
    expect(mine.some((a) => a.type === 'drawCard')).toBe(true);
    expect(legalActions(s, 'p1').filter((a) => a.type === 'playCard')).toHaveLength(0);
  });

  it('una partida simulada completa termina y conserva las 112 cartas', () => {
    let s = createGame(['a', 'b', 'c', 'd'], 2026);
    let steps = 0;
    while (s.phase !== 'roundEnd' && steps++ < 3000) {
      const turnId = s.players[s.turnIndex].id;
      const actions = legalActions(s, turnId).filter((a) => a.type !== 'callUno' && a.type !== 'catchUno');
      // Estrategia simple: bajar la primera jugable; si no, robar/pasar
      const play = actions.find((a) => a.type === 'playCard');
      const action = play ?? actions[0];
      const r = applyAction(s, action);
      if ('error' in r) throw new Error(`Acción legal rechazada: ${r.error}`);
      s = r.state;
      const total =
        s.drawPile.length + s.discardPile.length + s.players.reduce((n, p) => n + p.hand.length, 0);
      expect(total).toBe(112);
    }
    expect(s.phase).toBe('roundEnd');
    expect(s.roundWinnerId).toBeTruthy();
  });
});

describe('carta intercambiar manos (mazo moderno 112)', () => {
  it('intercambia manos, exige objetivo y color', () => {
    const swap = C(null, 'swap');
    const s = makeState(
      [[swap, C('red', 'number', 1)], [C('blue', 'number', 9), C('green', 'number', 8), C('yellow', 'number', 7)]],
      C('red', 'number', 5),
    );
    expect(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: swap.id, chosenColor: 'red' })).toHaveProperty('error');
    const s2 = ok(applyAction(s, {
      type: 'playCard', playerId: 'p0', cardId: swap.id, chosenColor: 'green', targetId: 'p1',
    }));
    expect(s2.players[0].hand).toHaveLength(3);
    expect(s2.players[1].hand).toHaveLength(1);
    expect(s2.currentColor).toBe('green');
    expect(s2.turnIndex).toBe(1);
  });
});
