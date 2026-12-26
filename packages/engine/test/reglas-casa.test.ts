import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createGame,
  DEFAULT_CONFIG,
  type Card,
  type GameConfig,
  type GameState,
} from '../src/index.js';

let uid = 0;
const C = (color: Card['color'], kind: Card['kind'], value?: number): Card => ({
  id: `casa${uid++}`,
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

function makeState(
  hands: Card[][],
  top: Card,
  config: GameConfig,
  drawPile: Card[],
): GameState {
  const ids = hands.map((_, i) => `p${i}`);
  const base = createGame(ids, 99, config);
  base.players = ids.map((id, i) => ({
    id,
    hand: hands[i],
    connected: true,
    calledUno: false,
    eliminated: false,
  }));
  base.drawPile = drawPile;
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
  base.drawnCount = 0;
  base.unoWindow = null;
  base.pendingWinnerId = null;
  base.roundWinnerId = null;
  return base;
}

function ok(result: ReturnType<typeof applyAction>): GameState {
  if ('error' in result) throw new Error(`Error inesperado: ${result.error}`);
  return result.state;
}

describe('regla de casa: comer hasta que salga jugable', () => {
  it('viene activada por defecto', () => {
    expect(DEFAULT_CONFIG.houseRules.drawUntilPlayable).toBe(true);
    expect(createGame(['a', 'b'], 1).config.houseRules.drawUntilPlayable).toBe(true);
  });

  it('activada: come las no jugables y la última jugable se puede bajar o guardar', () => {
    const playable = C('red', 'number', 7);
    // drawPile se roba con pop(): azul 9, verde 3 y al final roja 7.
    const s = makeState(
      [[C('blue', 'number', 1)], [C('red', 'number', 2)]],
      C('red', 'number', 5),
      cfg(),
      [playable, C('green', 'number', 3), C('blue', 'number', 9)],
    );
    const result = applyAction(s, { type: 'drawCard', playerId: 'p0' });
    const s2 = ok(result);
    expect(s2.players[0].hand).toHaveLength(4); // 1 + comió 3
    expect(s2.drawnCount).toBe(3);
    expect(s2.phase).toBe('awaitingDrawPlay');
    expect(s2.drawnCardId).toBe(playable.id);
    expect(s2.turnIndex).toBe(0);
    if (!('error' in result)) {
      expect(result.events).toContainEqual({
        type: 'drewCards', playerId: 'p0', count: 3, penalty: false,
      });
    }
    // Solo la última robada puede bajar; las comidas antes no.
    const eaten = s2.players[0].hand[1];
    expect(applyAction(s2, { type: 'playCard', playerId: 'p0', cardId: eaten.id }))
      .toHaveProperty('error');
    // Guardársela y pasar también vale.
    const passed = ok(applyAction(s2, { type: 'passAfterDraw', playerId: 'p0' }));
    expect(passed.turnIndex).toBe(1);
    expect(passed.players[0].hand).toHaveLength(4);
    // O bajarla.
    const played = ok(applyAction(s2, { type: 'playCard', playerId: 'p0', cardId: playable.id }));
    expect(played.discardPile[played.discardPile.length - 1].id).toBe(playable.id);
    expect(played.turnIndex).toBe(1);
  });

  it('desactivada: regla oficial, roba solo 1 aunque no sirva y pasa el turno', () => {
    const s = makeState(
      [[C('blue', 'number', 1)], [C('red', 'number', 2)]],
      C('red', 'number', 5),
      cfg({ houseRules: { drawUntilPlayable: false } }),
      [C('red', 'number', 7), C('blue', 'number', 9)],
    );
    const s2 = ok(applyAction(s, { type: 'drawCard', playerId: 'p0' }));
    expect(s2.players[0].hand).toHaveLength(2);
    expect(s2.drawnCount).toBe(1);
    expect(s2.phase).toBe('awaitingPlay');
    expect(s2.turnIndex).toBe(1);
  });

  it('desactivada pero la única robada sirve: puede bajarla o pasar', () => {
    const playable = C('yellow', 'number', 5); // coincide por número
    const s = makeState(
      [[C('blue', 'number', 1)], [C('red', 'number', 2)]],
      C('red', 'number', 5),
      cfg({ houseRules: { drawUntilPlayable: false } }),
      [playable],
    );
    const s2 = ok(applyAction(s, { type: 'drawCard', playerId: 'p0' }));
    expect(s2.phase).toBe('awaitingDrawPlay');
    expect(s2.drawnCardId).toBe(playable.id);
    expect(s2.drawnCount).toBe(1);
  });

  it('aplica en modo mentiroso: come hasta jugable y solo esa baja boca abajo', () => {
    const playable = C('red', 'number', 8);
    const s = makeState(
      [[C('blue', 'number', 1)], [C('red', 'number', 2)]],
      C('red', 'number', 5),
      cfg({ modes: { liar: true, noMercy: false } }),
      [playable, C('blue', 'number', 9)],
    );
    // La primera que come (azul 9) no encaja de cara; la segunda (roja 8) sí.
    const s2 = ok(applyAction(s, { type: 'drawCard', playerId: 'p0' }));
    expect(s2.drawnCount).toBe(2);
    expect(s2.drawnCardId).toBe(playable.id);
    const eaten = s2.players[0].hand[1];
    expect(applyAction(s2, {
      type: 'playFaceDown', playerId: 'p0', cardId: eaten.id,
      announced: { color: 'red', kind: 'wild' },
    })).toHaveProperty('error');
    const s3 = ok(applyAction(s2, {
      type: 'playFaceDown', playerId: 'p0', cardId: playable.id,
      announced: { color: 'red', kind: 'number', value: 8 },
    }));
    expect(s3.liarPending?.playerId).toBe('p0');
  });

  it('en Sin piedad siempre come hasta jugable, aunque el interruptor esté apagado', () => {
    const playable = C('red', 'number', 7);
    const s = makeState(
      [[C('blue', 'number', 1)], [C('red', 'number', 2)]],
      C('red', 'number', 5),
      cfg({
        modes: { liar: false, noMercy: true },
        houseRules: { drawUntilPlayable: false },
      }),
      [playable, C('green', 'number', 3), C('blue', 'number', 9)],
    );
    const s2 = ok(applyAction(s, { type: 'drawCard', playerId: 'p0' }));
    expect(s2.drawnCount).toBe(3);
    expect(s2.drawnCardId).toBe(playable.id);
    expect(s2.phase).toBe('awaitingDrawPlay');
  });

  it('con packs también: una carta de pack del color vigente detiene la comida', () => {
    const playable = C('red', 'stack1');
    const s = makeState(
      [[C('blue', 'number', 1)], [C('red', 'number', 2)]],
      C('red', 'number', 5),
      cfg({ packs: { stack: true, swap: false, reverse: false, speed: false } }),
      [playable, C('blue', 'number', 9)],
    );
    const s2 = ok(applyAction(s, { type: 'drawCard', playerId: 'p0' }));
    expect(s2.drawnCount).toBe(2);
    expect(s2.drawnCardId).toBe(playable.id);
  });

  it('si se acaba el mazo comiendo, rebaraja el descarte y sigue', () => {
    const s = makeState(
      [[C('blue', 'number', 1)], [C('red', 'number', 2)]],
      C('red', 'number', 5),
      cfg(),
      [C('blue', 'number', 9)],
    );
    s.discardPile = [C('red', 'number', 7), C('green', 'number', 3), C('red', 'number', 5)];
    const result = applyAction(s, { type: 'drawCard', playerId: 'p0' });
    const s2 = ok(result);
    // Come azul 9, rebaraja [roja 7, verde 3] y come hasta la roja 7.
    expect(s2.phase).toBe('awaitingDrawPlay');
    expect(s2.players[0].hand.some((c) => c.color === 'red' && c.value === 7)).toBe(true);
    expect(s2.drawnCount).toBeGreaterThanOrEqual(2);
    if (!('error' in result)) {
      expect(result.events.some((e) => e.type === 'reshuffled')).toBe(true);
    }
  });
});
