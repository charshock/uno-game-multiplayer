import { describe, expect, it } from 'vitest';
import {
  applyAction,
  buildDeck,
  cardPoints,
  createGame,
  DEFAULT_CONFIG,
  legalActions,
  removePlayer,
  topCard,
  type Card,
  type GameConfig,
  type GameEvent,
  type GameState,
} from '../src/index.js';

let uid = 0;
const C = (color: Card['color'], kind: Card['kind'], value?: number): Card => ({
  id: `f${uid++}`,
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

/** Estado a la medida para probar reglas sin depender del barajado. */
function makeState(
  hands: Card[][],
  top: Card,
  config: GameConfig = DEFAULT_CONFIG,
  opts: Partial<GameState> = {},
): GameState {
  const ids = hands.map((_, i) => `p${i}`);
  const base = createGame(ids, 42, config);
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

describe('mazos de packs y modos', () => {
  it('cada pack suma 16 cartas con su composición', () => {
    const stack = buildDeck(cfg({ packs: { stack: true } as GameConfig['packs'] }));
    expect(stack).toHaveLength(128);
    expect(stack.filter((c) => c.kind === 'stack1')).toHaveLength(4);
    expect(stack.filter((c) => c.kind === 'stack2')).toHaveLength(4);
    expect(stack.filter((c) => c.kind === 'wildStack3')).toHaveLength(4);
    expect(stack.filter((c) => c.kind === 'wildStackNumber')).toHaveLength(4);
    for (const color of ['red', 'yellow', 'green', 'blue'] as const) {
      expect(stack.filter((c) => c.color === color && c.kind === 'stack1')).toHaveLength(1);
      expect(stack.filter((c) => c.color === color && c.kind === 'stack2')).toHaveLength(1);
    }

    const swap = buildDeck(cfg({ packs: { swap: true } as GameConfig['packs'] }));
    expect(swap).toHaveLength(128);
    expect(swap.filter((c) => c.kind === 'swapOne')).toHaveLength(8);
    expect(swap.filter((c) => c.kind === 'passHands')).toHaveLength(8);

    const reverse = buildDeck(cfg({ packs: { reverse: true } as GameConfig['packs'] }));
    expect(reverse).toHaveLength(128);
    expect(reverse.filter((c) => c.kind === 'reverseSkip')).toHaveLength(4);
    expect(reverse.filter((c) => c.kind === 'reverseDraw2')).toHaveLength(4);
    expect(reverse.filter((c) => c.kind === 'wildNoU')).toHaveLength(4);
    expect(reverse.filter((c) => c.kind === 'wildPowerReverse')).toHaveLength(4);

    const speed = buildDeck(cfg({ packs: { speed: true } as GameConfig['packs'] }));
    expect(speed).toHaveLength(128);
    expect(speed.filter((c) => c.kind === 'speed2')).toHaveLength(8);
    expect(speed.filter((c) => c.kind === 'speed3')).toHaveLength(8);
  });

  it('No Mercy suma 16 y mentiroso no suma cartas; combinados se acumulan', () => {
    const noMercy = buildDeck(cfg({ modes: { noMercy: true } as GameConfig['modes'] }));
    expect(noMercy).toHaveLength(128);
    expect(noMercy.filter((c) => c.kind === 'skip')).toHaveLength(12);
    expect(noMercy.filter((c) => c.kind === 'reverse')).toHaveLength(12);
    expect(noMercy.filter((c) => c.kind === 'draw2')).toHaveLength(12);
    expect(noMercy.filter((c) => c.kind === 'draw6')).toHaveLength(2);
    expect(noMercy.filter((c) => c.kind === 'draw10')).toHaveLength(2);

    expect(buildDeck(cfg({ modes: { liar: true } as GameConfig['modes'] }))).toHaveLength(112);

    const all = buildDeck(
      cfg({
        packs: { stack: true, swap: true, reverse: true, speed: true },
        modes: { liar: true, noMercy: true },
      }),
    );
    expect(all).toHaveLength(112 + 16 * 5);
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
    expect(buildDeck()).toHaveLength(112);
  });

  it('puntos: pack de color 20, comodines de pack y +6/+10 valen 50', () => {
    expect(cardPoints(C('red', 'stack1'))).toBe(20);
    expect(cardPoints(C('red', 'swapOne'))).toBe(20);
    expect(cardPoints(C('red', 'passHands'))).toBe(20);
    expect(cardPoints(C('red', 'reverseSkip'))).toBe(20);
    expect(cardPoints(C('red', 'speed3'))).toBe(20);
    expect(cardPoints(C(null, 'wildStack3'))).toBe(50);
    expect(cardPoints(C(null, 'wildNoU'))).toBe(50);
    expect(cardPoints(C(null, 'wildPowerReverse'))).toBe(50);
    expect(cardPoints(C(null, 'draw6'))).toBe(50);
    expect(cardPoints(C(null, 'draw10'))).toBe(50);
  });
});

describe('pack stack y apilado unificado', () => {
  const config = cfg({ packs: { stack: true } as GameConfig['packs'] });

  it('stack1 apila ante un +4 y el +2 sigue sin poder ante +4', () => {
    const w4 = C(null, 'wild4');
    const stack1 = C('blue', 'stack1');
    const draw2 = C('red', 'draw2');
    const s = makeState(
      [
        [w4, C('red', 'number', 1)],
        [stack1, draw2, C('red', 'number', 2)],
        [C('red', 'number', 3), C('red', 'number', 4)],
      ],
      C('red', 'number', 5),
      config,
    );
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: w4.id, chosenColor: 'red' }));
    expect(s2.pendingDraw).toBe(4);
    expect(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: draw2.id })).toHaveProperty('error');
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: stack1.id }));
    expect(s2.pendingDraw).toBe(5);
    expect(s2.pendingKind).toBe('stack');
    expect(s2.lastPenaltyValue).toBe(1);
    expect(s2.pendingFromId).toBe('p1');
    expect(s2.phase).toBe('awaitingStack');
    expect(s2.turnIndex).toBe(2);
    const before = s2.players[2].hand.length;
    s2 = ok(applyAction(s2, { type: 'drawCard', playerId: 'p2' }));
    expect(s2.players[2].hand).toHaveLength(before + 5);
    expect(s2.pendingDraw).toBe(0);
    expect(s2.lastPenaltyValue).toBe(0);
    expect(s2.pendingFromId).toBeNull();
  });

  it('wildStackNumber iguala el castigo pendiente y lo duplica', () => {
    const w4 = C(null, 'wild4');
    const wsn = C(null, 'wildStackNumber');
    const draw2 = C('green', 'draw2');
    const w4b = C(null, 'wild4');
    const s = makeState(
      [
        [w4, C('red', 'number', 1)],
        [wsn, C('red', 'number', 2)],
        [draw2, w4b, C('red', 'number', 3)],
      ],
      C('red', 'number', 5),
      config,
    );
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: w4.id, chosenColor: 'red' }));
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: wsn.id, chosenColor: 'green' }));
    expect(s2.pendingDraw).toBe(8);
    expect(s2.lastPenaltyValue).toBe(4);
    expect(s2.currentColor).toBe('green');
    // Ante el último valor 4, un +2 no alcanza pero otro +4 sí.
    expect(applyAction(s2, { type: 'playCard', playerId: 'p2', cardId: draw2.id })).toHaveProperty('error');
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p2', cardId: w4b.id, chosenColor: 'blue' }));
    expect(s2.pendingDraw).toBe(12);
  });

  it('sin castigo, stack de color va por color o símbolo y suma su valor', () => {
    const stack2 = C('red', 'stack2');
    const s = makeState(
      [
        [stack2, C('blue', 'number', 1)],
        [C('red', 'number', 2), C('red', 'number', 3)],
      ],
      C('red', 'number', 5),
      config,
    );
    const s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: stack2.id }));
    expect(s2.pendingDraw).toBe(2);
    expect(s2.turnIndex).toBe(1);

    const stack1Blue = C('blue', 'stack1');
    const t = makeState(
      [
        [stack1Blue, C('green', 'number', 1)],
        [C('red', 'number', 2), C('red', 'number', 3)],
      ],
      C('red', 'stack1'),
      config,
    );
    const t2 = ok(applyAction(t, { type: 'playCard', playerId: 'p0', cardId: stack1Blue.id }));
    expect(t2.pendingDraw).toBe(1);
    expect(t2.currentColor).toBe('blue');
  });

  it('ante stack3 un +2 no alcanza; ante stack1 sí', () => {
    const ws3 = C(null, 'wildStack3');
    const draw2 = C('red', 'draw2');
    const s = makeState(
      [
        [ws3, C('red', 'number', 1)],
        [draw2, C('red', 'number', 2)],
      ],
      C('red', 'number', 5),
      config,
    );
    const s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: ws3.id, chosenColor: 'red' }));
    expect(s2.pendingDraw).toBe(3);
    expect(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: draw2.id })).toHaveProperty('error');

    const stack1 = C('red', 'stack1');
    const draw2b = C('blue', 'draw2');
    const t = makeState(
      [
        [stack1, C('red', 'number', 1)],
        [draw2b, C('red', 'number', 2)],
        [C('red', 'number', 3), C('red', 'number', 4)],
      ],
      C('red', 'number', 5),
      config,
    );
    let t2 = ok(applyAction(t, { type: 'playCard', playerId: 'p0', cardId: stack1.id }));
    t2 = ok(applyAction(t2, { type: 'playCard', playerId: 'p1', cardId: draw2b.id }));
    expect(t2.pendingDraw).toBe(3);
    expect(t2.pendingKind).toBe('draw2');
  });
});

