import { describe, expect, it } from 'vitest';
import {
  applyTurnTimeout,
  createGame,
  DEFAULT_CONFIG,
  type Card,
  type GameConfig,
  type GameEvent,
  type GameState,
  type LiarPending,
} from '../src/index.js';

let uid = 0;
const C = (color: Card['color'], kind: Card['kind'], value?: number): Card => ({
  id: `t${uid++}`,
  color,
  kind,
  value,
});

/** Estado a la medida para probar el timer sin depender del barajado. */
function makeState(hands: Card[][], top: Card, opts: Partial<GameState> = {}): GameState {
  const ids = hands.map((_, i) => `p${i}`);
  const base = createGame(ids, 42);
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
  base.phase = 'awaitingPlay';
  base.unoWindow = null;
  base.pendingWinnerId = null;
  base.roundWinnerId = null;
  Object.assign(base, opts);
  return base;
}

function ok(result: ReturnType<typeof applyTurnTimeout>): {
  state: GameState;
  events: GameEvent[];
} {
  if ('error' in result) throw new Error(`Error inesperado: ${result.error}`);
  return result;
}

const TOP = C('red', 'number', 5);

function liarPending(playerId: string): LiarPending {
  return {
    playerId,
    announced: { color: 'blue', kind: 'number', value: 3 },
    penaltyAdded: 0,
    reversed: false,
    skippedId: null,
    previousColor: 'red',
    previousPendingDraw: 0,
  };
}

