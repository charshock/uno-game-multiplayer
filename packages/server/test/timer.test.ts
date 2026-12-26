import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppServer, type AppServer } from '../src/index.js';
import { TestClient, createRoom, emitAck, nextView, type RoomView } from './helpers.js';

// Timer de turnos del servidor Node: misma regla que la alarma del
// Durable Object en producción. El barrido corre cada segundo, así que el
// test espera a que caiga el vencimiento forzado del deadline.

let server: AppServer;
let baseUrl: string;
const clients: TestClient[] = [];

async function connect(code: string): Promise<TestClient> {
  const client = await TestClient.connect(baseUrl, code);
  clients.push(client);
  return client;
}

interface GameEventLike {
  type: string;
  playerId?: string;
  count?: number;
  penalty?: boolean;
}

function nextEvents(
  socket: TestClient,
  pred: (events: GameEventLike[]) => boolean,
): Promise<GameEventLike[]> {
  return new Promise((resolve) => {
    const handler = (events: GameEventLike[]) => {
      if (pred(events)) {
        socket.off('game:events', handler);
        resolve(events);
      }
    };
    socket.on('game:events', handler);
  });
}

beforeAll(async () => {
  server = createAppServer();
  const port = await server.listen(0);
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  for (const c of clients) c.disconnect();
  await server.close();
});

describe('timer de turnos (servidor Node)', () => {
  it('al vencer el turno: evento turnTimeout, robo de castigo y turno nuevo', async () => {
    const created = await createRoom(baseUrl);
    expect(created.ok).toBe(true);
    const host = await connect(created.code);
    const hostAck = await emitAck<{ ok: boolean; playerId: string }>(host, 'room:join', {
      name: 'Ana',
      avatar: '🦊',
    });
    expect(hostAck.ok).toBe(true);
    const guest = await connect(created.code);
    const guestAck = await emitAck<{ ok: boolean; playerId: string }>(guest, 'room:join', {
      name: 'Beto',
      avatar: '🐼',
    });
    expect(guestAck.ok).toBe(true);
    const startAck = await emitAck(host, 'game:start');
    expect(startAck.ok).toBe(true);

    const room = server.rooms.get(created.code)!;
    const game = room.state.game!;
    // Quién abre depende de la carta inicial (skip/reversas); lo único
    // estable es que es uno de los dos jugadores.
    const turnId = game.players[game.turnIndex].id;
    expect([hostAck.playerId, guestAck.playerId]).toContain(turnId);
    const handBefore = game.players.find((p) => p.id === turnId)!.hand.length;
    expect(room.state.turnDeadlineAt).not.toBeNull();

    // Vista con el deadline expuesto al cliente (raíz y vista de juego).
    const view0 = await nextView(host, (v) => v.status === 'playing');
    expect(view0.turnDeadlineAt).toBe(room.state.turnDeadlineAt);
    expect(view0.game?.turnDeadlineAt).toBe(room.state.turnDeadlineAt);

    // Se fuerza el vencimiento: el barrido (1 s) lo aplica y lo difunde.
    const eventsPromise = nextEvents(
      host,
      (events) => events.some((e) => e.type === 'turnTimeout'),
    );
    room.state.turnDeadlineAt = Date.now() - 1;

    const events = await eventsPromise;
    const timeout = events.find((e) => e.type === 'turnTimeout');
    expect(timeout?.playerId).toBe(turnId);
    const drew = events.find((e) => e.type === 'drewCards');
    expect(drew?.count).toBe(1);
    expect(drew?.penalty).toBe(true);

    // El estado del servidor reflejó el castigo y avanzó el turno.
    const after = server.rooms.get(created.code)!.state;
    expect(after.game!.players.find((p) => p.id === turnId)!.hand).toHaveLength(
      handBefore + 1,
    );
    expect(after.game!.players[after.game!.turnIndex].id).not.toBe(turnId);
    expect(after.turnDeadlineAt).not.toBeNull();
    expect(after.turnDeadlineAt!).toBeGreaterThan(Date.now());

    // La vista rebotada trae el deadline nuevo.
    const view1 = await nextView(host, (v) =>
      v.game !== null &&
      v.turnDeadlineAt !== null &&
      v.turnDeadlineAt === after.turnDeadlineAt,
    );
    expect(view1.game!.turnPlayerId).toBe(after.game!.players[after.game!.turnIndex].id);
  });

  it('una sala sin partida en curso no tiene deadline', async () => {
    const created = await createRoom(baseUrl);
    const host = await connect(created.code);
    await emitAck(host, 'room:join', { name: 'Char' });
    const view = await nextView(host, (v) => v.status === 'lobby');
    expect(view.turnDeadlineAt).toBeNull();
    expect(server.rooms.get(created.code)!.state.turnDeadlineAt).toBeNull();
  });
});