describe('vaciarse apilando castigos', () => {
  it('el turno salta manos vacías y gana el último que se vació al robar el siguiente', () => {
    const d1 = C('red', 'draw2');
    const d2 = C('blue', 'draw2');
    const s = makeState([[d1], [d2], [C('red', 'number', 3), C('red', 'number', 4)]], C('red', 'number', 5));
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: d1.id }));
    expect(s2.pendingWinnerId).toBe('p0');
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: d2.id }));
    expect(s2.pendingDraw).toBe(4);
    expect(s2.pendingWinnerId).toBe('p1');
    expect(s2.turnIndex).toBe(2);
    s2 = ok(applyAction(s2, { type: 'drawCard', playerId: 'p2' }));
    expect(s2.phase).toBe('roundEnd');
    expect(s2.roundWinnerId).toBe('p1');
  });

  it('con 2 jugadores, si ambos se vacían apilando la ronda termina ahí', () => {
    const d1 = C('red', 'draw2');
    const d2 = C('blue', 'draw2');
    const s = makeState([[d1], [d2]], C('red', 'number', 5));
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: d1.id }));
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: d2.id }));
    expect(s2.phase).toBe('roundEnd');
    expect(s2.roundWinnerId).toBe('p1');
    expect(s2.lastRoundPoints).toBe(0);
  });
});

