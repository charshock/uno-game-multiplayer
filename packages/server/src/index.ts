import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { randomInt, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server as SocketServer, type Socket } from 'socket.io';
import {
  applyAction,
  createGame,
  legalActions,
  removePlayer,
  setConnected,
  topCard,
  DEFAULT_CONFIG,
  type Action,
  type GameConfig,
  type GameState,
} from '@una/engine';

export const GAME_NAME = process.env.GAME_NAME ?? '¡Una!';

interface RoomPlayer {
  id: string;
  name: string;
  avatar: string;
  token: string;
  socketId: string | null;
  connected: boolean;
  disconnectedAt: number | null;
}

interface ChatMessage {
  id: string;
  playerId: string;
  name: string;
  avatar: string;
  text: string;
  at: number;
}

interface Room {
  code: string;
  hostId: string;
  players: Map<string, RoomPlayer>;
  order: string[];
  config: GameConfig;
  status: 'lobby' | 'playing' | 'roundEnd';
  game: GameState | null;
  chat: ChatMessage[];
  lastActivity: number;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I
const MAX_PLAYERS = 10;
const ROOM_TTL_MS = 2 * 60 * 60 * 1000;

export interface AppServer {
  http: HttpServer;
  io: SocketServer;
  rooms: Map<string, Room>;
  listen: (port: number) => Promise<number>;
  close: () => Promise<void>;
}

function makeCode(rooms: Map<string, Room>): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error('No se pudo generar código de sala');
}

function cleanName(raw: unknown): string {
  const name = String(raw ?? '').trim().slice(0, 20);
  return name || 'Jugador';
}

function cleanAvatar(raw: unknown): string {
  const avatar = String(raw ?? '🦊').trim().slice(0, 8);
  return avatar || '🦊';
}

