import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createGame,
  removePlayer,
  DEFAULT_CONFIG,
  type Card,
  type GameConfig,
  type GameState,
} from '../src/index.js';

let uid = 0;
const C = (color: Card['color'], kind: Card['kind'], value?: number): Card => ({
  id: `exp${uid++}`,
  color,
  kind,
  value,
});
const hand = (n: number, color: Card['color'] = 'blue'): Card[] =>
  Array.from({ length: n }, (_, i) => C(color, 'number', i % 10));

function cfg(partial: Partial<GameConfig> = {}): GameConfig {
  return {
    packs: { ...DEFAULT_CONFIG.packs, ...(partial.packs ?? {}) },
    modes: { ...DEFAULT_CONFIG.modes, ...(partial.modes ?? {}) },
    houseRules: { ...DEFAULT_CONFIG.houseRules, ...(partial.houseRules ?? {}) },
    handSize: partial.handSize ?? 7,
  };
}

function makeState(hands: Card[][], config: GameConfig = cfg()): GameState {
  const ids = hands.map((_, i) => `p${i}`);
  const base = createGame(ids, 7, config);
  base.players = ids.map((id, i) => ({
    id,
    hand: hands[i],
    connected: true,
    calledUno: false,
    eliminated: false,
  }));
  base.drawPile = hand(20, 'green');
  base.discardPile = [C('red', 'number', 5)];
  base.currentColor = 'red';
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
  base.drawnCount = 0;
  base.unoWindow = null;
  base.pendingWinnerId = null;
  base.roundWinnerId = null;
  return base;
}

function totalCards(s: GameState): number {
  return (
    s.drawPile.length +
    s.discardPile.length +
    s.players.reduce((sum, p) => sum + p.hand.length, 0)
  );
}

function ok(result: ReturnType<typeof removePlayer>): GameState {
  if ('error' in result) throw new Error(`Error inesperado: ${result.error}`);
  return result.state;
}