describe('pack swap', () => {
  const config = cfg({ packs: { swap: true } as GameConfig['packs'] });

  it('swapOne intercambia una carta a ciegas con takeIndex', () => {
    const swapOne = C('red', 'swapOne');
    const give = C('green', 'number', 9);
    const keep = C('red', 'number', 1);
    const targetHand = [C('blue', 'number', 8), C('yellow', 'number', 7), C('green', 'number', 6)];
    const s = makeState([[swapOne, give, keep], targetHand], C('red', 'number', 5), config);
    expect(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: swapOne.id, targetId: 'p1' })).toHaveProperty(
      'error',
    );
    expect(
      applyAction(s, {
        type: 'playCard',
        playerId: 'p0',
        cardId: swapOne.id,
        targetId: 'p1',
        giveCardId: swapOne.id,
      }),
    ).toHaveProperty('error');
    const result = applyAction(s, {
      type: 'playCard',
      playerId: 'p0',
      cardId: swapOne.id,
      targetId: 'p1',
      giveCardId: give.id,
      takeIndex: 4, // módulo 3 = posición 1
    });
    const s2 = ok(result);
    expect(s2.players[0].hand.map((c) => c.id)).toEqual([keep.id, targetHand[1].id]);
    expect(s2.players[1].hand.map((c) => c.id)).toEqual([targetHand[0].id, targetHand[2].id, give.id]);
    expect(okEvents(result)).toContainEqual({ type: 'cardSwapped', playerId: 'p0', targetId: 'p1' });
    expect(s2.turnIndex).toBe(1);
    // legalActions ofrece un swapOne por objetivo y carta a entregar.
    expect(
      legalActions(s, 'p0').filter((a) => a.type === 'playCard' && a.cardId === swapOne.id),
    ).toHaveLength(2);
  });

  it('passHands rota todas las manos en la dirección del juego', () => {
    const pass = C('red', 'passHands');
    const rest0 = C('red', 'number', 1);
    const hand1 = [C('blue', 'number', 2), C('blue', 'number', 3)];
    const hand2 = [C('green', 'number', 4)];
    const s = makeState([[pass, rest0, C('red', 'number', 9)], hand1, hand2], C('red', 'number', 5), config);
    const result = applyAction(s, { type: 'playCard', playerId: 'p0', cardId: pass.id });
    const s2 = ok(result);
    expect(s2.players[0].hand.map((c) => c.id)).toEqual(hand2.map((c) => c.id));
    expect(s2.players[1].hand).toHaveLength(2); // la mano restante de p0
    expect(s2.players[2].hand.map((c) => c.id)).toEqual(hand1.map((c) => c.id));
    expect(okEvents(result)).toContainEqual({ type: 'handsPassed', direction: 1 });
    expect(s2.turnIndex).toBe(1);
    // Tu nueva mano tiene 1 carta: se abre tu ventana de UNO.
    expect(s2.unoWindow).toEqual({ playerId: 'p0', called: false });

    const passB = C('red', 'passHands');
    const restB = [C('red', 'number', 1), C('red', 'number', 2)];
    const hand1B = [C('blue', 'number', 3)];
    const hand2B = [C('green', 'number', 4), C('green', 'number', 5), C('green', 'number', 6)];
    const t = makeState([[passB, ...restB], hand1B, hand2B], C('red', 'number', 5), config, { direction: -1 });
    const t2 = ok(applyAction(t, { type: 'playCard', playerId: 'p0', cardId: passB.id }));
    expect(t2.players[0].hand.map((c) => c.id)).toEqual(hand1B.map((c) => c.id));
    expect(t2.players[1].hand.map((c) => c.id)).toEqual(hand2B.map((c) => c.id));
    expect(t2.players[2].hand.map((c) => c.id)).toEqual(restB.map((c) => c.id));
    expect(t2.turnIndex).toBe(2);
  });
});

