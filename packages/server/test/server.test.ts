import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as ioClient, type Socket } from 'socket.io-client';
import { createAppServer, type AppServer, type RoomView } from '../src/index.js';

let server: AppServer;
let baseUrl: string;
const sockets: Socket[] = [];

function connect(): Socket {
  const s = ioClient(baseUrl, { transports: ['websocket'], forceNew: true });
  sockets.push(s);
  return s;
}

function emitAck<T = { ok: boolean; error?: string }>(socket: Socket, event: string, payload?: unknown): Promise<T> {
  return new Promise((resolve) => socket.emit(event, payload ?? {}, resolve));
}

function nextView(socket: Socket, pred: (v: RoomView) => boolean = () => true): Promise<RoomView> {
  return new Promise((resolve) => {
    const handler = (v: RoomView) => {
      if (pred(v)) {
        socket.off('room:view', handler);
        resolve(v);
      }
    };
    socket.on('room:view', handler);
  });
}

async function waitConnected(socket: Socket): Promise<void> {
  if (socket.connected) return;
  await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
}

beforeAll(async () => {
  server = createAppServer();
  const port = await server.listen(0);
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  for (const s of sockets) s.disconnect();
  await server.close();
});

describe('servidor de salas', () => {
  it('GET /health responde ok', async () => {
    const res = await fetch(`${baseUrl}/health`);
    const body = (await res.json()) as { ok: boolean };
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
  });

  it('crear sala, entrar 4 jugadores, iniciar y no filtrar cartas ajenas', async () => {
    const host = connect();
    await waitConnected(host);
    const created = await emitAck<{ ok: boolean; code: string; playerId: string; token: string }>(
      host, 'room:create', { name: 'Char', avatar: '🦊' },
    );
    expect(created.ok).toBe(true);
    expect(created.code).toMatch(/^[A-HJ-KM-NP-Z2-9]{6}$/);

    const guests: Socket[] = [];
    const guestAcks: { playerId: string; token: string }[] = [];
    for (const name of ['Ana', 'Beto', 'Cora']) {
      const g = connect();
      await waitConnected(g);
      const joined = await emitAck<{ ok: boolean; playerId: string; token: string }>(
        g, 'room:join', { code: created.code, name, avatar: '🐼' },
      );
      expect(joined.ok).toBe(true);
      guests.push(g);
      guestAcks.push(joined);
    }

    const lobbyView = await nextView(host, (v) => v.players.length === 4);
    expect(lobbyView.status).toBe('lobby');
    expect(lobbyView.players.filter((p) => p.isHost)).toHaveLength(1);

    // Un invitado no puede iniciar
    expect((await emitAck(guests[0], 'game:start')).ok).toBe(false);

    const viewsPromise = [host, ...guests].map((s) => nextView(s, (v) => v.status === 'playing'));
    expect((await emitAck(host, 'game:start')).ok).toBe(true);
    const views = await Promise.all(viewsPromise);
    for (const v of views) {
      expect(v.game?.yourHand).toHaveLength(7);
      expect(v.players.every((p) => p.cardCount === 7)).toBe(true);
    }
    // Privacidad: ninguna vista contiene ids de cartas de otro jugador
    const handIds = views.map((v) => new Set(v.game!.yourHand.map((c) => c.id)));
    views.forEach((v, i) => {
      const serialized = JSON.stringify(v);
      handIds.forEach((ids, j) => {
        if (i === j) return;
        for (const id of ids) expect(serialized).not.toContain(`"id":"${id}"`);
      });
    });

    // Acción inválida: jugar fuera de turno / carta inventada
    const turnView = views.find((v) => v.game?.turnPlayerId === v.youId)!;
    const notTurnIdx = views.findIndex((v) => v.game?.turnPlayerId !== v.youId);
    const allSockets = [host, ...guests];
    const bad = await emitAck(allSockets[notTurnIdx], 'game:action', {
      type: 'drawCard', playerId: 'quien-sea',
    });
    expect(bad.ok).toBe(false);
    expect(turnView.game?.canDraw).toBe(true);

    // Chat
    const chatPromise = new Promise<{ text: string; name: string }>((resolve) =>
      guests[1].once('chat:message', resolve),
    );
    expect((await emitAck(host, 'chat:send', { text: '¡A jugar! 🎉' })).ok).toBe(true);
    const msg = await chatPromise;
    expect(msg.text).toContain('A jugar');
    expect(msg.name).toBe('Char');

    // Guardar para siguientes pruebas
    (globalThis as Record<string, unknown>).__room = { host, guests, guestAcks, created, views };
  });

  it('desconexión y reconexión con token recupera la misma mano', async () => {
    const { host, guests, guestAcks, created, views } = (globalThis as Record<string, never>).__room as {
      host: Socket; guests: Socket[]; guestAcks: { playerId: string; token: string }[];
      created: { code: string }; views: RoomView[];
    };
    const anaHandBefore = views[1].game!.yourHand.map((c) => c.id).sort();
    guests[0].disconnect();
    const hostView = await nextView(host, (v) => v.players.some((p) => p.name === 'Ana' && !p.connected));
    expect(hostView.players.find((p) => p.name === 'Ana')?.cardCount).toBe(7);

    const anaBack = connect();
    await waitConnected(anaBack);
    const viewPromise = nextView(anaBack, (v) => v.status === 'playing');
    const rejoined = await emitAck<{ ok: boolean; reconnected?: boolean }>(anaBack, 'room:join', {
      code: created.code, name: 'Ana', avatar: '🐼', token: guestAcks[0].token,
    });
    expect(rejoined.ok).toBe(true);
    expect(rejoined.reconnected).toBe(true);
    const view = await viewPromise;
    expect(view.game!.yourHand.map((c) => c.id).sort()).toEqual(anaHandBefore);
    // Dejarla desconectada otra vez para la prueba de expulsión
    anaBack.disconnect();
    await nextView(host, (v) => v.players.some((p) => p.name === 'Ana' && !p.connected));
  });

  it('expulsar a un desconectado y seguir jugando hasta terminar la ronda + revancha', async () => {
    const { host, guests } = (globalThis as Record<string, never>).__room as {
      host: Socket; guests: Socket[];
    };
    const hostViewP = nextView(host, (v) => v.players.length === 3);
    const room = [...server.rooms.values()][0];
    const ana = [...room.players.values()].find((p) => p.name === 'Ana')!;
    const res = await emitAck(host, 'host:kick', { targetId: ana.id });
    expect(res.ok).toBe(true);
    const view3 = await hostViewP;
    expect(view3.players).toHaveLength(3);

    // Jugar automáticamente con las vistas de cada cliente hasta roundEnd
    const clients = [host, guests[1], guests[2]];
    const latest = new Map<string, RoomView>();
    for (const c of clients) c.on('room:view', (v: RoomView) => latest.set(v.youId, v));
    // Las vistas llegan por broadcast en cada acción; la primera iteración
    // puede no tener vista y roba, lo que dispara el broadcast inicial.
    let steps = 0;
    while (steps++ < 800) {
      const roomNow = [...server.rooms.values()][0];
      if (roomNow.status === 'roundEnd') break;
      const game = roomNow.game!;
      const turnId = game.players[game.turnIndex].id;
      const turnPlayer = roomNow.players.get(turnId)!;
      const socket = clients.find((c) => {
        const v = latest.get(turnId);
        return v && c.id === turnPlayer.socketId;
      }) ?? clients.find((c) => c.id === turnPlayer.socketId);
      if (!socket) throw new Error('Sin socket para el turno');
      const view = latest.get(turnId);
      const legalIds = view?.game?.legalCardIds ?? [];
      const hand = view?.game?.yourHand ?? [];
      const playable = hand.find((card) => legalIds.includes(card.id));
      let ack: { ok: boolean; error?: string };
      if (playable) {
        const isWild = playable.kind === 'wild' || playable.kind === 'wild4' || playable.kind === 'swap';
        const target = view!.players.find((p) => p.id !== turnId);
        ack = await emitAck(socket, 'game:action', {
          type: 'playCard', cardId: playable.id,
          ...(isWild ? { chosenColor: 'red' } : {}),
          ...(playable.kind === 'swap' ? { targetId: target?.id } : {}),
        });
      } else if (view?.game?.canPass) {
        ack = await emitAck(socket, 'game:action', { type: 'passAfterDraw' });
      } else {
        ack = await emitAck(socket, 'game:action', { type: 'drawCard' });
      }
      if (!ack.ok) {
        // Si la vista estaba vieja, robar como respaldo o esperar broadcast
        const retry = await emitAck(socket, 'game:action', { type: 'drawCard' });
        if (!retry.ok) await new Promise((r) => setTimeout(r, 30));
      }
      await new Promise((r) => setTimeout(r, 5));
    }
    const roomFinal = [...server.rooms.values()][0];
    expect(roomFinal.status).toBe('roundEnd');
    expect(roomFinal.game?.roundWinnerId).toBeTruthy();

    // Revancha
    const rematchView = nextView(host, (v) => v.status === 'playing' && v.game?.roundNumber === 2);
    expect((await emitAck(host, 'game:rematch')).ok).toBe(true);
    const rv = await rematchView;
    expect(rv.game?.yourHand).toHaveLength(7);
    expect(rv.players.some((p) => p.score > 0)).toBe(true);
  });
});
