import { describe, expect, it } from 'vitest';
import { legalActions, type GameEvent } from '@una/engine';
import { RoomCore, TURN_DURATION_MS } from '../src/index.js';

// Tests de la lógica de sala (RoomCore): timer de turnos y expulsión en
// plena partida. Sin red: se maneja el estado directamente, igual que lo
// hacen el servidor Node y el Durable Object.

/** Sala con 3 jugadores (Ana anfitiora, Beto, Caro) y partida iniciada. */
function startedRoom() {
  const room = RoomCore.create('TEST01');
  room.join({ name: 'Ana', avatar: '🦊' });
  room.join({ name: 'Beto', avatar: '🐼' });
  room.join({ name: 'Caro', avatar: '🐸' });
  const [ana, beto] = room.state.players;
  const start = room.start(ana.id);
  expect(start.ok).toBe(true);
  return { room, ana, beto };
}

function turnPlayerId(room: RoomCore): string {
  const game = room.state.game!;
  return game.players[game.turnIndex].id;
}

/**
 * Fija quién tiene el turno (índice en game.players) y limpia los efectos
 * de la carta inicial: el reparto es aleatorio y las pruebas de kick/timer
 * necesitan saber exactamente de quién es el turno.
 */
function forceTurn(room: RoomCore, index: number): void {
  const game = room.state.game!;
  game.turnIndex = index;
  game.phase = 'awaitingPlay';
  game.pendingDraw = 0;
  game.pendingKind = null;
  game.pendingFromId = null;
  game.speedRemaining = 0;
  game.drawnCardId = null;
  game.drawnCount = 0;
}

/** Cualquier acción legal del jugador con el turno (para reiniciar timer). */
function doTurnAction(room: RoomCore): void {
  const game = room.state.game!;
  const turnId = turnPlayerId(room);
  const actions = legalActions(game, turnId);
  const action =
    actions.find((a) => a.type === 'drawCard') ??
    actions.find((a) => a.type === 'passAfterDraw') ??
    actions.find((a) => a.type === 'playCard' || a.type === 'playFaceDown');
  expect(action, 'debe existir alguna acción legal').toBeDefined();
  const result = room.action(turnId, action);
  expect(result.ok).toBe(true);
}

describe('timer de turnos (RoomCore)', () => {
  it('en el lobby no hay deadline', () => {
    const room = RoomCore.create('TEST02');
    room.join({ name: 'Ana' });
    expect(room.state.turnDeadlineAt).toBeNull();
    const view = room.buildView(room.state.players[0].id, '¡Una!') as {
      turnDeadlineAt: number | null;
    };
    expect(view.turnDeadlineAt).toBeNull();
  });

  it('al iniciar la partida hay deadline ~TURN_DURATION_MS en el futuro', () => {
    const { room } = startedRoom();
    expect(room.state.turnDeadlineAt).not.toBeNull();
    const delta = room.state.turnDeadlineAt! - Date.now();
    expect(delta).toBeGreaterThan(TURN_DURATION_MS - 2000);
    expect(delta).toBeLessThanOrEqual(TURN_DURATION_MS);
    // La vista lo expone en la raíz y también dentro de la vista de juego
    // (el cliente lee game.turnDeadlineAt).
    const view = room.buildView(turnPlayerId(room), '¡Una!') as {
      turnDeadlineAt: number | null;
      game: { turnDeadlineAt: number | null } | null;
    };
    expect(view.turnDeadlineAt).toBe(room.state.turnDeadlineAt);
    expect(view.game?.turnDeadlineAt).toBe(room.state.turnDeadlineAt);
  });

  it('cada acción exitosa reinicia el deadline', async () => {
    const { room } = startedRoom();
    const before = room.state.turnDeadlineAt!;
    await new Promise((r) => setTimeout(r, 10));
    doTurnAction(room);
    expect(room.state.turnDeadlineAt!).toBeGreaterThan(before);
  });

  it('turnTimeout antes del deadline no hace nada', () => {
    const { room } = startedRoom();
    expect(room.turnTimeout(Date.now())).toBeNull();
    expect(room.turnTimeout(room.state.turnDeadlineAt! - 1)).toBeNull();
    // El estado no cambió: sin eventos ni cartas robadas.
    expect(room.state.game!.players[room.state.game!.turnIndex].hand).toHaveLength(7);
  });

  it('al vencer: roba 1 carta, evento turnTimeout, turno nuevo y deadline reiniciado', () => {
    const { room } = startedRoom();
    const before = turnPlayerId(room);
    const handBefore = room.state.game!.players.find((p) => p.id === before)!.hand.length;
    const deadline = room.state.turnDeadlineAt!;
    const result = room.turnTimeout(deadline + 1);
    expect(result).not.toBeNull();
    expect(result!.playerId).toBe(before);
    const types = result!.events.map((e: GameEvent) => e.type);
    expect(types).toContain('turnTimeout');
    expect(types).toContain('drewCards');
    expect(types).toContain('turnChanged');
    expect(room.state.game!.players.find((p) => p.id === before)!.hand).toHaveLength(
      handBefore + 1,
    );
    expect(turnPlayerId(room)).not.toBe(before);
    // Deadline nuevo, en el futuro, para el siguiente jugador.
    expect(room.state.turnDeadlineAt!).toBeGreaterThan(Date.now());
    // Una segunda pasada inmediata no vuelve a vencer.
    expect(room.turnTimeout(Date.now())).toBeNull();
  });

  it('sin partida en curso no hay nada que vencer', () => {
    const room = RoomCore.create('TEST03');
    expect(room.turnTimeout(Date.now() + 10_000)).toBeNull();
  });

  it('el deadline sobrevive serialización (hibernación del DO)', () => {
    const { room } = startedRoom();
    const deadline = room.state.turnDeadlineAt!;
    const restored = RoomCore.fromJSON(room.toJSON());
    expect(restored).not.toBeNull();
    expect(restored!.state.turnDeadlineAt).toBe(deadline);
    // Y el timer sigue aplicable tras la restauración.
    const result = restored!.turnTimeout(deadline + 1);
    expect(result).not.toBeNull();
  });

  it('salas viejas persistidas en plena partida arrancan el timer al cargar', () => {
    const { room } = startedRoom();
    const json = room.toJSON() as Record<string, unknown>;
    delete json.turnDeadlineAt;
    const restored = RoomCore.fromJSON(json);
    expect(restored).not.toBeNull();
    expect(restored!.state.status).toBe('playing');
    expect(restored!.state.turnDeadlineAt).not.toBeNull();
    expect(restored!.state.turnDeadlineAt!).toBeGreaterThan(Date.now());
  });

  it('volver al lobby quita el deadline', () => {
    const { room, ana } = startedRoom();
    room.backToLobby(ana.id);
    expect(room.state.turnDeadlineAt).toBeNull();
    expect(room.turnTimeout(Date.now() + 10_000)).toBeNull();
  });
});