describe('pack reverse', () => {
  const config = cfg({ packs: { reverse: true } as GameConfig['packs'] });

  it('reverseSkip revierte y salta al siguiente en la nueva dirección', () => {
    const rs = C('red', 'reverseSkip');
    const s = makeState(
      [
        [rs, C('red', 'number', 1)],
        [C('red', 'number', 2)],
        [C('red', 'number', 3)],
        [C('red', 'number', 4)],
      ],
      C('red', 'number', 5),
      config,
    );
    const result = applyAction(s, { type: 'playCard', playerId: 'p0', cardId: rs.id });
    const s2 = ok(result);
    expect(s2.direction).toBe(-1);
    expect(s2.turnIndex).toBe(2); // p3 saltado
    expect(okEvents(result)).toContainEqual({ type: 'skipped', playerId: 'p3' });

    const rs2 = C('red', 'reverseSkip');
    const t = makeState([[rs2, C('red', 'number', 1)], [C('red', 'number', 2)]], C('red', 'number', 5), config);
    const t2 = ok(applyAction(t, { type: 'playCard', playerId: 'p0', cardId: rs2.id }));
    expect(t2.direction).toBe(-1);
    expect(t2.turnIndex).toBe(0); // con 2 juegas de nuevo
  });

  it('reverseDraw2 revierte y manda +2 al siguiente en la nueva dirección', () => {
    const rd2 = C('red', 'reverseDraw2');
    const s = makeState(
      [
        [rd2, C('red', 'number', 1)],
        [C('red', 'number', 2), C('red', 'number', 3)],
        [C('red', 'number', 4), C('red', 'number', 6)],
      ],
      C('red', 'number', 5),
      config,
    );
    const s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: rd2.id }));
    expect(s2.direction).toBe(-1);
    expect(s2.pendingDraw).toBe(2);
    expect(s2.pendingKind).toBe('reverseDraw2');
    expect(s2.pendingFromId).toBe('p0');
    expect(s2.turnIndex).toBe(2);
    expect(s2.phase).toBe('awaitingStack');
  });

  it('reverseDraw2 apila ante un +2 revirtiendo de vuelta, y con 2 enfrentas tu propio +2', () => {
    const d2 = C('red', 'draw2');
    const rd2 = C('blue', 'reverseDraw2');
    const s = makeState(
      [
        [d2, C('red', 'number', 1)],
        [rd2, C('red', 'number', 2)],
        [C('red', 'number', 3), C('red', 'number', 4)],
      ],
      C('red', 'number', 5),
      config,
    );
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: d2.id }));
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: rd2.id }));
    expect(s2.direction).toBe(-1);
    expect(s2.pendingDraw).toBe(4);
    expect(s2.turnIndex).toBe(0);

    const rd2b = C('red', 'reverseDraw2');
    const own = C('blue', 'draw2');
    const t = makeState(
      [
        [rd2b, own, C('red', 'number', 1)],
        [C('red', 'number', 2), C('red', 'number', 3)],
      ],
      C('red', 'number', 5),
      config,
    );
    let t2 = ok(applyAction(t, { type: 'playCard', playerId: 'p0', cardId: rd2b.id }));
    expect(t2.turnIndex).toBe(0);
    expect(t2.pendingDraw).toBe(2);
    t2 = ok(applyAction(t2, { type: 'playCard', playerId: 'p0', cardId: own.id }));
    expect(t2.pendingDraw).toBe(4);
    expect(t2.turnIndex).toBe(1);
  });

  it('wildNoU regresa el castigo a quien lo mandó y exige color', () => {
    const d2 = C('red', 'draw2');
    const nou = C(null, 'wildNoU');
    const s = makeState(
      [
        [d2, C('red', 'number', 1), C('red', 'number', 2)],
        [nou, C('red', 'number', 3)],
        [C('red', 'number', 4), C('red', 'number', 6)],
      ],
      C('red', 'number', 5),
      config,
    );
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: d2.id }));
    expect(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: nou.id })).toHaveProperty('error');
    const result = applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: nou.id, chosenColor: 'green' });
    s2 = ok(result);
    expect(s2.turnIndex).toBe(0);
    expect(s2.pendingDraw).toBe(2);
    expect(s2.pendingFromId).toBe('p1');
    expect(s2.currentColor).toBe('green');
    expect(s2.phase).toBe('awaitingStack');
    expect(okEvents(result)).toContainEqual({
      type: 'penaltyReturned',
      playerId: 'p1',
      targetId: 'p0',
      amount: 2,
    });
    const before = s2.players[0].hand.length;
    s2 = ok(applyAction(s2, { type: 'drawCard', playerId: 'p0' }));
    expect(s2.players[0].hand).toHaveLength(before + 2);
    expect(s2.turnIndex).toBe(1);

    // Sin castigo pendiente no se puede jugar.
    const nou2 = C(null, 'wildNoU');
    const t = makeState([[nou2, C('red', 'number', 1)], [C('red', 'number', 2)]], C('red', 'number', 5), config);
    expect(
      applyAction(t, { type: 'playCard', playerId: 'p0', cardId: nou2.id, chosenColor: 'red' }),
    ).toHaveProperty('error');
  });

  it('wildPowerReverse revierte y todos los demás roban 1', () => {
    const power = C(null, 'wildPowerReverse');
    const s = makeState(
      [
        [power, C('red', 'number', 1)],
        [C('red', 'number', 2), C('red', 'number', 3)],
        [C('red', 'number', 4), C('red', 'number', 6), C('red', 'number', 7)],
      ],
      C('red', 'number', 5),
      config,
    );
    expect(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: power.id })).toHaveProperty('error');
    const s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: power.id, chosenColor: 'blue' }));
    expect(s2.direction).toBe(-1);
    expect(s2.currentColor).toBe('blue');
    expect(s2.players[0].hand).toHaveLength(1);
    expect(s2.players[1].hand).toHaveLength(3);
    expect(s2.players[2].hand).toHaveLength(4);
    expect(s2.turnIndex).toBe(2);

    const power2 = C(null, 'wildPowerReverse');
    const t = makeState(
      [
        [power2, C('red', 'number', 1)],
        [C('red', 'number', 2), C('red', 'number', 3)],
      ],
      C('red', 'number', 5),
      config,
    );
    const t2 = ok(applyAction(t, { type: 'playCard', playerId: 'p0', cardId: power2.id, chosenColor: 'red' }));
    expect(t2.players[1].hand).toHaveLength(3);
    expect(t2.turnIndex).toBe(0); // con 2 juegas de nuevo
  });
});

