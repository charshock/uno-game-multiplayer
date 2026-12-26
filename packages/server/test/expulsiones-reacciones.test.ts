import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppServer, type AppServer } from '../src/index.js';
import {
  TestClient,
  createRoom,
  emitAck,
  nextView,
  type RoomView,
} from './helpers.js';

// Detalles reportados por Char probando con su familia:
// 1) Un desconectado en su turno trababa la partida: el anfitrión debe
//    poder sacarlo (también a un conectado) y sus cartas regresan al
//    mazo para que el juego avance.
// 2) Reacciones 😀 a un toque, sin llenar el chat.

let server: AppServer;
let baseUrl: string;
const clients: TestClient[] = [];

async function connect(code: string): Promise<TestClient> {
  const client = await TestClient.connect(baseUrl, code);
  clients.push(client);
  return client;
}

interface Joined {
  client: TestClient;
  playerId: string;
  token: string;
}

async function join(code: string, name: string, avatar: string, token?: string): Promise<Joined> {
  const client = await connect(code);
  const ack = await emitAck<{ ok: boolean; playerId: string; token: string; error?: string }>(
    client,
    'room:join',
    { name, avatar, ...(token ? { token } : {}) },
  );
  expect(ack.ok, ack.error).toBe(true);
  return { client, playerId: ack.playerId, token: ack.token };
}

async function makeTable(names: string[]): Promise<{ code: string; players: Joined[] }> {
  const created = await createRoom(baseUrl);
  expect(created.ok).toBe(true);
  const players: Joined[] = [];
  for (const [i, name] of names.entries()) {
    players.push(await join(created.code, name, ['🦊', '🐼', '🦁', '🐸'][i % 4]));
  }
  await nextView(players[0].client, (v) => v.players.length === names.length);
  return { code: created.code, players };
}

