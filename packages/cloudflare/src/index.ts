// ¡Una! en Cloudflare Workers + Durable Objects (plan Free).
//
// Arquitectura:
// - El Worker sirve el cliente React compilado (Workers Static Assets),
//   crea salas (POST /api/rooms) y enruta el WebSocket de cada sala
//   (/ws/:code) a su Durable Object.
// - Una sala = un Durable Object identificado por el código de sala.
//   La lógica de la sala vive en @una/room (compartida con el servidor
//   Node local) y el motor de reglas en @una/engine: aquí solo está el
//   transporte y la persistencia.
// - WebSockets con la Hibernation API (ctx.acceptWebSocket): mientras la
//   sala está quieta, el objeto hiberna y no consume duración del plan
//   gratuito; las conexiones siguen abiertas.
// - El estado de la sala se guarda en el storage SQLite del objeto tras
//   cada cambio, para sobrevivir hibernación y reinicios. Una alarma
//   borra las salas expiradas.

import { RoomCore, makeRoomCode, ROOM_TTL_MS, type RoomResult } from '@una/room';

export interface Env {
  ROOMS: DurableObjectNamespace;
  ASSETS: Fetcher;
  GAME_NAME?: string;
}

const STORAGE_KEY = 'room';
const CODE_RE = /^[A-Za-z0-9]{4,10}$/;

function gameName(env: Env): string {
  return env.GAME_NAME ?? '¡Una!';
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return json({ ok: true, game: gameName(env), platform: 'cloudflare' });
    }

    // Crear sala: genera un código libre e inicializa su Durable Object.
    if (url.pathname === '/api/rooms' && request.method === 'POST') {
      for (let attempt = 0; attempt < 20; attempt++) {
        const code = makeRoomCode();
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        const res = await stub.fetch('https://room/init', {
          method: 'POST',
          body: JSON.stringify({ code }),
        });
        if (res.ok) return json({ ok: true, code });
        // 409 = código ocupado por una sala viva; se intenta otro.
      }
      return json({ ok: false, error: 'No se pudo crear la sala, inténtalo otra vez' }, 503);
    }

    // WebSocket de una sala: /ws/:code
    const wsMatch = url.pathname.match(/^\/ws\/([A-Za-z0-9]+)$/);
    if (wsMatch) {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return json({ ok: false, error: 'Se esperaba WebSocket' }, 426);
      }
      const code = wsMatch[1].toUpperCase();
      if (!CODE_RE.test(code)) return json({ ok: false, error: 'Código inválido' }, 400);
      const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      return stub.fetch(request);
    }

    // Todo lo demás: cliente compilado (con fallback SPA para /sala/CODIGO).
    return env.ASSETS.fetch(request);
  },
};

interface Attachment {
  playerId: string | null;
}

interface ClientMessage {
  id?: number;
  event?: string;
  payload?: unknown;
}

export class RoomDurableObject implements DurableObject {
  private core: RoomCore | null = null;
  private loaded = false;

  constructor(
    private ctx: DurableObjectState,
    private env: Env,
  ) {}

  /** Carga la sala desde storage (una vez por despertar del objeto). */
  private async load(): Promise<RoomCore | null> {
    if (!this.loaded) {
      const raw = await this.ctx.storage.get(STORAGE_KEY);
      this.core = raw ? RoomCore.fromJSON(raw) : null;
      this.loaded = true;
      if (this.core) {
        this.reconcileConnected();
        // El deadline del turno vive en el estado serializado (sobrevive
        // hibernación); tras un despliegue o despertar, la alarma pendiente
        // puede ser la vieja de expiración: se reagenda a la más cercana.
        await this.ensureAlarm();
      }
    }
    return this.core;
  }