describe('pack speed', () => {
  const config = cfg({ packs: { speed: true } as GameConfig['packs'] });

  it('speed2: bajas 2 en el turno y la extra debe coincidir', () => {
    const speed2 = C('red', 'speed2');
    const extra = C('red', 'number', 9);
    const invalid = C('blue', 'number', 1);
    const s = makeState(
      [
        [speed2, extra, invalid],
        [C('red', 'number', 2), C('red', 'number', 3)],
      ],
      C('red', 'number', 5),
      config,
    );
    const result = applyAction(s, { type: 'playCard', playerId: 'p0', cardId: speed2.id });
    let s2 = ok(result);
    expect(s2.speedRemaining).toBe(1);
    expect(s2.turnIndex).toBe(0);
    expect(okEvents(result)).toContainEqual({ type: 'speedChain', playerId: 'p0', remaining: 1 });
    expect(applyAction(s2, { type: 'playCard', playerId: 'p0', cardId: invalid.id })).toHaveProperty('error');
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p0', cardId: extra.id }));
    expect(s2.speedRemaining).toBe(0);
    expect(s2.turnIndex).toBe(1);
    expect(s2.phase).toBe('awaitingPlay');
  });

  it('otra speed en la cadena suma su valor-1 extra', () => {
    const speed3 = C('red', 'speed3');
    const speed2 = C('red', 'speed2');
    const a = C('red', 'number', 1);
    const b = C('red', 'number', 2);
    const s = makeState(
      [
        [speed3, speed2, a, b, C('blue', 'number', 9)],
        [C('red', 'number', 3), C('red', 'number', 4)],
      ],
      C('red', 'number', 5),
      config,
    );
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: speed3.id }));
    expect(s2.speedRemaining).toBe(2);
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p0', cardId: speed2.id }));
    expect(s2.speedRemaining).toBe(2); // 2 - 1 (esta carta) + 1 (extra del speed2)
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p0', cardId: a.id }));
    expect(s2.speedRemaining).toBe(1);
    expect(s2.turnIndex).toBe(0);
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p0', cardId: b.id }));
    expect(s2.speedRemaining).toBe(0);
    expect(s2.turnIndex).toBe(1);
  });

  it('cadena fallida: robar con speedRemaining roba la diferencia y pasa el turno', () => {
    const speed3 = C('red', 'speed3');
    const s = makeState(
      [
        [speed3, C('blue', 'number', 9)],
        [C('red', 'number', 2), C('red', 'number', 3)],
      ],
      C('red', 'number', 5),
      config,
    );
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: speed3.id }));
    expect(s2.speedRemaining).toBe(2);
    const before = s2.players[0].hand.length;
    s2 = ok(applyAction(s2, { type: 'drawCard', playerId: 'p0' }));
    expect(s2.players[0].hand).toHaveLength(before + 2);
    expect(s2.speedRemaining).toBe(0);
    expect(s2.turnIndex).toBe(1);
  });

  it('castigo en cadena suma pendingDraw y pasa al siguiente al completar o fallar', () => {
    const speed2 = C('red', 'speed2');
    const d2 = C('red', 'draw2');
    const s = makeState(
      [
        [speed2, d2, C('blue', 'number', 1)],
        [C('red', 'number', 2), C('red', 'number', 3)],
      ],
      C('red', 'number', 5),
      config,
    );
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: speed2.id }));
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p0', cardId: d2.id }));
    expect(s2.pendingDraw).toBe(2);
    expect(s2.phase).toBe('awaitingStack');
    expect(s2.turnIndex).toBe(1);

    const speed3 = C('red', 'speed3');
    const d2b = C('red', 'draw2');
    const t = makeState(
      [
        [speed3, d2b, C('blue', 'number', 1)],
        [C('red', 'number', 2), C('red', 'number', 3)],
      ],
      C('red', 'number', 5),
      config,
    );
    let t2 = ok(applyAction(t, { type: 'playCard', playerId: 'p0', cardId: speed3.id }));
    t2 = ok(applyAction(t2, { type: 'playCard', playerId: 'p0', cardId: d2b.id }));
    expect(t2.speedRemaining).toBe(1);
    expect(t2.pendingDraw).toBe(2);
    expect(t2.turnIndex).toBe(0); // la cadena sigue, el castigo espera
    t2 = ok(applyAction(t2, { type: 'drawCard', playerId: 'p0' }));
    expect(t2.turnIndex).toBe(1);
    expect(t2.pendingDraw).toBe(2);
    expect(t2.phase).toBe('awaitingStack');
  });

  it('quedarse sin cartas en cadena gana la ronda', () => {
    const speed2 = C('red', 'speed2');
    const last = C('red', 'number', 9);
    const s = makeState([[speed2, last], [C('blue', 'number', 5), C('green', 'skip')]], C('red', 'number', 5), config);
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: speed2.id }));
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p0', cardId: last.id }));
    expect(s2.phase).toBe('roundEnd');
    expect(s2.roundWinnerId).toBe('p0');
    expect(s2.lastRoundPoints).toBe(25);
  });
});