function uniqueName(room: Room, base: string, exceptId?: string): string {
  const taken = new Set(
    [...room.players.values()].filter((p) => p.id !== exceptId).map((p) => p.name.toLowerCase()),
  );
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; i < 100; i++) {
    const candidate = `${base} ${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return base;
}

/** Vista personal: jamás incluye cartas ajenas (TDD §4). */
export function buildView(room: Room, playerId: string) {
  const game = room.game;
  const me = room.players.get(playerId);
  let gameView = null;
  if (game && me) {
    const myLegal = legalActions(game, playerId);
    const legalCardIds = [
      ...new Set(
        myLegal.filter((a) => a.type === 'playCard').map((a) => (a as { cardId: string }).cardId),
      ),
    ];
    const myEnginePlayer = game.players.find((p) => p.id === playerId);
    gameView = {
      yourHand: myEnginePlayer?.hand ?? [],
      topCard: topCard(game),
      currentColor: game.currentColor,
      turnPlayerId: game.players[game.turnIndex]?.id ?? null,
      direction: game.direction,
      pendingDraw: game.pendingDraw,
      pendingKind: game.pendingKind,
      phase: game.phase,
      drawnCardId: game.players[game.turnIndex]?.id === playerId ? game.drawnCardId : null,
      legalCardIds,
      canDraw: myLegal.some((a) => a.type === 'drawCard'),
      canPass: myLegal.some((a) => a.type === 'passAfterDraw'),
      unoWindow: game.unoWindow,
      roundWinnerId: game.roundWinnerId,
      lastRoundPoints: game.lastRoundPoints,
      roundNumber: game.roundNumber,
      drawPileCount: game.drawPile.length,
    };
  }
  return {
    gameName: GAME_NAME,
    code: room.code,
    status: room.status,
    hostId: room.hostId,
    youId: playerId,
    config: room.config,
    players: room.order
      .map((id) => room.players.get(id))
      .filter((p): p is RoomPlayer => Boolean(p))
      .map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        connected: p.connected,
        isHost: p.id === room.hostId,
        cardCount: game?.players.find((gp) => gp.id === p.id)?.hand.length ?? 0,
        score: game?.scores[p.id] ?? 0,
      })),
    game: gameView,
    chat: room.chat.slice(-60),
  };
}

export type RoomView = ReturnType<typeof buildView>;

export function createAppServer(): AppServer {
  const rooms = new Map<string, Room>();
  const app = express();
  app.disable('x-powered-by');

  app.get('/health', (_req, res) => {
    res.json({ ok: true, game: GAME_NAME, rooms: rooms.size });
  });

  // Cliente compilado (producción): mismo servidor, un solo puerto (ODD §2)
  const here = dirname(fileURLToPath(import.meta.url));
  const clientDist = join(here, '..', '..', 'client', 'dist');
  if (existsSync(clientDist)) {
    app.use(express.static(clientDist, { maxAge: '1h', index: false }));
    app.get(/^\/(sala\/[A-Za-z0-9]+)?$/, (_req, res) => {
      res.sendFile(join(clientDist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({ ok: true, game: GAME_NAME, note: 'Cliente no compilado; usa npm run dev' });
    });
  }

  const http = createHttpServer(app);
  const io = new SocketServer(http, { cors: { origin: true } });

  function broadcast(room: Room): void {
    room.lastActivity = Date.now();
    for (const p of room.players.values()) {
      if (p.socketId) io.to(p.socketId).emit('room:view', buildView(room, p.id));
    }
  }

  function emitEvents(room: Room, events: unknown[]): void {
    for (const p of room.players.values()) {
      if (p.socketId) io.to(p.socketId).emit('game:events', events);
    }
  }

  function syncStatus(room: Room): void {
    if (!room.game) room.status = 'lobby';
    else room.status = room.game.phase === 'roundEnd' ? 'roundEnd' : 'playing';
  }

  // Expiración de salas inactivas / vacías
  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) {
      const anyoneConnected = [...room.players.values()].some((p) => p.connected);
      if ((!anyoneConnected && now - room.lastActivity > 30 * 60 * 1000) ||
          now - room.lastActivity > ROOM_TTL_MS) {
        rooms.delete(code);
        console.log(`[sala ${code}] expirada`);
      }
    }
  }, 5 * 60 * 1000);
  sweeper.unref();

  io.on('connection', (socket: Socket) => {
    let roomCode: string | null = null;
    let playerId: string | null = null;
    const rate = { chat: [] as number[], action: [] as number[] };
    const rateOk = (bucket: number[], limit: number, windowMs: number): boolean => {
      const now = Date.now();
      while (bucket.length && now - bucket[0] > windowMs) bucket.shift();
      if (bucket.length >= limit) return false;
      bucket.push(now);
      return true;
    };
    const fail = (ack: unknown, message: string) => {
      if (typeof ack === 'function') (ack as (r: unknown) => void)({ ok: false, error: message });
      else socket.emit('error', { error: message });
    };
    const getRoom = (): Room | null => (roomCode ? rooms.get(roomCode) ?? null : null);

    function attach(room: Room, player: RoomPlayer): void {
      // Si había otro socket con esta identidad, se reemplaza
      if (player.socketId && player.socketId !== socket.id) {
        io.sockets.sockets.get(player.socketId)?.disconnect(true);
      }
      player.socketId = socket.id;
      player.connected = true;
      player.disconnectedAt = null;
      roomCode = room.code;
      playerId = player.id;
      if (room.game) room.game = setConnected(room.game, player.id, true);
    }

    socket.on('room:create', (payload: { name?: string; avatar?: string }, ack) => {
      const code = makeCode(rooms);
      const player: RoomPlayer = {
        id: randomUUID(),
        name: cleanName(payload?.name),
        avatar: cleanAvatar(payload?.avatar),
        token: randomUUID(),
        socketId: null,
        connected: false,
        disconnectedAt: null,
      };
      const room: Room = {
        code,
        hostId: player.id,
        players: new Map([[player.id, player]]),
        order: [player.id],
        config: structuredClone(DEFAULT_CONFIG),
        status: 'lobby',
        game: null,
        chat: [],
        lastActivity: Date.now(),
      };
      rooms.set(code, room);
      attach(room, player);
      console.log(`[sala ${code}] creada por ${player.name}`);
      if (typeof ack === 'function') {
        ack({ ok: true, code, playerId: player.id, token: player.token });
      }
      broadcast(room);
    });

    socket.on(
      'room:join',
      (payload: { code?: string; name?: string; avatar?: string; token?: string }, ack) => {
        const code = String(payload?.code ?? '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) return fail(ack, 'Esa sala no existe. Revisa el código.');
        // Reconexión con token
        if (payload?.token) {
          const existing = [...room.players.values()].find((p) => p.token === payload.token);
          if (existing) {
            attach(room, existing);
            console.log(`[sala ${code}] ${existing.name} se reconectó`);
            if (typeof ack === 'function') {
              ack({ ok: true, code, playerId: existing.id, token: existing.token, reconnected: true });
            }
            broadcast(room);
            return;
          }
        }
        if (room.status !== 'lobby') {
          return fail(ack, 'La partida ya empezó. Pide que te esperen a la revancha o crea otra sala.');
        }
        if (room.players.size >= MAX_PLAYERS) return fail(ack, 'La sala está llena (10 jugadores).');
        const player: RoomPlayer = {
          id: randomUUID(),
          name: uniqueName(room, cleanName(payload?.name)),
          avatar: cleanAvatar(payload?.avatar),
          token: randomUUID(),
          socketId: null,
          connected: false,
          disconnectedAt: null,
        };
        room.players.set(player.id, player);
        room.order.push(player.id);
        attach(room, player);
        console.log(`[sala ${code}] entró ${player.name} (${room.players.size}/10)`);
        if (typeof ack === 'function') {
          ack({ ok: true, code, playerId: player.id, token: player.token });
        }
        broadcast(room);
      },
    );

    socket.on('room:configure', (payload: { packs?: Partial<GameConfig['packs']> }, ack) => {
      const room = getRoom();
      if (!room || !playerId) return fail(ack, 'No estás en una sala');
      if (room.hostId !== playerId) return fail(ack, 'Solo el anfitrión configura la sala');
      if (room.status !== 'lobby') return fail(ack, 'Solo se configura en el lobby');
      if (payload?.packs) Object.assign(room.config.packs, payload.packs);
      broadcast(room);
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('game:start', (_payload, ack) => {
      const room = getRoom();
      if (!room || !playerId) return fail(ack, 'No estás en una sala');
      if (room.hostId !== playerId) return fail(ack, 'Solo el anfitrión inicia la partida');
      if (room.status !== 'lobby') return fail(ack, 'La partida ya empezó');
      if (room.order.length < 2) return fail(ack, 'Se necesitan al menos 2 jugadores');
      room.game = createGame(room.order, randomInt(1, 2 ** 31), room.config);
      syncStatus(room);
      console.log(`[sala ${room.code}] partida iniciada con ${room.order.length} jugadores`);
      broadcast(room);
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('game:rematch', (_payload, ack) => {
      const room = getRoom();
      if (!room || !playerId || !room.game) return fail(ack, 'No hay partida');
      if (room.hostId !== playerId) return fail(ack, 'Solo el anfitrión pide la revancha');
      if (room.status !== 'roundEnd') return fail(ack, 'La ronda aún no termina');
      const ids = room.order.filter((id) => room.players.has(id));
      if (ids.length < 2) return fail(ack, 'Se necesitan al menos 2 jugadores');
      room.game = createGame(
        ids,
        randomInt(1, 2 ** 31),
        room.config,
        room.game.scores,
        room.game.roundNumber + 1,
      );
      syncStatus(room);
      console.log(`[sala ${room.code}] revancha, ronda ${room.game.roundNumber}`);
      broadcast(room);
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('room:backToLobby', (_payload, ack) => {
      const room = getRoom();
      if (!room || !playerId) return fail(ack, 'No estás en una sala');
      if (room.hostId !== playerId) return fail(ack, 'Solo el anfitrión vuelve al lobby');
      room.game = null;
      syncStatus(room);
      broadcast(room);
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('game:action', (action: Action, ack) => {
      const room = getRoom();
      if (!room || !playerId || !room.game) return fail(ack, 'No hay partida en curso');
      if (!rateOk(rate.action, 30, 5000)) return fail(ack, 'Vas muy rápido, espera un momento');
      if (!action || typeof action.type !== 'string') return fail(ack, 'Acción inválida');
      // El servidor impone la identidad: nadie juega por otro
      const safeAction = { ...action, playerId } as Action;
      const result = applyAction(room.game, safeAction);
      if ('error' in result) return fail(ack, result.error);
      room.game = result.state;
      syncStatus(room);
      emitEvents(room, result.events);
      broadcast(room);
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('host:kick', (payload: { targetId?: string }, ack) => {
      const room = getRoom();
      if (!room || !playerId) return fail(ack, 'No estás en una sala');
      if (room.hostId !== playerId) return fail(ack, 'Solo el anfitrión puede expulsar');
      const target = payload?.targetId ? room.players.get(payload.targetId) : undefined;
      if (!target) return fail(ack, 'Jugador no encontrado');
      if (target.id === room.hostId) return fail(ack, 'No te puedes expulsar a ti mismo');
      if (room.status !== 'lobby' && target.connected) {
        return fail(ack, 'En partida solo se expulsa a quien está desconectado');
      }
      if (target.socketId) {
        io.to(target.socketId).emit('room:kicked', { error: 'El anfitrión te sacó de la sala' });
        io.sockets.sockets.get(target.socketId)?.disconnect(true);
      }
      room.players.delete(target.id);
      room.order = room.order.filter((id) => id !== target.id);
      if (room.game) {
        const result = removePlayer(room.game, target.id);
        if (!('error' in result)) {
          room.game = result.state;
          emitEvents(room, result.events);
        }
      }
      syncStatus(room);
      console.log(`[sala ${room.code}] expulsado ${target.name}`);
      broadcast(room);
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('chat:send', (payload: { text?: string }, ack) => {
      const room = getRoom();
      if (!room || !playerId) return fail(ack, 'No estás en una sala');
      if (!rateOk(rate.chat, 8, 5000)) return fail(ack, 'Vas muy rápido con el chat');
      const text = String(payload?.text ?? '').trim().slice(0, 200);
      if (!text) return fail(ack, 'Mensaje vacío');
      const me = room.players.get(playerId)!;
      const message: ChatMessage = {
        id: randomUUID(),
        playerId,
        name: me.name,
        avatar: me.avatar,
        text,
        at: Date.now(),
      };
      room.chat.push(message);
      if (room.chat.length > 200) room.chat.splice(0, room.chat.length - 200);
      for (const p of room.players.values()) {
        if (p.socketId) io.to(p.socketId).emit('chat:message', message);
      }
      room.lastActivity = Date.now();
      if (typeof ack === 'function') ack({ ok: true });
    });

    socket.on('room:leave', () => {
      const room = getRoom();
      if (!room || !playerId) return;
      const me = room.players.get(playerId);
      if (!me) return;
      if (room.status === 'lobby') {
        room.players.delete(playerId);
        room.order = room.order.filter((id) => id !== playerId);
        if (room.hostId === playerId && room.order.length > 0) room.hostId = room.order[0];
        if (room.order.length === 0) rooms.delete(room.code);
        else broadcast(room);
      } else {
        // En partida, salir = desconectarse (puede volver con su link)
        me.connected = false;
        me.socketId = null;
        me.disconnectedAt = Date.now();
        if (room.game) room.game = setConnected(room.game, playerId, false);
        broadcast(room);
      }
      roomCode = null;
      playerId = null;
    });

    socket.on('disconnect', () => {
      const room = getRoom();
      if (!room || !playerId) return;
      const me = room.players.get(playerId);
      if (!me || me.socketId !== socket.id) return;
      me.connected = false;
      me.socketId = null;
      me.disconnectedAt = Date.now();
      if (room.game) room.game = setConnected(room.game, playerId, false);
      console.log(`[sala ${room.code}] ${me.name} se desconectó`);
      broadcast(room);
    });
  });

  return {
    http,
    io,
    rooms,
    listen: (port: number) =>
      new Promise<number>((resolve) => {
        http.listen(port, () => {
          const address = http.address();
          resolve(typeof address === 'object' && address ? address.port : port);
        });
      }),
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(sweeper);
        io.close(() => http.close(() => resolve()));
      }),
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number(process.env.PORT ?? 3000);
  const server = createAppServer();
  server.listen(port).then((actual) => {
    console.log(`${GAME_NAME} escuchando en http://localhost:${actual} (health: /health)`);
  });
}