function totalCards(view: RoomView): number {
  // Incluye el descarte: sin él, las cartas jugadas antes de expulsar
  // cuentan como perdidas (falso fallo latente diagnosticado por Scout).
  return (
    view.game!.drawPileCount + (view.game!.discardPileCount ?? 0) +
    view.players.reduce((sum, p) => sum + p.cardCount, 0)
  );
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

describe('sacar al desconectado que traba la partida', () => {
  it('desconectado en su turno: el anfitrión lo saca, cartas al mazo y avanza', async () => {
    const { players } = await makeTable(['Char', 'Ana', 'Luis', 'Marta']);
    const [host, ...guests] = players;
    const started = nextView(host.client, (v) => v.status === 'playing' && !!v.game);
    expect((await emitAck(host.client, 'game:start')).ok).toBe(true);
    const startView = await started;

    // El jugador en turno (que no sea el anfitrión) se desconecta; si el
    // turno inicial es del anfitrión, roba/pasa hasta que le toque a otro.
    let view = startView;
    let guard = 0;
    while (view.game!.turnPlayerId === host.playerId && guard++ < 10) {
      const legal = view.game!.legalCardIds;
      const action = legal.length > 0
        ? { type: 'playCard', cardId: legal[0] }
        : { type: 'drawCard' };
      const before = view.game!.turnPlayerId;
      const next = nextView(host.client, (v) => v.game!.turnPlayerId !== before);
      const ack = await emitAck(host.client, 'game:action', action);
      if (!ack.ok) {
        // La carta elegida quizá pide color/objetivo: robar en su lugar.
        expect((await emitAck(host.client, 'game:action', { type: 'drawCard' })).ok).toBe(true);
      }
      view = await next;
      if (view.game!.phase === 'awaitingDrawPlay' && view.game!.turnPlayerId === host.playerId) {
        const passed = nextView(host.client, (v) => v.game!.turnPlayerId !== host.playerId);
        expect((await emitAck(host.client, 'game:action', { type: 'passAfterDraw' })).ok).toBe(true);
        view = await passed;
      }
    }
    const stuckId = view.game!.turnPlayerId!;
    expect(stuckId).not.toBe(host.playerId);
    const stuck = guests.find((g) => g.playerId === stuckId)!;
    const stuckCards = view.players.find((p) => p.id === stuckId)!.cardCount;
    expect(stuckCards).toBeGreaterThan(0);
    // Línea base justo antes de expulsar: medirla al inicio fallaba ~8%
    // (con reverse inicial el turno arranca en el anfitrión y el bucle de
    // arriba le hace jugar/robar, moviendo el total antes de la expulsión).
    const cardsBefore = totalCards(view);

    const hostSeesOffline = nextView(
      host.client,
      (v) => v.players.some((p) => p.id === stuckId && !p.connected)
        && v.game!.turnPlayerId === stuckId,
    );
    stuck.client.disconnect();
    await hostSeesOffline;

    // El anfitrión lo saca: aviso en chat, cartas al mazo, turno avanza.
    const eventsPromise = new Promise<{ type: string; playerId?: string; cardsReturned?: number }[]>(
      (resolve) => host.client.once('game:events', resolve),
    );
    const afterKick = nextView(
      host.client,
      (v) => v.status === 'playing' && !v.players.some((p) => p.id === stuckId),
    );
    expect((await emitAck(host.client, 'host:kick', { targetId: stuckId })).ok).toBe(true);
    const events = await eventsPromise;
    expect(events).toContainEqual({
      type: 'playerRemoved', playerId: stuckId, cardsReturned: stuckCards,
    });
    const after = await afterKick;
    expect(after.players).toHaveLength(3);
    expect(after.game!.turnPlayerId).not.toBe(stuckId);
    expect(totalCards(after)).toBe(cardsBefore);
    expect(after.chat.some((m) => m.text.includes('volvieron al mazo'))).toBe(true);

    // El sacado no puede volver con su token a esta partida.
    const back = await connect(after.code);
    const ack = await emitAck(back, 'room:join', {
      name: 'Ana', avatar: '🐼', token: stuck.token,
    });
    expect(ack.ok).toBe(false);
    expect(ack.error).toContain('sacó');
    back.disconnect();
    // Timeout amplio: es un test con 4 clientes WS reales y un bucle de
    // acciones; con el default de 5s salía intermitente bajo carga.
  }, 20000);

  it('también se puede sacar a un conectado en partida; no anfitrión no puede', async () => {
    const { players } = await makeTable(['Char', 'Ana', 'Luis']);
    const [host, ana, luis] = players;
    const started = nextView(host.client, (v) => v.status === 'playing');
    expect((await emitAck(host.client, 'game:start')).ok).toBe(true);
    await started;

    // Ana (no anfitriona) no puede sacar a Luis.
    const denied = await emitAck(ana.client, 'host:kick', { targetId: luis.playerId });
    expect(denied.ok).toBe(false);

    // El anfitrión sí, aunque Luis esté conectado; Luis recibe el aviso.
    const kicked = new Promise<void>((resolve) => {
      luis.client.once('room:kicked', () => resolve());
    });
    const afterKick = nextView(
      host.client,
      (v) => v.status === 'playing' && v.players.length === 2,
    );
    expect((await emitAck(host.client, 'host:kick', { targetId: luis.playerId })).ok).toBe(true);
    await kicked;
    const after = await afterKick;
    expect(after.players.map((p) => p.id)).not.toContain(luis.playerId);
  });

  it('quedando 2, sacar a uno termina la ronda con ganador', async () => {
    const { players } = await makeTable(['Char', 'Ana']);
    const [host, ana] = players;
    const started = nextView(host.client, (v) => v.status === 'playing');
    expect((await emitAck(host.client, 'game:start')).ok).toBe(true);
    await started;

    const ended = nextView(host.client, (v) => v.status === 'roundEnd');
    expect((await emitAck(host.client, 'host:kick', { targetId: ana.playerId })).ok).toBe(true);
    const view = await ended;
    expect(view.game!.roundWinnerId).toBe(host.playerId);
    expect(view.players).toHaveLength(1);
  });

  it('en el lobby de la siguiente ronda el sacado puede volver como jugador nuevo', async () => {
    const { code, players } = await makeTable(['Char', 'Ana', 'Luis']);
    const [host, ana, luis] = players;
    const started = nextView(host.client, (v) => v.status === 'playing');
    expect((await emitAck(host.client, 'game:start')).ok).toBe(true);
    await started;
    expect((await emitAck(host.client, 'host:kick', { targetId: luis.playerId })).ok).toBe(true);
    await nextView(host.client, (v) => v.players.length === 2);

    // Volver al lobby levanta el bloqueo: Luis entra como jugador nuevo.
    const lobby = nextView(host.client, (v) => v.status === 'lobby');
    expect((await emitAck(host.client, 'room:backToLobby')).ok).toBe(true);
    await lobby;
    const luisBack = await join(code, 'Luis', '🦁', luis.token);
    expect(luisBack.playerId).not.toBe(luis.playerId);
    const view = await nextView(host.client, (v) => v.players.length === 3);
    expect(view.players.some((p) => p.id === luisBack.playerId)).toBe(true);
    expect(ana.playerId).toBeTruthy();
  });
});

describe('reacciones 😀 a un toque', () => {
  it('la reacción llega a todos, no va al chat y valida la lista', async () => {
    const { players } = await makeTable(['Char', 'Ana']);
    const [host, ana] = players;

    const received = new Promise<{ playerId: string; emoji: string; name: string }>(
      (resolve) => ana.client.once('room:reaction', resolve),
    );
    expect((await emitAck(host.client, 'reaction:send', { emoji: '🔥' })).ok).toBe(true);
    const reaction = await received;
    expect(reaction).toMatchObject({ playerId: host.playerId, emoji: '🔥', name: 'Char' });

    // No ensucia el historial del chat.
    const view = await nextView(ana.client, (v) => v.players.length === 2);
    expect(view.chat.some((m) => m.text === '🔥')).toBe(false);

    // Fuera de la lista, no pasa.
    const invalid = await emitAck(host.client, 'reaction:send', { emoji: '🍕' });
    expect(invalid.ok).toBe(false);
  });

  it('rate-limit suave contra spam de reacciones', async () => {
    const { players } = await makeTable(['Char', 'Ana']);
    const [host] = players;
    let lastOk = true;
    for (let i = 0; i < 8; i++) {
      const ack = await emitAck(host.client, 'reaction:send', { emoji: '😂' });
      lastOk = ack.ok;
    }
    expect(lastOk).toBe(false);
  });
});