describe('modo mentiroso', () => {
  const config = cfg({ modes: { liar: true } as GameConfig['modes'] });

  it('mentira revelada: roba 4 y se cancela el castigo anunciado', () => {
    const real = C('blue', 'number', 9);
    const s = makeState(
      [
        [real, C('red', 'number', 1), C('red', 'number', 2)],
        [C('red', 'number', 3), C('red', 'number', 4)],
        [C('red', 'number', 6), C('red', 'number', 7)],
      ],
      C('red', 'number', 5),
      config,
    );
    const result = applyAction(s, {
      type: 'playFaceDown',
      playerId: 'p0',
      cardId: real.id,
      announced: { color: 'red', kind: 'draw2' },
    });
    let s2 = ok(result);
    expect(s2.pendingDraw).toBe(2);
    expect(s2.turnIndex).toBe(1);
    expect(s2.liarPending).toMatchObject({ playerId: 'p0', penaltyAdded: 2 });
    const liarPlayed = okEvents(result).find((e) => e.type === 'liarPlayed');
    expect(liarPlayed).toEqual({
      type: 'liarPlayed',
      playerId: 'p0',
      announced: { color: 'red', kind: 'draw2' },
    });
    expect(liarPlayed).not.toHaveProperty('card');

    const challenge = applyAction(s2, { type: 'challengeLiar', playerId: 'p2' });
    s2 = ok(challenge);
    expect(okEvents(challenge)).toContainEqual({
      type: 'liarRevealed',
      playerId: 'p0',
      challengerId: 'p2',
      card: real,
      lied: true,
    });
    expect(s2.players[0].hand).toHaveLength(6); // 2 que le quedaban + 4
    expect(s2.pendingDraw).toBe(0);
    expect(s2.pendingKind).toBeNull();
    expect(s2.lastPenaltyValue).toBe(0);
    expect(s2.liarPending).toBeNull();
    expect(s2.turnIndex).toBe(1); // siguiente al mentiroso
    expect(s2.phase).toBe('awaitingPlay');
  });

  it('verdad: el acusador roba 4 y el efecto anunciado se queda', () => {
    const real = C('red', 'draw2');
    const s = makeState(
      [
        [real, C('red', 'number', 1)],
        [C('red', 'number', 3), C('red', 'number', 4)],
      ],
      C('red', 'number', 5),
      config,
    );
    let s2 = ok(
      applyAction(s, {
        type: 'playFaceDown',
        playerId: 'p0',
        cardId: real.id,
        announced: { color: 'red', kind: 'draw2' },
      }),
    );
    const challenge = applyAction(s2, { type: 'challengeLiar', playerId: 'p1' });
    s2 = ok(challenge);
    expect(okEvents(challenge)).toContainEqual(
      expect.objectContaining({ type: 'liarRevealed', lied: false }),
    );
    expect(s2.players[1].hand).toHaveLength(6);
    expect(s2.pendingDraw).toBe(2);
    expect(s2.liarPending).toBeNull();
    expect(s2.turnIndex).toBe(1);
    s2 = ok(applyAction(s2, { type: 'drawCard', playerId: 'p1' }));
    expect(s2.players[1].hand).toHaveLength(8);
  });

  it('sin reto la jugada vale como anunciada y la ventana cierra', () => {
    const real = C('blue', 'number', 9);
    const blueSkip = C('blue', 'skip');
    const s = makeState(
      [
        [real, C('red', 'number', 1), C('red', 'number', 2)],
        [C('red', 'number', 3), C('red', 'number', 4)],
        [blueSkip, C('red', 'number', 6)],
      ],
      C('red', 'number', 5),
      config,
    );
    let s2 = ok(
      applyAction(s, {
        type: 'playFaceDown',
        playerId: 'p0',
        cardId: real.id,
        announced: { color: 'red', kind: 'skip' },
      }),
    );
    expect(s2.turnIndex).toBe(2); // p1 saltado según el anuncio
    // p2 coincide con el símbolo anunciado (skip), no con la carta real.
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p2', cardId: blueSkip.id }));
    expect(s2.liarPending).toBeNull();
    expect(applyAction(s2, { type: 'challengeLiar', playerId: 'p1' })).toHaveProperty('error');
  });

  it('anuncio ilegal se rechaza: no coincide, tipo no permitido y no apilable', () => {
    const real = C('green', 'number', 9);
    const s = makeState(
      [
        [real, C('red', 'number', 1)],
        [C('red', 'number', 3), C('red', 'number', 4)],
      ],
      C('red', 'number', 5),
      config,
    );
    expect(
      applyAction(s, {
        type: 'playFaceDown',
        playerId: 'p0',
        cardId: real.id,
        announced: { color: 'blue', kind: 'number', value: 9 },
      }),
    ).toHaveProperty('error');
    expect(
      applyAction(s, {
        type: 'playFaceDown',
        playerId: 'p0',
        cardId: real.id,
        announced: { color: 'red', kind: 'stack1' },
      }),
    ).toHaveProperty('error');
    expect(
      applyAction(s, {
        type: 'playFaceDown',
        playerId: 'p0',
        cardId: real.id,
        announced: { color: 'red', kind: 'number', value: 10 },
      }),
    ).toHaveProperty('error');

    const w4 = C(null, 'wild4');
    const realB = C('green', 'number', 9);
    const t = makeState(
      [
        [w4, C('red', 'number', 1)],
        [realB, C('red', 'number', 3)],
      ],
      C('red', 'number', 5),
      config,
    );
    const t2 = ok(applyAction(t, { type: 'playCard', playerId: 'p0', cardId: w4.id, chosenColor: 'red' }));
    expect(
      applyAction(t2, {
        type: 'playFaceDown',
        playerId: 'p1',
        cardId: realB.id,
        announced: { color: 'red', kind: 'draw2' },
      }),
    ).toHaveProperty('error');
    const t3 = ok(
      applyAction(t2, {
        type: 'playFaceDown',
        playerId: 'p1',
        cardId: realB.id,
        announced: { color: 'green', kind: 'wild4' },
      }),
    );
    expect(t3.pendingDraw).toBe(8);
    expect(t3.currentColor).toBe('green');
  });

  it('mentira de reversa: la dirección se revierte de vuelta y el color pasa al real', () => {
    const real = C('blue', 'number', 9);
    const s = makeState(
      [
        [real, C('red', 'number', 1), C('red', 'number', 2)],
        [C('red', 'number', 3), C('red', 'number', 4)],
        [C('red', 'number', 6), C('red', 'number', 7)],
      ],
      C('red', 'number', 5),
      config,
    );
    let s2 = ok(
      applyAction(s, {
        type: 'playFaceDown',
        playerId: 'p0',
        cardId: real.id,
        announced: { color: 'red', kind: 'reverse' },
      }),
    );
    expect(s2.direction).toBe(-1);
    expect(s2.turnIndex).toBe(2);
    s2 = ok(applyAction(s2, { type: 'challengeLiar', playerId: 'p1' }));
    expect(s2.direction).toBe(1);
    expect(s2.currentColor).toBe('blue');
    expect(s2.turnIndex).toBe(1);
  });

  it('anuncio comodín acepta swap real como verdad; legalActions incluye boca abajo por carta', () => {
    const real = C(null, 'swap');
    const s = makeState(
      [
        [real, C('red', 'number', 1), C('blue', 'number', 2)],
        [C('red', 'number', 3), C('red', 'number', 4)],
      ],
      C('red', 'number', 5),
      config,
    );
    const faceDown = legalActions(s, 'p0').filter((a) => a.type === 'playFaceDown');
    expect(faceDown).toHaveLength(3);
    let s2 = ok(
      applyAction(s, {
        type: 'playFaceDown',
        playerId: 'p0',
        cardId: real.id,
        announced: { color: 'green', kind: 'wild' },
      }),
    );
    expect(s2.currentColor).toBe('green');
    expect(legalActions(s2, 'p1').some((a) => a.type === 'challengeLiar')).toBe(true);
    s2 = ok(applyAction(s2, { type: 'challengeLiar', playerId: 'p1' }));
    expect(s2.players[1].hand).toHaveLength(6);
    expect(s2.currentColor).toBe('green');
  });
});