describe('host:kick en plena partida', () => {
  it('expulsar a quien tiene el turno avanza el turno y no cuelga el timer', () => {
    const { room, ana, beto } = startedRoom();
    // Se fija el turno en Beto (índice 1) sin depender de la carta inicial.
    forceTurn(room, 1);
    expect(turnPlayerId(room)).toBe(beto.id);
    room.disconnect(beto.id);
    const kick = room.kick(ana.id, beto.id);
    expect(kick.ok).toBe(true);
    // La sala sigue jugando y el turno recayó en Caro (siguiente vivo).
    expect(room.state.status).toBe('playing');
    expect(turnPlayerId(room)).not.toBe(beto.id);
    expect(room.state.game!.players.some((p) => p.id === beto.id)).toBe(false);
    // El timer se reinició para el nuevo jugador.
    expect(room.state.turnDeadlineAt).not.toBeNull();
    expect(room.state.turnDeadlineAt!).toBeGreaterThan(Date.now());
    // Y el timer sigue funcionando: Caro vence y pasa a Ana.
    const next = turnPlayerId(room);
    const result = room.turnTimeout(room.state.turnDeadlineAt! + 1);
    expect(result?.playerId).toBe(next);
    expect(turnPlayerId(room)).not.toBe(next);
    expect(room.state.status).toBe('playing');
  });

  it('expulsar a quien NO tiene el turno deja el juego intacto', () => {
    const { room, ana, beto } = startedRoom();
    // Turno en Beto (índice 1); Caro (índice 2) no lo tiene.
    forceTurn(room, 1);
    const caro = room.state.players.find((p) => p.name === 'Caro')!;
    room.disconnect(caro.id);
    const kick = room.kick(ana.id, caro.id);
    expect(kick.ok).toBe(true);
    expect(turnPlayerId(room)).toBe(beto.id);
    expect(room.state.turnDeadlineAt).not.toBeNull();
    expect(room.state.game!.players).toHaveLength(2);
  });

  it('en partida también se puede sacar a un jugador conectado', () => {
    // Regla nueva (v4): el anfitrión puede sacar a cualquiera en plena
    // partida; la confirmación la pide la interfaz.
    const { room, ana, beto } = startedRoom();
    const kick = room.kick(ana.id, beto.id);
    expect(kick.ok).toBe(true);
    expect(room.state.game!.players).toHaveLength(2);
    expect(turnPlayerId(room)).not.toBe(beto.id);
    expect(room.state.turnDeadlineAt).not.toBeNull();
  });

  it('con 2 jugadores, si se va el del turno la partida termina', () => {
    const room = RoomCore.create('TEST04');
    room.join({ name: 'Ana' });
    room.join({ name: 'Beto' });
    const [ana, beto] = room.state.players;
    expect(room.start(ana.id).ok).toBe(true);
    room.disconnect(beto.id);
    const kick = room.kick(ana.id, beto.id);
    expect(kick.ok).toBe(true);
    // Quedó uno solo: la ronda termina y no hay turno activo.
    expect(room.state.status).toBe('roundEnd');
    expect(room.state.turnDeadlineAt).toBeNull();
    expect(room.turnTimeout(Date.now() + 10_000)).toBeNull();
  });
});
