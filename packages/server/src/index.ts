import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { RoomCore, makeRoomCode, type RoomResult } from '@una/room';

export const GAME_NAME = process.env.GAME_NAME ?? '¡Una!';

// Transporte: WebSocket nativo JSON (mismo protocolo que Cloudflare).
// - POST /api/rooms crea la sala y responde { ok: true, code }.
// - WS /ws/:code; el primer mensaje útil es room:join y el servidor fija
//   la identidad (playerId) de ese socket desde entonces.
// - Cliente -> servidor: { id?: number, event: string, payload?: unknown }
// - Respuesta con id: { id, event: 'ack', payload: { ok, ... } }
// - Pushes: { event, payload } — room:view (personal), game:events,
//   chat:message, room:kicked, error.
// Toda la lógica de salas vive en @una/room (RoomCore); aquí solo sockets.

export interface AppServer {
  http: HttpServer;
  rooms: Map<string, RoomCore>;
  listen: (port: number) => Promise<number>;
  close: () => Promise<void>;
}

interface SocketIdentity {
  code: string;
  playerId: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createAppServer(): AppServer {
  const rooms = new Map<string, RoomCore>();
  // code -> playerId -> socket vigente de ese jugador
  const socketsByRoom = new Map<string, Map<string, WebSocket>>();
  const app = express();
  app.disable('x-powered-by');

  // CORS abierto como el socket.io anterior (el cliente va por proxy o
  // mismo origen, pero así un cliente servido aparte también funciona).
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({ ok: true, game: GAME_NAME, rooms: rooms.size });
  });

  app.post('/api/rooms', (_req, res) => {
    let code = makeRoomCode();
    for (let attempt = 0; rooms.has(code) && attempt < 100; attempt++) {
      code = makeRoomCode();
    }
    if (rooms.has(code)) {
      res.status(500).json({ ok: false, error: 'No se pudo generar código de sala' });
      return;
    }
    rooms.set(code, RoomCore.create(code));
    console.log(`[sala ${code}] creada`);
    res.json({ ok: true, code });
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
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  function send(socket: WebSocket, event: string, payload: unknown): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ event, payload }));
    }
  }

  function sendAck(socket: WebSocket, id: number, payload: Record<string, unknown>): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ id, event: 'ack', payload }));
    }
  }

  /** Vista personal a cada jugador conectado de la sala. */
  function broadcastViews(room: RoomCore): void {
    const sockets = socketsByRoom.get(room.state.code);
    if (!sockets) return;
    for (const player of room.state.players) {
      const socket = sockets.get(player.id);
      if (socket) send(socket, 'room:view', room.buildView(player.id, GAME_NAME));
    }
  }

  function pushToRoom(room: RoomCore, event: string, payload: unknown): void {
    const sockets = socketsByRoom.get(room.state.code);
    if (!sockets) return;
    for (const player of room.state.players) {
      const socket = sockets.get(player.id);
      if (socket) send(socket, event, payload);
    }
  }

  /**
   * Aplica el resultado de RoomCore al transporte: ack al actor (si el
   * mensaje traía id) y luego los pushes en el orden original
   * (expulsado, eventos, chat, vistas personales).
   */
  function deliver(
    room: RoomCore,
    socket: WebSocket,
    id: number | undefined,
    result: RoomResult,
  ): void {
    if (!result.ok) {
      if (id !== undefined) sendAck(socket, id, { ok: false, error: result.error });
      else send(socket, 'error', { error: result.error });
      if (result.broadcast) broadcastViews(room);
      return;
    }
    if (id !== undefined) sendAck(socket, id, result.ack ?? { ok: true });
    if (result.kickedPlayerId) {
      const sockets = socketsByRoom.get(room.state.code);
      const kickedSocket = sockets?.get(result.kickedPlayerId);
      if (kickedSocket) {
        send(kickedSocket, 'room:kicked', { error: 'El anfitrión te sacó de la sala' });
        sockets?.delete(result.kickedPlayerId);
        kickedSocket.close();
      }
    }
    if (result.events && result.events.length > 0) {
      pushToRoom(room, 'game:events', result.events);
    }
    if (result.chatMessage) pushToRoom(room, 'chat:message', result.chatMessage);
    if (result.reaction) pushToRoom(room, 'room:reaction', result.reaction);
    if (result.deleted) {
      rooms.delete(room.state.code);
      socketsByRoom.delete(room.state.code);
      console.log(`[sala ${room.state.code}] vacía, eliminada`);
    } else if (result.broadcast) {
      broadcastViews(room);
    }
  }

  // Expiración de salas inactivas / vacías
  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) {
      if (room.isExpired(now)) {
        rooms.delete(code);
        socketsByRoom.delete(code);
        console.log(`[sala ${code}] expirada`);
      }
    }
  }, 5 * 60 * 1000);
  sweeper.unref();

  // Timer de turnos: misma regla que la alarma del Durable Object (roba 1
  // carta y pasa el turno al vencimiento). El intervalo es corto porque el
  // turno dura TURN_DURATION_MS; el barrido de expiración sigue aparte.
  const turnSweeper = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      const timedOut = room.turnTimeout(now);
      if (timedOut) {
        pushToRoom(room, 'game:events', timedOut.events);
        broadcastViews(room);
      }
    }
  }, 1000);
  turnSweeper.unref();

  http.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    const match = /^\/ws\/([A-Za-z0-9]+)$/.exec(pathname);
    if (!match) {
      socket.destroy();
      return;
    }
    const code = match[1].toUpperCase();
    wss.handleUpgrade(req, socket, head, (ws) => {
      handleConnection(ws, code);
    });
  });

  function handleConnection(socket: WebSocket, code: string): void {
    const identity: SocketIdentity = { code, playerId: null };
    const roomAtConnect = rooms.get(code);
    if (!roomAtConnect || roomAtConnect.isExpired(Date.now())) {
      if (roomAtConnect) {
        rooms.delete(code);
        socketsByRoom.delete(code);
      }
      send(socket, 'error', { error: 'Esa sala no existe. Revisa el código.' });
      socket.close(4404);
      return;
    }

    socket.on('message', (data) => {
      let message: unknown;
      try {
        message = JSON.parse(data.toString());
      } catch {
        send(socket, 'error', { error: 'Mensaje inválido' });
        return;
      }
      if (!isRecord(message) || typeof message.event !== 'string') {
        send(socket, 'error', { error: 'Mensaje inválido' });
        return;
      }
      const id = typeof message.id === 'number' ? message.id : undefined;
      const event = message.event;
      const payload = message.payload;
      const fail = (error: string) => {
        if (id !== undefined) sendAck(socket, id, { ok: false, error });
        else send(socket, 'error', { error });
      };

      if (event === 'room:join') {
        const room = rooms.get(code);
        if (!room) return fail('Esa sala no existe. Revisa el código.');
        const body = isRecord(payload) ? payload : {};
        if (identity.playerId !== null) {
          // Ya entró por este socket: solo se acepta repetir el join con
          // su propio token (reintento si se perdió el ack).
          const me = room.state.players.find((p) => p.id === identity.playerId);
          if (!me || body.token !== me.token) return fail('Ya estás en una sala');
        }
        const result = room.join(body);
        if (result.ok && result.ack) {
          const playerId = String(result.ack.playerId);
          identity.playerId = playerId;
          let sockets = socketsByRoom.get(code);
          if (!sockets) {
            sockets = new Map();
            socketsByRoom.set(code, sockets);
          }
          const previous = sockets.get(playerId);
          sockets.set(playerId, socket);
          if (previous && previous !== socket) previous.close();
          const player = room.state.players.find((p) => p.id === playerId);
          console.log(
            `[sala ${code}] ${result.ack.reconnected ? 'se reconectó' : 'entró'} ${player?.name} (${room.state.players.length}/10)`,
          );
        }
        deliver(room, socket, id, result);
        return;
      }

      const known = [
        'room:configure',
        'game:start',
        'game:rematch',
        'room:backToLobby',
        'game:action',
        'host:kick',
        'chat:send',
        'reaction:send',
        'room:leave',
      ];
      if (!known.includes(event)) return fail('Evento desconocido');

      const room = rooms.get(code);
      if (!room || identity.playerId === null) {
        // Mismos mensajes que el servidor anterior sin sala/identidad.
        if (event === 'game:rematch') return fail('No hay partida');
        if (event === 'game:action') return fail('No hay partida en curso');
        return fail('No estás en una sala');
      }
      const playerId = identity.playerId;

      let result: RoomResult;
      switch (event) {
        case 'room:configure':
          result = room.configure(playerId, payload);
          break;
        case 'game:start': {
          result = room.start(playerId);
          if (result.ok) {
            console.log(`[sala ${code}] partida iniciada con ${room.state.order.length} jugadores`);
          }
          break;
        }
        case 'game:rematch': {
          result = room.rematch(playerId);
          if (result.ok) {
            console.log(`[sala ${code}] revancha, ronda ${room.state.game?.roundNumber}`);
          }
          break;
        }
        case 'room:backToLobby':
          result = room.backToLobby(playerId);
          break;
        case 'game:action':
          result = room.action(playerId, payload);
          break;
        case 'host:kick': {
          const targetId = isRecord(payload) ? payload.targetId : undefined;
          result = room.kick(playerId, targetId);
          if (result.ok) console.log(`[sala ${code}] jugador expulsado`);
          break;
        }
        case 'chat:send':
          result = room.chat(playerId, payload);
          break;
        case 'reaction:send':
          result = room.reaction(playerId, payload);
          break;
        case 'room:leave': {
          result = room.leave(playerId);
          if (result.ok) {
            // Este socket ya no tiene identidad en la sala (puede volver
            // a entrar con room:join si la sala sigue existiendo).
            identity.playerId = null;
            const sockets = socketsByRoom.get(code);
            if (sockets?.get(playerId) === socket) sockets.delete(playerId);
          }
          break;
        }
        default:
          return fail('Evento desconocido');
      }
      deliver(room, socket, id, result);
    });

    socket.on('close', () => {
      const playerId = identity.playerId;
      identity.playerId = null;
      if (playerId === null) return;
      const sockets = socketsByRoom.get(code);
      // Si otro socket ya tomó esta identidad (reconexión), este cierre
      // no desconecta al jugador.
      if (sockets?.get(playerId) !== socket) return;
      sockets.delete(playerId);
      const room = rooms.get(code);
      if (!room) return;
      const player = room.state.players.find((p) => p.id === playerId);
      const result = room.disconnect(playerId);
      if (result.ok && result.broadcast) {
        console.log(`[sala ${code}] ${player?.name} se desconectó`);
        broadcastViews(room);
      }
    });

    socket.on('error', () => {
      // El cierre posterior hace la limpieza; nada que hacer aquí.
    });
  }

  return {
    http,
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
        clearInterval(turnSweeper);
        for (const client of wss.clients) client.terminate();
        wss.close(() => {
          http.close(() => resolve());
          http.closeAllConnections();
        });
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