describe('modo No Mercy', () => {
  const config = cfg({ modes: { noMercy: true } as GameConfig['modes'] });

  it('el 7 intercambia tu mano completa y exige objetivo', () => {
    const seven = C('red', 'number', 7);
    const s = makeState(
      [
        [seven, C('red', 'number', 1)],
        [C('blue', 'number', 9), C('green', 'number', 8), C('yellow', 'number', 6)],
        [C('red', 'number', 3), C('red', 'number', 4)],
      ],
      C('red', 'number', 5),
      config,
    );
    expect(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: seven.id })).toHaveProperty('error');
    expect(
      legalActions(s, 'p0').filter((a) => a.type === 'playCard' && a.cardId === seven.id),
    ).toHaveLength(2); // un objetivo por jugador
    const result = applyAction(s, { type: 'playCard', playerId: 'p0', cardId: seven.id, targetId: 'p1' });
    const s2 = ok(result);
    expect(s2.players[0].hand).toHaveLength(3);
    expect(s2.players[1].hand).toHaveLength(1);
    expect(okEvents(result)).toContainEqual({ type: 'handsSwapped', playerId: 'p0', targetId: 'p1' });
    expect(s2.turnIndex).toBe(1);

    // En clásico el 7 es un número normal, sin objetivo.
    const sevenClassic = C('red', 'number', 7);
    const t = makeState(
      [
        [sevenClassic, C('red', 'number', 1)],
        [C('red', 'number', 2), C('red', 'number', 3)],
      ],
      C('red', 'number', 5),
    );
    expect(ok(applyAction(t, { type: 'playCard', playerId: 'p0', cardId: sevenClassic.id })).turnIndex).toBe(1);
  });

  it('el 0 pasa todas las manos en dirección', () => {
    const zero = C('red', 'number', 0);
    const rest0 = [C('red', 'number', 1), C('red', 'number', 2)];
    const hand1 = [C('blue', 'number', 3)];
    const hand2 = [C('green', 'number', 4), C('green', 'number', 6), C('green', 'number', 7)];
    const s = makeState([[zero, ...rest0], hand1, hand2], C('red', 'number', 5), config);
    const result = applyAction(s, { type: 'playCard', playerId: 'p0', cardId: zero.id });
    const s2 = ok(result);
    expect(s2.players[0].hand.map((c) => c.id)).toEqual(hand2.map((c) => c.id));
    expect(s2.players[1].hand.map((c) => c.id)).toEqual(rest0.map((c) => c.id));
    expect(s2.players[2].hand.map((c) => c.id)).toEqual(hand1.map((c) => c.id));
    expect(okEvents(result)).toContainEqual({ type: 'handsPassed', direction: 1 });
    expect(s2.turnIndex).toBe(1);
  });

  it('robar sin castigo sigue hasta que salga una jugable', () => {
    const s = makeState(
      [
        [C('blue', 'number', 9)],
        [C('red', 'number', 2), C('red', 'number', 3)],
      ],
      C('red', 'number', 5),
      config,
    );
    const playable = C('red', 'number', 8);
    s.drawPile = [playable, C('blue', 'number', 2), C('green', 'number', 3)]; // pop: verde, azul, roja
    let s2 = ok(applyAction(s, { type: 'drawCard', playerId: 'p0' }));
    expect(s2.players[0].hand).toHaveLength(4);
    expect(s2.phase).toBe('awaitingDrawPlay');
    expect(s2.drawnCardId).toBe(playable.id);
    expect(s2.turnIndex).toBe(0);
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p0', cardId: playable.id }));
    expect(s2.turnIndex).toBe(1);
  });

  it('eliminación a 25 tras robar castigo: la mano regresa al mazo y se salta al eliminado', () => {
    const s = makeState(
      [manyCards(24), [C('red', 'number', 2), C('blue', 'number', 3)], [C('red', 'number', 4), C('blue', 'number', 6)]],
      C('red', 'number', 5),
      config,
      { pendingDraw: 2, pendingKind: 'draw2', lastPenaltyValue: 2, phase: 'awaitingStack' },
    );
    const drawBefore = s.drawPile.length;
    const result = applyAction(s, { type: 'drawCard', playerId: 'p0' });
    let s2 = ok(result);
    expect(s2.players[0].eliminated).toBe(true);
    expect(s2.players[0].hand).toHaveLength(0);
    expect(okEvents(result)).toContainEqual({ type: 'playerEliminated', playerId: 'p0' });
    expect(s2.drawPile).toHaveLength(drawBefore - 2 + 26);
    expect(s2.phase).toBe('awaitingPlay');
    expect(s2.turnIndex).toBe(1);
    // El turno salta al eliminado al dar la vuelta.
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: s2.players[1].hand[0].id }));
    expect(s2.turnIndex).toBe(2);
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p2', cardId: s2.players[2].hand[0].id }));
    expect(s2.turnIndex).toBe(1);
    expect(legalActions(s2, 'p0')).toEqual([]);
  });

  it('último jugador en pie gana la ronda', () => {
    const s = makeState(
      [manyCards(24), [C('red', 'number', 2), C('blue', 'number', 3)]],
      C('red', 'number', 5),
      config,
      { pendingDraw: 2, pendingKind: 'draw2', lastPenaltyValue: 2, phase: 'awaitingStack' },
    );
    const s2 = ok(applyAction(s, { type: 'drawCard', playerId: 'p0' }));
    expect(s2.phase).toBe('roundEnd');
    expect(s2.roundWinnerId).toBe('p1');
    expect(s2.lastRoundPoints).toBe(0); // la mano eliminada regresó al mazo
  });

  it('si quien roba el castigo se elimina con ganador en espera, se cuentan puntos igual', () => {
    const w4 = C(null, 'wild4');
    const s = makeState(
      [[w4], manyCards(22), [C('blue', 'number', 9)]],
      C('red', 'number', 5),
      config,
    );
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: w4.id, chosenColor: 'red' }));
    expect(s2.pendingWinnerId).toBe('p0');
    s2 = ok(applyAction(s2, { type: 'drawCard', playerId: 'p1' }));
    expect(s2.players[1].eliminated).toBe(true);
    expect(s2.phase).toBe('roundEnd');
    expect(s2.roundWinnerId).toBe('p0');
    expect(s2.lastRoundPoints).toBe(9); // solo la mano no eliminada de p2
  });

  it('+6 y +10 se apilan según la regla unificada', () => {
    const draw6 = C(null, 'draw6');
    const draw10 = C(null, 'draw10');
    const w4 = C(null, 'wild4');
    const draw6b = C(null, 'draw6');
    const s = makeState(
      [
        [draw6, C('red', 'number', 1)],
        [w4, draw10, C('red', 'number', 2)],
        [draw6b, C('red', 'number', 3), C('red', 'number', 4)],
      ],
      C('red', 'number', 5),
      config,
    );
    let s2 = ok(applyAction(s, { type: 'playCard', playerId: 'p0', cardId: draw6.id, chosenColor: 'red' }));
    expect(s2.pendingDraw).toBe(6);
    expect(s2.pendingKind).toBe('draw6');
    expect(s2.lastPenaltyValue).toBe(6);
    // Ante +6 un +4 no alcanza; un +10 sí.
    expect(
      applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: w4.id, chosenColor: 'red' }),
    ).toHaveProperty('error');
    s2 = ok(applyAction(s2, { type: 'playCard', playerId: 'p1', cardId: draw10.id, chosenColor: 'blue' }));
    expect(s2.pendingDraw).toBe(16);
    expect(s2.pendingKind).toBe('draw10');
    expect(s2.currentColor).toBe('blue');
    // Ante +10 un +6 no alcanza.
    expect(
      applyAction(s2, { type: 'playCard', playerId: 'p2', cardId: draw6b.id, chosenColor: 'red' }),
    ).toHaveProperty('error');
    const before = s2.players[2].hand.length;
    s2 = ok(applyAction(s2, { type: 'drawCard', playerId: 'p2' }));
    expect(s2.players[2].hand).toHaveLength(before + 16);
    expect(s2.turnIndex).toBe(0);
  });
});