  /**
   * Tras un reinicio/despliegue los sockets mueren pero el estado guardado
   * puede decir "conectado". La verdad son los sockets vivos (en
   * hibernación siguen existiendo, así que esto no desconecta a nadie).
   */
  private reconcileConnected(): void {
    if (!this.core) return;
    const live = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (att?.playerId) live.add(att.playerId);
    }
    let changed = false;
    for (const p of this.core.state.players) {
      const shouldBe = live.has(p.id);
      if (p.connected !== shouldBe) {
        p.connected = shouldBe;
        if (!shouldBe && p.disconnectedAt === null) p.disconnectedAt = Date.now();
        if (shouldBe) p.disconnectedAt = null;
        changed = true;
      }
    }
    if (changed) {
      // Sin await: load() ya corre dentro de blockConcurrencyWhile en fetch,
      // y en mensajes el put se encola antes que cualquier otro acceso.
      void this.persist();
    }
  }

  private async persist(): Promise<void> {
    if (!this.core) return;
    await this.ctx.storage.put(STORAGE_KEY, this.core.toJSON());
    await this.ctx.storage.setAlarm(this.desiredAlarmAt());
  }

  /**
   * Momento de la próxima alarma: la más cercana entre la expiración de la
   * sala (TTL desde la última actividad) y el vencimiento del turno actual.
   * El deadline del turno viaja en el estado serializado, así que la alarma
   * sobrevive hibernación y reinicios del objeto.
   */
  private desiredAlarmAt(): number {
    const state = this.core!.state;
    const expiryAt = state.lastActivity + ROOM_TTL_MS;
    const deadlineAt = state.turnDeadlineAt;
    return deadlineAt !== null && deadlineAt < expiryAt ? deadlineAt : expiryAt;
  }

  /** Reagenda la alarma sólo si difiere de la pendiente (evita writes extra). */
  private async ensureAlarm(): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    const desired = this.desiredAlarmAt();
    if (current !== desired) await this.ctx.storage.setAlarm(desired);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Inicialización de sala nueva (solo desde el Worker, POST /api/rooms).
    if (url.pathname === '/init' && request.method === 'POST') {
      const { code } = (await request.json()) as { code: string };
      return this.ctx.blockConcurrencyWhile(async () => {
        const existing = await this.load();
        if (existing && existing.state.initialized && !existing.isExpired(Date.now())) {
          return json({ ok: false, error: 'Código ocupado' }, 409);
        }
        this.core = RoomCore.create(code);
        this.loaded = true;
        await this.persist();
        return json({ ok: true, code });
      });
    }

    if (request.headers.get('Upgrade') === 'websocket') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      // Hibernation API: el objeto puede dormirse con el socket abierto.
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ playerId: null } satisfies Attachment);
      const core = await this.load();
      if (!core || !core.state.initialized || core.isExpired(Date.now())) {
        server.send(
          JSON.stringify({
            event: 'error',
            payload: { error: 'Esa sala no existe. Revisa el código.' },
          }),
        );
        server.close(4404, 'sala no existe');
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    return json({ ok: false, error: 'Ruta no encontrada' }, 404);
  }

  private send(ws: WebSocket, event: string, payload: unknown): void {
    try {
      ws.send(JSON.stringify({ event, payload }));
    } catch {
      /* socket ya cerrado */
    }
  }

  private socketsByPlayer(): Map<string, WebSocket[]> {
    const map = new Map<string, WebSocket[]>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (!att?.playerId) continue;
      const list = map.get(att.playerId) ?? [];
      list.push(ws);
      map.set(att.playerId, list);
    }
    return map;
  }

  /** Empuja vista personal a cada jugador conectado (nunca cartas ajenas). */
  private broadcastViews(): void {
    if (!this.core) return;
    for (const [playerId, sockets] of this.socketsByPlayer()) {
      const view = this.core.buildView(playerId, gameName(this.env));
      for (const ws of sockets) this.send(ws, 'room:view', view);
    }
  }

  private pushToAll(event: string, payload: unknown): void {
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (att?.playerId) this.send(ws, event, payload);
    }
  }

  /** Aplica los efectos de un RoomResult: ack, eventos, chat, expulsión, vista. */
  private async applyResult(
    sender: WebSocket,
    msgId: number | undefined,
    result: RoomResult,
  ): Promise<void> {
    if (!result.ok) {
      if (msgId !== undefined) {
        sender.send(JSON.stringify({ id: msgId, event: 'ack', payload: { ok: false, error: result.error } }));
      } else {
        this.send(sender, 'error', { error: result.error });
      }
      if (result.broadcast) this.broadcastViews();
      return;
    }
    if (result.events?.length) this.pushToAll('game:events', result.events);
    if (result.chatMessage) this.pushToAll('chat:message', result.chatMessage);
    if (result.reaction) this.pushToAll('room:reaction', result.reaction);
    if (result.kickedPlayerId) {
      for (const ws of this.socketsByPlayer().get(result.kickedPlayerId) ?? []) {
        this.send(ws, 'room:kicked', { error: 'El anfitrión te sacó de la sala' });
        try {
          ws.close(4403, 'expulsado');
        } catch {
          /* ya cerrado */
        }
      }
    }
    if (msgId !== undefined) {
      sender.send(
        JSON.stringify({ id: msgId, event: 'ack', payload: { ok: true, ...(result.ack ?? {}) } }),
      );
    }
    if (result.deleted) {
      await this.ctx.storage.deleteAll();
      await this.ctx.storage.deleteAlarm();
      this.core = null;
      return;
    }
    await this.persist();
    if (result.broadcast) this.broadcastViews();
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string') return;
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw) as ClientMessage;
    } catch {
      return;
    }
    if (!msg.event || msg.event === 'ping') return;

    const core = await this.load();
    const att = (ws.deserializeAttachment() as Attachment | null) ?? { playerId: null };

    if (!core || !core.state.initialized) {
      const error = 'Esa sala no existe. Revisa el código.';
      if (msg.id !== undefined) {
        ws.send(JSON.stringify({ id: msg.id, event: 'ack', payload: { ok: false, error } }));
      } else {
        this.send(ws, 'error', { error });
      }
      try {
        ws.close(4404, 'sala no existe');
      } catch {
        /* ya cerrado */
      }
      return;
    }

    const payload = (msg.payload ?? {}) as Record<string, unknown>;

    if (msg.event === 'room:join') {
      const result = core.join(payload);
      if (result.ok && result.ack?.playerId) {
        const playerId = String(result.ack.playerId);
        // Si esta identidad tenía otro socket, se reemplaza.
        for (const other of this.socketsByPlayer().get(playerId) ?? []) {
          if (other !== ws) {
            try {
              other.close(4409, 'reemplazado por otra conexión');
            } catch {
              /* ya cerrado */
            }
          }
        }
        ws.serializeAttachment({ playerId } satisfies Attachment);
      }
      await this.applyResult(ws, msg.id, result);
      return;
    }

    const playerId = att.playerId;
    if (!playerId) {
      const error = 'Primero entra a la sala';
      if (msg.id !== undefined) {
        ws.send(JSON.stringify({ id: msg.id, event: 'ack', payload: { ok: false, error } }));
      } else {
        this.send(ws, 'error', { error });
      }
      return;
    }

    let result: RoomResult;
    switch (msg.event) {
      case 'room:configure':
        result = core.configure(playerId, payload);
        break;
      case 'game:start':
        result = core.start(playerId);
        break;
      case 'game:rematch':
        result = core.rematch(playerId);
        break;
      case 'room:backToLobby':
        result = core.backToLobby(playerId);
        break;
      case 'game:action':
        result = core.action(playerId, payload);
        break;
      case 'host:kick':
        result = core.kick(playerId, payload.targetId);
        break;
      case 'chat:send':
        result = core.chat(playerId, payload);
        break;
      case 'reaction:send':
        result = core.reaction(playerId, payload);
        break;
      case 'room:leave': {
        result = core.leave(playerId);
        ws.serializeAttachment({ playerId: null } satisfies Attachment);
        break;
      }
      default: {
        const error = 'Evento desconocido';
        if (msg.id !== undefined) {
          ws.send(JSON.stringify({ id: msg.id, event: 'ack', payload: { ok: false, error } }));
        }
        return;
      }
    }
    await this.applyResult(ws, msg.id, result);
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.handleSocketGone(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.handleSocketGone(ws);
  }

  private async handleSocketGone(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att?.playerId) return;
    // Si el jugador ya tiene otro socket vivo (reconexión), no desconectar.
    const others = (this.socketsByPlayer().get(att.playerId) ?? []).filter((s) => s !== ws);
    if (others.length > 0) return;
    const core = await this.load();
    if (!core) return;
    const result = core.disconnect(att.playerId);
    if (result.ok) {
      await this.persist();
      if (result.broadcast) this.broadcastViews();
    }
  }

  /**
   * Alarma única de la sala: expiración (borra si pasó su TTL o quedó
   * vacía) o vencimiento del turno (castigo: roba 1 carta y pasa el turno,
   * con su evento turnTimeout). Se reagenda sola a la siguiente alarma
   * cercana vía persist().
   */
  async alarm(): Promise<void> {
    const core = await this.load();
    if (!core) {
      await this.ctx.storage.deleteAll();
      return;
    }
    const now = Date.now();
    if (core.isExpired(now) || core.state.players.length === 0) {
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.close(4410, 'sala expirada');
        } catch {
          /* ya cerrado */
        }
      }
      await this.ctx.storage.deleteAll();
      this.core = null;
      return;
    }
    // Vencimiento del turno: el evento turnTimeout viaja dentro de
    // game:events junto con drewCards y turnChanged (mismo push que el
    // resto de eventos del motor).
    const timedOut = core.turnTimeout(now);
    if (timedOut) {
      this.pushToAll('game:events', timedOut.events);
      this.broadcastViews();
    }
    // persist() guarda el estado y reagenda (deadline del nuevo turno o
    // expiración de la sala).
    await this.persist();
  }
}