describe('applyTurnTimeout (vencimiento del turno)', () => {
  it('roba exactamente 1 carta, emite turnTimeout y pasa el turno', () => {
    const s = makeState(
      [[C('red', 'number', 1)], [C('blue', 'number', 2)], [C('green', 'number', 3)]],
      TOP,
    );
    const before = s.players[0].hand.length;
    const { state, events } = ok(applyTurnTimeout(s, 'p0'));
    expect(state.players[0].hand).toHaveLength(before + 1);
    expect(state.turnIndex).toBe(1);
    const types = events.map((e) => e.type);
    expect(types).toContain('drewCards');
    expect(types).toContain('turnTimeout');
    expect(types).toContain('turnChanged');
    const drew = events.find((e) => e.type === 'drewCards');
    expect(drew && 'count' in drew && drew.count).toBe(1);
    expect(drew && 'penalty' in drew && drew.penalty).toBe(true);
    const timeout = events.find((e) => e.type === 'turnTimeout');
    expect(timeout && 'playerId' in timeout && timeout.playerId).toBe('p0');
    // El estado de entrada no se muta.
    expect(s.players[0].hand).toHaveLength(before);
    expect(s.turnIndex).toBe(0);
  });

  it('con 2 jugadores el turno pasa al otro (mismo comportamiento)', () => {
    const s = makeState([[C('red', 'number', 1)], [C('blue', 'number', 2)]], TOP);
    const { state } = ok(applyTurnTimeout(s, 'p0'));
    expect(state.turnIndex).toBe(1);
    expect(state.players[0].hand).toHaveLength(2);
  });

  it('si el mazo se agota, baraja el descarte para el castigo', () => {
    const s = makeState([[C('red', 'number', 1)], [C('blue', 'number', 2)]], TOP);
    s.drawPile = [];
    s.discardPile = [C('green', 'number', 9), C('yellow', 'number', 8), TOP];
    const { state, events } = ok(applyTurnTimeout(s, 'p0'));
    expect(state.players[0].hand).toHaveLength(2);
    expect(events.map((e) => e.type)).toContain('reshuffled');
    expect(state.discardPile).toHaveLength(1);
  });

  it('rechaza a quien no tiene el turno, a un eliminado y a ronda terminada', () => {
    const s = makeState([[C('red', 'number', 1)], [C('blue', 'number', 2)]], TOP);
    expect(applyTurnTimeout(s, 'p1')).toMatchObject({ error: 'No es su turno' });
    s.players[0].eliminated = true;
    expect(applyTurnTimeout(s, 'p0')).toMatchObject({
      error: 'Estás eliminado de esta ronda',
    });
    s.players[0].eliminated = false;
    s.phase = 'roundEnd';
    expect(applyTurnTimeout(s, 'p0')).toMatchObject({ error: 'La ronda ya terminó' });
    expect(applyTurnTimeout(s, 'fantasma')).toMatchObject({ error: 'Jugador no encontrado' });
  });

  it('el castigo pendiente sigue tocándole al siguiente (no se resuelve)', () => {
    const s = makeState([[C('red', 'number', 1)], [C('blue', 'number', 2)]], TOP, {
      pendingDraw: 4,
      pendingKind: 'draw2',
      phase: 'awaitingStack',
    });
    const { state } = ok(applyTurnTimeout(s, 'p0'));
    expect(state.pendingDraw).toBe(4);
    expect(state.phase).toBe('awaitingStack');
    expect(state.turnIndex).toBe(1);
    expect(state.players[0].hand).toHaveLength(2);
  });

  it('cancela la cadena speed del vencido', () => {
    const s = makeState([[C('red', 'number', 1)], [C('blue', 'number', 2)]], TOP, {
      speedRemaining: 2,
    });
    const { state } = ok(applyTurnTimeout(s, 'p0'));
    expect(state.speedRemaining).toBe(0);
    expect(state.turnIndex).toBe(1);
  });

  it('No Mercy: llegar a 25 cartas elimina al vencido y pasa el turno', () => {
    const config: GameConfig = {
      ...DEFAULT_CONFIG,
      modes: { liar: false, noMercy: true },
    };
    const bigHand = Array.from({ length: 24 }, () => C('red', 'number', 1));
    const s = makeState([bigHand, [C('blue', 'number', 2)], [C('green', 'number', 3)]], TOP, {
      config,
    });
    const { state, events } = ok(applyTurnTimeout(s, 'p0'));
    expect(state.players[0].eliminated).toBe(true);
    expect(state.players[0].hand).toHaveLength(0);
    expect(state.phase).not.toBe('roundEnd');
    expect(state.turnIndex).toBe(1);
    expect(events.map((e) => e.type)).toContain('playerEliminated');
  });

  it('modo mentiroso: el timeout de otro cierra la ventana de reto', () => {
    const s = makeState(
      [[C('red', 'number', 1)], [C('blue', 'number', 2)]],
      TOP,
      { liarPending: liarPending('p1') },
    );
    const { state, events } = ok(applyTurnTimeout(s, 'p0'));
    expect(state.liarPending).toBeNull();
    // La carta real sigue oculta: arriba queda solo el anuncio.
    expect(state.faceDownTop).toEqual({ color: 'blue', kind: 'number', value: 3 });
    const types = events.map((e) => e.type);
    expect(types).toContain('liarAccepted');
    expect(types).toContain('turnTimeout');
  });

  it('modo mentiroso: el timeout del propio mentiroso deja la ventana abierta', () => {
    const s = makeState(
      [[C('red', 'number', 1)], [C('blue', 'number', 2)]],
      TOP,
      { liarPending: liarPending('p0') },
    );
    const { state, events } = ok(applyTurnTimeout(s, 'p0'));
    expect(state.liarPending?.playerId).toBe('p0');
    expect(state.faceDownTop).toBeNull();
    expect(events.map((e) => e.type)).not.toContain('liarAccepted');
  });

  it('modo mentiroso: si el farol ya era victoria, la ronda termina sin aplicar el timeout', () => {
    const s = makeState(
      [[C('red', 'number', 1)], []],
      TOP,
      { liarPending: liarPending('p1'), pendingWinnerId: 'p1' },
    );
    const { state, events } = ok(applyTurnTimeout(s, 'p0'));
    expect(state.phase).toBe('roundEnd');
    expect(state.roundWinnerId).toBe('p1');
    expect(state.liarPending).toBeNull();
    // El timeout no se aplicó: p0 no robó nada extra.
    expect(state.players[0].hand).toHaveLength(1);
    const types = events.map((e) => e.type);
    expect(types).toContain('roundEnded');
    expect(types).not.toContain('turnTimeout');
  });
});