describe('sacar a un jugador (desconectado que traba la partida)', () => {
  it('en su turno: sus cartas regresan al mazo rebarajadas y el turno avanza', () => {
    const s = makeState([hand(3), hand(7), hand(4), hand(2)]);
    s.turnIndex = 1; // turno del que se va a sacar
    s.players[1].connected = false;
    const before = totalCards(s);
    const removedIds = s.players[1].hand.map((c) => c.id).sort();
    const result = removePlayer(s, 'p1');
    const s2 = ok(result);
    expect(s2.players.map((p) => p.id)).toEqual(['p0', 'p2', 'p3']);
    expect(s2.players[s2.turnIndex].id).toBe('p2');
    expect(s2.phase).toBe('awaitingPlay');
    // Ninguna carta se pierde: las 7 están de vuelta en el mazo.
    expect(totalCards(s2)).toBe(before);
    expect(s2.drawPile.map((c) => c.id)).toEqual(expect.arrayContaining(removedIds));
    if (!('error' in result)) {
      expect(result.events).toContainEqual({
        type: 'playerRemoved', playerId: 'p1', cardsReturned: 7,
      });
      expect(result.events).toContainEqual({ type: 'turnChanged', playerId: 'p2' });
    }
    // Y la partida sigue: p2 puede jugar.
    const playable = C('red', 'number', 9);
    s2.players[s2.turnIndex].hand.push(playable);
    expect(applyAction(s2, { type: 'playCard', playerId: 'p2', cardId: playable.id }))
      .not.toHaveProperty('error');
  });

  it('fuera de su turno: el turno se queda con quien lo tenía', () => {
    const s = makeState([hand(3), hand(7), hand(4)]);
    s.turnIndex = 2;
    const before = totalCards(s);
    const s2 = ok(removePlayer(s, 'p0'));
    expect(s2.players[s2.turnIndex].id).toBe('p2');
    expect(totalCards(s2)).toBe(before);
  });

  it('con dirección invertida el turno avanza hacia atrás', () => {
    const s = makeState([hand(3), hand(7), hand(4), hand(2)]);
    s.direction = -1;
    s.turnIndex = 1;
    const s2 = ok(removePlayer(s, 'p1'));
    expect(s2.players[s2.turnIndex].id).toBe('p0');
  });

  it('con castigo pendiente en su turno: el siguiente lo enfrenta', () => {
    const s = makeState([hand(3), hand(7), hand(4)]);
    s.turnIndex = 1;
    s.pendingDraw = 6;
    s.pendingKind = 'draw2';
    s.lastPenaltyValue = 2;
    s.phase = 'awaitingStack';
    const before = totalCards(s);
    const s2 = ok(removePlayer(s, 'p1'));
    expect(s2.players[s2.turnIndex].id).toBe('p2');
    expect(s2.pendingDraw).toBe(6);
    expect(s2.phase).toBe('awaitingStack');
    expect(totalCards(s2)).toBe(before);
    // p2 roba el castigo y la partida continúa.
    const s3 = applyAction(s2, { type: 'drawCard', playerId: 'p2' });
    expect(s3).not.toHaveProperty('error');
    if (!('error' in s3)) {
      expect(s3.state.players.find((p) => p.id === 'p2')!.hand).toHaveLength(10);
      expect(s3.state.pendingDraw).toBe(0);
    }
  });

  it('si quien mandó el castigo es el sacado, el castigo se queda en la mesa', () => {
    const s = makeState([hand(3), hand(7), hand(4)]);
    s.turnIndex = 2;
    s.pendingDraw = 4;
    s.pendingKind = 'wild4';
    s.lastPenaltyValue = 4;
    s.pendingFromId = 'p1';
    s.phase = 'awaitingStack';
    const s2 = ok(removePlayer(s, 'p1'));
    expect(s2.players[s2.turnIndex].id).toBe('p2');
    expect(s2.pendingDraw).toBe(4);
    expect(s2.pendingFromId).toBeNull();
  });

  it('quedando 2 y sacan a uno: la ronda termina con ganador claro', () => {
    const s = makeState([hand(3, 'red'), hand(7)]);
    s.turnIndex = 1;
    const before = totalCards(s);
    const result = removePlayer(s, 'p1');
    const s2 = ok(result);
    expect(s2.phase).toBe('roundEnd');
    expect(s2.roundWinnerId).toBe('p0');
    expect(totalCards(s2)).toBe(before);
    if (!('error' in result)) {
      expect(result.events.some((e) => e.type === 'roundEnded' && e.winnerId === 'p0')).toBe(true);
    }
  });

  it('mentiroso: sacar al del farol a media ventana vale el anuncio y no traba', () => {
    const liarCard = C('blue', 'number', 9);
    const s1 = makeState(
      [hand(3), [liarCard, C('green', 'number', 2)], hand(4)],
      cfg({ modes: { liar: true, noMercy: false } }),
    );
    s1.turnIndex = 1;
    const r1 = applyAction(s1, {
      type: 'playFaceDown', playerId: 'p1', cardId: liarCard.id,
      announced: { color: 'red', kind: 'number', value: 5 },
    });
    if ('error' in r1) throw new Error(r1.error);
    expect(r1.state.liarPending?.playerId).toBe('p1');
    const before = totalCards(r1.state);
    const s2 = ok(removePlayer(r1.state, 'p1'));
    expect(s2.liarPending).toBeNull();
    expect(s2.faceDownTop).toEqual({ color: 'red', kind: 'number', value: 5 });
    expect(s2.players.map((p) => p.id)).toEqual(['p0', 'p2']);
    expect(totalCards(s2)).toBe(before);
    expect(s2.phase).not.toBe('roundEnd');
  });

  it('mentiroso: sacar al jugador en turno con ventana abierta deja retar al siguiente', () => {
    const liarCard = C('blue', 'number', 9);
    const s = makeState(
      [[liarCard, C('green', 'number', 2)], hand(3), hand(4)],
      cfg({ modes: { liar: true, noMercy: false } }),
    );
    const r1 = applyAction(s, {
      type: 'playFaceDown', playerId: 'p0', cardId: liarCard.id,
      announced: { color: 'red', kind: 'number', value: 5 },
    });
    if ('error' in r1) throw new Error(r1.error);
    // Turno de p1 (desconectado); lo sacan y el turno pasa a p2.
    const s2 = ok(removePlayer(r1.state, 'p1'));
    expect(s2.players[s2.turnIndex].id).toBe('p2');
    expect(s2.liarPending?.playerId).toBe('p0');
    // p2 todavía puede retar el farol.
    const challenged = applyAction(s2, { type: 'challengeLiar', playerId: 'p2' });
    expect(challenged).not.toHaveProperty('error');
  });

  it('Sin piedad: sacar a uno no pierde cartas y salta eliminados', () => {
    const s = makeState(
      [hand(3), hand(10), hand(0), hand(5)],
      cfg({ modes: { liar: false, noMercy: true } }),
    );
    s.players[2].eliminated = true;
    s.turnIndex = 1;
    s.pendingDraw = 10;
    s.pendingKind = 'draw10';
    s.lastPenaltyValue = 10;
    s.phase = 'awaitingStack';
    const before = totalCards(s);
    const s2 = ok(removePlayer(s, 'p1'));
    // El siguiente vivo tras p1 sería p2, pero está eliminado: va p3.
    expect(s2.players[s2.turnIndex].id).toBe('p3');
    expect(s2.pendingDraw).toBe(10);
    expect(totalCards(s2)).toBe(before);
  });

  it('ventana ¡Una! del sacado se cierra sin trabar', () => {
    const s = makeState([hand(3), hand(1), hand(4)]);
    s.unoWindow = { playerId: 'p1', called: false };
    s.turnIndex = 2;
    const s2 = ok(removePlayer(s, 'p1'));
    expect(s2.unoWindow).toBeNull();
    expect(s2.players[s2.turnIndex].id).toBe('p2');
  });
});