describe('carta inicial con packs y expulsión con eliminados', () => {
  it('la carta inicial nunca es comodín y su efecto queda consistente', () => {
    const config = cfg({
      packs: { stack: true, swap: true, reverse: true, speed: true },
      modes: { liar: true, noMercy: true },
    });
    for (let seed = 1; seed <= 60; seed++) {
      const s = createGame(['a', 'b', 'c', 'd'], seed, config);
      const top = topCard(s);
      expect(top.color).not.toBeNull();
      const total = s.drawPile.length + s.discardPile.length + s.players.reduce((n, p) => n + p.hand.length, 0);
      expect(total).toBe(192);
      if (top.kind === 'stack1' || top.kind === 'stack2' || top.kind === 'draw2' || top.kind === 'reverseDraw2') {
        expect(s.pendingDraw).toBeGreaterThan(0);
        expect(s.phase).toBe('awaitingStack');
        expect(s.turnIndex).toBe(1);
      }
      if (top.kind === 'speed2' || top.kind === 'speed3') {
        expect(s.speedRemaining).toBe(top.kind === 'speed2' ? 1 : 2);
        expect(s.turnIndex).toBe(1);
      }
      if (top.kind === 'reverse' || top.kind === 'reverseSkip') {
        expect(s.direction).toBe(-1);
        expect(s.turnIndex).toBe(0);
      }
      for (const p of s.players) expect(p.eliminated).toBe(false);
    }
  });

  it('removePlayer respeta eliminados al pasar el turno', () => {
    const s = makeState(
      [
        [C('red', 'number', 1), C('red', 'number', 2)],
        [C('red', 'number', 3)],
        [C('red', 'number', 4), C('red', 'number', 6)],
        [C('red', 'number', 7), C('red', 'number', 8)],
      ],
      C('red', 'number', 5),
      cfg({ modes: { noMercy: true } as GameConfig['modes'] }),
    );
    s.players[1].eliminated = true;
    s.players[1].hand = [];
    const s2 = ok(removePlayer(s, 'p0'));
    expect(s2.players.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(s2.players[s2.turnIndex].id).toBe('p2'); // salta al eliminado p1
  });
});
