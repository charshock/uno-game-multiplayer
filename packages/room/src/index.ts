// Lógica de salas compartida entre el servidor Node y Cloudflare Workers
// (Durable Objects): sin red, sin node:* — solo Web APIs (crypto,
// structuredClone) disponibles en ambos entornos. El transporte (WebSocket
// nativo JSON) vive en cada servidor; aquí solo estado + reglas de sala.
//
// RoomState es 100% serializable (toJSON/fromJSON): el servidor Node lo
// guarda en memoria y el Durable Object lo persiste tal cual.

import {
  applyAction,
  applyTurnTimeout,
  createGame,
  legalActions,
  removePlayer,
  setConnected,
  topCard,
  DEFAULT_CONFIG,
  type Action,
  type Card,
  type GameConfig,
  type GameEvent,
  type GameState,
} from '@una/engine';

export interface RoomPlayerState {
  id: string;
  name: string;
  avatar: string;
  token: string;
  connected: boolean;
  disconnectedAt: number | null;
}

export interface ReactionMessage {
  id: string;
  playerId: string;
  name: string;
  avatar: string;
  emoji: string;
  at: number;
}

/** Reacciones rápidas permitidas (botón flotante 😀 de la mesa). */
export const REACTION_EMOJIS = ['😂', '😱', '😡', '👏', '🔥', '💀', '🤥', '🎉'] as const;

export interface ChatMessage {
  id: string;
  playerId: string;
  name: string;
  avatar: string;
  text: string;
  at: number;
}

export interface RoomState {
  code: string;
  /**
   * Epoch (ms) en que vence el turno actual; null si no hay partida en
   * curso. Se reinicia en cada acción exitosa y en cada cambio de turno
   * (inicio, revancha, expulsión con partida, vencimiento). Viaja en el
   * estado serializado para sobrevivir hibernación del Durable Object:
   * la alarma del DO se agenda a este deadline.
   */
  turnDeadlineAt: number | null;
  /**
   * Anfitrión efectivo: el dueño si está conectado; si salió o se
   * desconectó, el primer jugador conectado queda de interino para que
   * la sala no se trabe. Al regresar el dueño, recupera el rol.
   */
  hostId: string | null;
  /** Dueño de la sala (el primero que entró); su asiento se conserva. */
  ownerHostId: string | null;
  /** Tokens expulsados por el anfitrión: no pueden volver a esta sala. */
  kickedTokens: string[];
  players: RoomPlayerState[];
  order: string[];
  config: GameConfig;
  status: 'lobby' | 'playing' | 'roundEnd';
  game: GameState | null;
  chat: ChatMessage[];
  lastActivity: number;
  initialized: boolean;
}

export type RoomResult =
  | {
      ok: true;
      ack?: Record<string, unknown>;
      events?: GameEvent[];
      chatMessage?: ChatMessage;
      reaction?: ReactionMessage;
      kickedPlayerId?: string;
      broadcast: boolean;
      deleted?: boolean;
    }
  | { ok: false; error: string; broadcast?: boolean };

export const MAX_PLAYERS = 10;
export const ROOM_TTL_MS = 2 * 60 * 60 * 1000;
/** Duración del turno: al vencer, su dueño roba 1 carta y pasa el turno. */
export const TURN_DURATION_MS = 20_000;

// Sin nadie conectado la sala expira antes (30 min) que el TTL total (2 h).
const EMPTY_ROOM_TTL_MS = 30 * 60 * 1000;

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I

/** Código de sala de 6 caracteres, sin caracteres ambiguos. */
export function makeRoomCode(): string {
  let code = '';
  // Rechazo de sesgo de módulo: 256 no es múltiplo de 31 (largo del alfabeto).
  const limit = 256 - (256 % CODE_ALPHABET.length);
  while (code.length < 6) {
    const bytes = new Uint8Array(6 - code.length);
    globalThis.crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte < limit) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
    }
  }
  return code;
}

/** Semilla de partida en [1, 2^31), como el randomInt(1, 2 ** 31) original. */
function randomSeed(): number {
  const values = new Uint32Array(1);
  globalThis.crypto.getRandomValues(values);
  return (values[0] % (2 ** 31 - 1)) + 1;
}

function cleanName(raw: unknown): string {
  const name = String(raw ?? '').trim().slice(0, 20);
  return name || 'Jugador';
}

function cleanAvatar(raw: unknown): string {
  const avatar = String(raw ?? '🦊').trim().slice(0, 8);
  return avatar || '🦊';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class RoomCore {
  state: RoomState;

  // Rate limits por jugador: en memoria, no se persisten (al reiniciar el
  // proceso/DO se reinician, igual que antes por socket).
  private rate = new Map<string, { chat: number[]; action: number[]; reaction: number[] }>();

  constructor(state: RoomState) {
    this.state = state;
  }

  /** Sala nueva: lobby vacío, sin anfitrión hasta que entra el primero. */
  static create(code: string): RoomCore {
    return new RoomCore({
      code,
      hostId: null,
      ownerHostId: null,
      kickedTokens: [],
      players: [],
      order: [],
      config: structuredClone(DEFAULT_CONFIG),
      status: 'lobby',
      game: null,
      chat: [],
      turnDeadlineAt: null,
      lastActivity: Date.now(),
      initialized: true,
    });
  }

  /**
   * Reconstruye desde un estado persistido (p. ej. storage del Durable
   * Object). Devuelve null si el dato no tiene la forma de un RoomState.
   */
  static fromJSON(raw: unknown): RoomCore | null {
    if (!isRecord(raw)) return null;
    if (typeof raw.code !== 'string' || raw.code.length === 0) return null;
    if (typeof raw.initialized !== 'boolean') return null;
    if (raw.status !== 'lobby' && raw.status !== 'playing' && raw.status !== 'roundEnd') {
      return null;
    }
    if (typeof raw.lastActivity !== 'number' || !Number.isFinite(raw.lastActivity)) return null;
    if (!Array.isArray(raw.players) || !Array.isArray(raw.order) || !Array.isArray(raw.chat)) {
      return null;
    }
    if (raw.hostId !== null && typeof raw.hostId !== 'string') return null;
    if (raw.game !== null && !isRecord(raw.game)) return null;
    if (isRecord(raw.game) && !Array.isArray(raw.game.players)) return null;

    const players: RoomPlayerState[] = [];
    const seenIds = new Set<string>();
    for (const entry of raw.players) {
      if (!isRecord(entry)) return null;
      if (
        typeof entry.id !== 'string' ||
        typeof entry.name !== 'string' ||
        typeof entry.avatar !== 'string' ||
        typeof entry.token !== 'string' ||
        typeof entry.connected !== 'boolean' ||
        (entry.disconnectedAt !== null && typeof entry.disconnectedAt !== 'number')
      ) {
        return null;
      }
      if (seenIds.has(entry.id)) continue;
      seenIds.add(entry.id);
      players.push({
        id: entry.id,
        name: entry.name,
        avatar: entry.avatar,
        token: entry.token,
        connected: entry.connected,
        disconnectedAt: entry.disconnectedAt,
      });
    }

    // Orden reparado: solo ids existentes, sin duplicados, nadie fuera.
    const order: string[] = [];
    for (const id of raw.order) {
      if (typeof id === 'string' && seenIds.has(id) && !order.includes(id)) order.push(id);
    }
    for (const player of players) {
      if (!order.includes(player.id)) order.push(player.id);
    }

    const chat: ChatMessage[] = [];
    for (const entry of raw.chat) {
      if (
        isRecord(entry) &&
        typeof entry.id === 'string' &&
        typeof entry.playerId === 'string' &&
        typeof entry.name === 'string' &&
        typeof entry.avatar === 'string' &&
        typeof entry.text === 'string' &&
        typeof entry.at === 'number'
      ) {
        chat.push({
          id: entry.id,
          playerId: entry.playerId,
          name: entry.name,
          avatar: entry.avatar,
          text: entry.text,
          at: entry.at,
        });
      }
    }

    // Salas persistidas de versiones anteriores no traen ownerHostId:
    // el anfitrión guardado era el dueño.
    const ownerHostId =
      typeof raw.ownerHostId === 'string' && seenIds.has(raw.ownerHostId)
        ? raw.ownerHostId
        : typeof raw.hostId === 'string' && seenIds.has(raw.hostId)
          ? raw.hostId
          : (order[0] ?? null);
    const kickedTokens = Array.isArray(raw.kickedTokens)
      ? raw.kickedTokens.filter((t): t is string => typeof t === 'string')
      : [];

    // Salas persistidas por versiones anteriores no traen el deadline del
    // turno: si la partida sigue en curso, se le da uno nuevo al cargar
    // (el timer arranca limpio tras un despliegue); si no, queda null.
    let turnDeadlineAt: number | null = null;
    if (typeof raw.turnDeadlineAt === 'number' && Number.isFinite(raw.turnDeadlineAt)) {
      turnDeadlineAt = raw.turnDeadlineAt;
    } else if (raw.status === 'playing') {
      turnDeadlineAt = Date.now() + TURN_DURATION_MS;
    }

    const core = new RoomCore({
      code: raw.code,
      hostId: ownerHostId,
      ownerHostId,
      kickedTokens,
      players,
      order,
      config: normalizeConfig(raw.config),
      status: raw.status,
      game: raw.game === null ? null : structuredClone(raw.game as unknown as GameState),
      chat,
      turnDeadlineAt,
      lastActivity: raw.lastActivity,
      initialized: raw.initialized,
    });
    core.syncHost();
    return core;
  }

  /** Copia serializable del estado (para persistir o inspeccionar). */
  toJSON(): RoomState {
    return structuredClone(this.state);
  }

  /**
   * Vista personal de un jugador: jamás incluye cartas ajenas (TDD §4).
   * Misma forma que la buildView original del servidor Socket.IO.
   */
  buildView(playerId: string, gameName: string): unknown {
    const room = this.state;
    const game = room.game;
    const me = room.players.find((p) => p.id === playerId);
    let gameView = null;
    if (game && me) {
      const myLegal = legalActions(game, playerId);
      // En modo mentiroso también se puede bajar boca abajo: esas cartas
      // (playFaceDown) cuentan como jugables para el cliente.
      const legalCardIds = [
        ...new Set(
          myLegal
            .filter((a) => a.type === 'playCard' || a.type === 'playFaceDown')
            .map((a) => (a as { cardId: string }).cardId),
        ),
      ];
      const myEnginePlayer = game.players.find((p) => p.id === playerId);
      // CRÍTICO (modo mentiroso): si hay una carta boca abajo sin revelar,
      // la vista solo muestra el ANUNCIO como carta pseudo. La carta real
      // del descarte jamás sale del servidor hasta el reto (liarRevealed).
      const liar = game.liarPending;
      // Sin reto, la carta sigue boca abajo arriba del descarte: la vista
      // sigue mostrando solo el anuncio, nunca la carta real.
      const faceDownAnnounced = liar?.announced ?? game.faceDownTop ?? null;
      const realTop = topCard(game);
      const topCardView: Card = faceDownAnnounced
        ? {
            id: 'face-down',
            color: faceDownAnnounced.color,
            kind: faceDownAnnounced.kind,
            value: faceDownAnnounced.value,
          }
        : realTop;
      gameView = {
        yourHand: structuredClone(myEnginePlayer?.hand ?? []),
        topCard: structuredClone(topCardView),
        topCardFaceDown: faceDownAnnounced !== null,
        liarPending: liar
          ? {
              playerId: liar.playerId,
              announced: { ...liar.announced },
              // Público: su conteo de cartas ya se ve en la mesa.
              isLastCard:
                (game.players.find((p) => p.id === liar.playerId)?.hand.length ?? 1) === 0,
            }
          : null,
        // Historial corto del último farol; sin reto, card viene null.
        lastLiar: game.lastLiar ? structuredClone(game.lastLiar) : null,
        speedRemaining: game.speedRemaining,
        currentColor: game.currentColor,
        turnPlayerId: game.players[game.turnIndex]?.id ?? null,
        direction: game.direction,
        pendingDraw: game.pendingDraw,
        pendingKind: game.pendingKind,
        phase: game.phase,
        // Solo quien tiene el turno ve su carta robada; y nunca si coincidiera
        // con la carta boca abajo de otro (defensa extra anti-filtración).
        drawnCount: game.drawnCount ?? 0,
        drawnCardId:
          game.players[game.turnIndex]?.id === playerId &&
          !(faceDownAnnounced && liar?.playerId !== playerId && game.drawnCardId === realTop.id)
            ? game.drawnCardId
            : null,
        legalCardIds,
        canDraw: myLegal.some((a) => a.type === 'drawCard'),
        canPass: myLegal.some((a) => a.type === 'passAfterDraw'),
        unoWindow: structuredClone(game.unoWindow),
        roundWinnerId: game.roundWinnerId,
        lastRoundPoints: game.lastRoundPoints,
        roundNumber: game.roundNumber,
        drawPileCount: game.drawPile.length,
        discardPileCount: game.discardPile.length,
        // También dentro de la vista de juego (el cliente la lee de aquí);
        // la raíz de la vista la trae siempre, haya o no partida.
        turnDeadlineAt: room.turnDeadlineAt,
      };
    }
    const hostId = this.effectiveHostId();
    return {
      gameName,
      code: room.code,
      status: room.status,
      // Epoch (ms) en que vence el turno actual; null sin partida en curso.
      turnDeadlineAt: room.turnDeadlineAt,
      hostId,
      ownerHostId: room.ownerHostId,
      youId: playerId,
      config: structuredClone(room.config),
      players: room.order
        .map((id) => room.players.find((p) => p.id === id))
        .filter((p): p is RoomPlayerState => Boolean(p))
        .map((p) => ({
          id: p.id,
          name: p.name,
          avatar: p.avatar,
          connected: p.connected,
          isHost: p.id === hostId,
          isOwnerHost: p.id === room.ownerHostId,
          cardCount: game?.players.find((gp) => gp.id === p.id)?.hand.length ?? 0,
          eliminated: game?.players.find((gp) => gp.id === p.id)?.eliminated ?? false,
          score: game?.scores[p.id] ?? 0,
        })),
      game: gameView,
      chat: structuredClone(room.chat.slice(-60)),
    };
  }

  join(payload: { name?: unknown; avatar?: unknown; token?: unknown }): RoomResult {
    const room = this.state;
    if (!room.initialized) {
      return { ok: false, error: 'Esa sala no existe. Revisa el código.' };
    }
    // Reconexión con token (también en partida o con la sala llena).
    // Salir o desconectarse conserva el asiento; solo la expulsión lo quita.
    if (typeof payload?.token === 'string' && payload.token.length > 0) {
      if (room.kickedTokens.includes(payload.token)) {
        return { ok: false, error: 'El anfitrión te sacó de esta sala.' };
      }
      const existing = room.players.find((p) => p.token === payload.token);
      if (existing) {
        existing.connected = true;
        existing.disconnectedAt = null;
        // Si volvió desde el menú con otro nombre/avatar, se actualiza
        // su asiento (sin duplicar nombres).
        if (typeof payload.name === 'string' && payload.name.trim()) {
          existing.name = this.uniqueName(cleanName(payload.name), existing.id);
        }
        if (typeof payload.avatar === 'string' && payload.avatar.trim()) {
          existing.avatar = cleanAvatar(payload.avatar);
        }
        if (room.game) room.game = setConnected(room.game, existing.id, true);
        this.syncHost();
        this.touch();
        return {
          ok: true,
          broadcast: true,
          ack: {
            ok: true,
            code: room.code,
            playerId: existing.id,
            token: existing.token,
            reconnected: true,
          },
        };
      }
    }
    if (room.status !== 'lobby') {
      return {
        ok: false,
        error: 'La partida ya empezó. Pide que te esperen a la revancha o crea otra sala.',
      };
    }
    if (room.players.length >= MAX_PLAYERS) {
      return { ok: false, error: 'La sala está llena (10 jugadores).' };
    }
    const player: RoomPlayerState = {
      id: globalThis.crypto.randomUUID(),
      name: this.uniqueName(cleanName(payload?.name)),
      avatar: cleanAvatar(payload?.avatar),
      token: globalThis.crypto.randomUUID(),
      connected: true,
      disconnectedAt: null,
    };
    room.players.push(player);
    room.order.push(player.id);
    if (room.ownerHostId === null) room.ownerHostId = player.id;
    this.syncHost();
    this.touch();
    return {
      ok: true,
      broadcast: true,
      ack: { ok: true, code: room.code, playerId: player.id, token: player.token },
    };
  }

  configure(playerId: string, payload: unknown): RoomResult {
    const room = this.state;
    if (this.effectiveHostId() !== playerId) {
      return { ok: false, error: 'Solo el anfitrión configura la sala' };
    }
    if (room.status !== 'lobby') return { ok: false, error: 'Solo se configura en el lobby' };
    const body = isRecord(payload) ? payload : {};
    const packs = isRecord(body.packs) ? body.packs : {};
    const modes = isRecord(body.modes) ? body.modes : {};
    const houseRules = isRecord(body.houseRules) ? body.houseRules : {};
    if (typeof houseRules.drawUntilPlayable === 'boolean') {
      room.config.houseRules.drawUntilPlayable = houseRules.drawUntilPlayable;
    }
    // Solo claves conocidas y booleanas: nada de inyectar campos en config.
    // Los packs se combinan entre sí y con un modo.
    for (const key of ['stack', 'swap', 'reverse', 'speed'] as const) {
      const value = packs[key];
      if (typeof value === 'boolean') room.config.packs[key] = value;
    }
    // Modos mentiroso y No Mercy son excluyentes: encender uno apaga el
    // otro automáticamente (si vinieran ambos, gana el último del payload).
    for (const [key, value] of Object.entries(modes)) {
      if (typeof value !== 'boolean') continue;
      if (key === 'liar') {
        room.config.modes.liar = value;
        if (value) room.config.modes.noMercy = false;
      } else if (key === 'noMercy') {
        room.config.modes.noMercy = value;
        if (value) room.config.modes.liar = false;
      }
    }
    this.touch();
    return { ok: true, broadcast: true, ack: { ok: true } };
  }

  start(playerId: string): RoomResult {
    const room = this.state;
    if (this.effectiveHostId() !== playerId) {
      return { ok: false, error: 'Solo el anfitrión inicia la partida' };
    }
    if (room.status !== 'lobby') return { ok: false, error: 'La partida ya empezó' };
    const ids = room.order.filter((id) => room.players.some((p) => p.id === id));
    if (ids.length < 2) return { ok: false, error: 'Se necesitan al menos 2 jugadores' };
    room.game = createGame(ids, randomSeed(), room.config);
    this.syncStatus();
    this.resetTurnTimer();
    this.touch();
    return { ok: true, broadcast: true, ack: { ok: true } };
  }

  rematch(playerId: string): RoomResult {
    const room = this.state;
    if (!room.game) return { ok: false, error: 'No hay partida' };
    if (this.effectiveHostId() !== playerId) {
      return { ok: false, error: 'Solo el anfitrión pide la revancha' };
    }
    if (room.status !== 'roundEnd') return { ok: false, error: 'La ronda aún no termina' };
    const ids = room.order.filter((id) => room.players.some((p) => p.id === id));
    if (ids.length < 2) return { ok: false, error: 'Se necesitan al menos 2 jugadores' };
    room.game = createGame(
      ids,
      randomSeed(),
      room.config,
      room.game.scores,
      room.game.roundNumber + 1,
    );
    this.syncStatus();
    this.resetTurnTimer();
    this.touch();
    return { ok: true, broadcast: true, ack: { ok: true } };
  }

  backToLobby(playerId: string): RoomResult {
    const room = this.state;
    if (this.effectiveHostId() !== playerId) {
      return { ok: false, error: 'Solo el anfitrión vuelve al lobby' };
    }
    room.game = null;
    // Lobby nuevo, borrón y cuenta nueva: quien fue sacado de la ronda
    // anterior puede volver a entrar como jugador nuevo si el anfitrión
    // lo deja (y lo puede volver a sacar desde el lobby).
    room.kickedTokens = [];
    this.syncStatus();
    this.resetTurnTimer();
    this.touch();
    return { ok: true, broadcast: true, ack: { ok: true } };
  }

  action(playerId: string, action: unknown): RoomResult {
    const room = this.state;
    if (!room.game) return { ok: false, error: 'No hay partida en curso' };
    if (!this.rateOk(playerId, 'action', 30, 5000)) {
      return { ok: false, error: 'Vas muy rápido, espera un momento' };
    }
    if (!isRecord(action) || typeof action.type !== 'string') {
      return { ok: false, error: 'Acción inválida' };
    }
    // El servidor impone la identidad: nadie juega por otro.
    const safeAction = { ...action, playerId } as Action;
    const result = applyAction(room.game, safeAction);
    if ('error' in result) return { ok: false, error: result.error };
    room.game = result.state;
    this.syncStatus();
    // Cada acción exitosa reinicia el timer del turno (decisión de producto).
    this.resetTurnTimer();
    this.touch();
    return { ok: true, broadcast: true, ack: { ok: true }, events: result.events };
  }

  /**
   * Vencimiento del turno (timer): si el deadline actual ya pasó, aplica el
   * castigo (roba 1 carta) y avanza el turno. Lo llaman la alarma del
   * Durable Object (producción) y el barrido del servidor Node (local).
   * Devuelve el jugador vencido y sus eventos, o null si no hay ningún
   * turno activo que vencer (no hay partida, no jugamos, o el deadline
   * sigue vigente).
   */
  turnTimeout(now: number): { playerId: string; events: GameEvent[] } | null {
    const room = this.state;
    if (!room.game || room.status !== 'playing') return null;
    if (room.turnDeadlineAt === null || room.turnDeadlineAt > now) return null;
    const playerId = room.game.players[room.game.turnIndex]?.id ?? null;
    if (!playerId) {
      room.turnDeadlineAt = null;
      return null;
    }
    const result = applyTurnTimeout(room.game, playerId);
    if ('error' in result) {
      // Estado inesperado del motor: mejor quedarse sin timer que reventar
      // en bucle de alarmas. La próxima acción reactiva el deadline.
      room.turnDeadlineAt = null;
      this.touch();
      return null;
    }
    room.game = result.state;
    this.syncStatus();
    this.resetTurnTimer();
    this.touch();
    return { playerId, events: result.events };
  }

  /**
   * Sacar a un jugador: en el lobby o en plena partida, desconectado o
   * conectado (la confirmación la pide la interfaz). En partida sus
   * cartas regresan al mazo rebarajadas y el turno avanza si era el
   * suyo, para que un desconectado no trabe el juego. Su token queda
   * bloqueado: no puede volver a esta partida; en el lobby de la
   * siguiente ronda (backToLobby) el bloqueo se levanta y el anfitrión
   * decide si lo deja entrar de nuevo como jugador nuevo.
   */
  kick(playerId: string, targetId: unknown): RoomResult {
    const room = this.state;
    if (this.effectiveHostId() !== playerId) {
      return { ok: false, error: 'Solo el anfitrión puede sacar jugadores' };
    }
    const target =
      typeof targetId === 'string' ? room.players.find((p) => p.id === targetId) : undefined;
    if (!target) return { ok: false, error: 'Jugador no encontrado' };
    if (target.id === playerId) {
      return { ok: false, error: 'No te puedes sacar a ti mismo' };
    }
    if (target.id === room.ownerHostId) {
      // El interino no puede quitarle la sala a su dueño ausente.
      return { ok: false, error: 'No puedes sacar al anfitrión de la sala' };
    }
    const host = room.players.find((p) => p.id === playerId);
    const cardsInHand =
      room.game?.players.find((gp) => gp.id === target.id)?.hand.length ?? 0;
    room.players = room.players.filter((p) => p.id !== target.id);
    room.order = room.order.filter((id) => id !== target.id);
    if (!room.kickedTokens.includes(target.token)) room.kickedTokens.push(target.token);
    this.rate.delete(target.id);
    let events: GameEvent[] | undefined;
    if (room.game) {
      const result = removePlayer(room.game, target.id);
      if (!('error' in result)) {
        room.game = result.state;
        events = result.events;
      }
    }
    // Aviso en el chat de la sala para que todos sepan qué pasó.
    const message: ChatMessage = {
      id: globalThis.crypto.randomUUID(),
      playerId: 'system',
      name: 'La mesa',
      avatar: '🚪',
      text: room.game
        ? `🚪 ${host?.name ?? 'El anfitrión'} sacó a ${target.name} de la partida: sus ${cardsInHand} carta${cardsInHand === 1 ? '' : 's'} volvieron al mazo 🃏`
        : `🚪 ${host?.name ?? 'El anfitrión'} sacó a ${target.name} de la sala`,
      at: Date.now(),
    };
    room.chat.push(message);
    if (room.chat.length > 200) room.chat.splice(0, room.chat.length - 200);
    this.syncStatus();
    // La expulsión puede mover el turno (si el expulsado era quien
    // jugaba): el timer se reinicia para el nuevo jugador.
    this.resetTurnTimer();
    this.syncHost();
    this.touch();
    return {
      ok: true,
      broadcast: true,
      ack: { ok: true },
      events,
      chatMessage: message,
      kickedPlayerId: target.id,
    };
  }

  /**
   * Reacción rápida 😀: vuela sobre el avatar de quien la manda, no va
   * al historial del chat. Solo emojis de la lista y con rate-limit
   * suave para que no se haga spam.
   */
  reaction(playerId: string, payload: unknown): RoomResult {
    const room = this.state;
    const me = room.players.find((p) => p.id === playerId);
    if (!me) return { ok: false, error: 'No estás en una sala' };
    const emoji = isRecord(payload) ? payload.emoji : undefined;
    if (typeof emoji !== 'string' || !(REACTION_EMOJIS as readonly string[]).includes(emoji)) {
      return { ok: false, error: 'Reacción no válida' };
    }
    if (!this.rateOk(playerId, 'reaction', 6, 5000)) {
      return { ok: false, error: 'Vas muy rápido con las reacciones 😅' };
    }
    this.touch();
    return {
      ok: true,
      broadcast: false,
      ack: { ok: true },
      reaction: {
        id: globalThis.crypto.randomUUID(),
        playerId,
        name: me.name,
        avatar: me.avatar,
        emoji,
        at: Date.now(),
      },
    };
  }

  chat(playerId: string, payload: unknown): RoomResult {
    const room = this.state;
    const me = room.players.find((p) => p.id === playerId);
    if (!me) return { ok: false, error: 'No estás en una sala' };
    if (!this.rateOk(playerId, 'chat', 8, 5000)) {
      return { ok: false, error: 'Vas muy rápido con el chat' };
    }
    const text = String(isRecord(payload) ? (payload.text ?? '') : '')
      .trim()
      .slice(0, 200);
    if (!text) return { ok: false, error: 'Mensaje vacío' };
    const message: ChatMessage = {
      id: globalThis.crypto.randomUUID(),
      playerId,
      name: me.name,
      avatar: me.avatar,
      text,
      at: Date.now(),
    };
    room.chat.push(message);
    if (room.chat.length > 200) room.chat.splice(0, room.chat.length - 200);
    this.touch();
    return { ok: true, broadcast: false, ack: { ok: true }, chatMessage: message };
  }

  leave(playerId: string): RoomResult {
    const me = this.state.players.find((p) => p.id === playerId);
    if (!me) return { ok: false, error: 'No estás en una sala' };
    // Salir al menú NO borra el asiento ni el token, en lobby ni en
    // partida: puede regresar con el link/código y recuperar su lugar
    // (y su mano). Si era el anfitrión, otro conectado queda de interino
    // mientras tanto y él recupera el rol al volver. Solo la expulsión
    // por el anfitrión o que la sala expire impiden el regreso.
    return this.markDisconnected(me);
  }

  disconnect(playerId: string): RoomResult {
    const me = this.state.players.find((p) => p.id === playerId);
    if (!me) return { ok: true, broadcast: false, ack: { ok: true } };
    if (!me.connected) return { ok: true, broadcast: false, ack: { ok: true } };
    return this.markDisconnected(me);
  }

  /** Expiración: 30 min sin nadie conectado, o 2 h de inactividad total. */
  isExpired(now: number): boolean {
    const anyoneConnected = this.state.players.some((p) => p.connected);
    const idleMs = now - this.state.lastActivity;
    return (!anyoneConnected && idleMs > EMPTY_ROOM_TTL_MS) || idleMs > ROOM_TTL_MS;
  }

  private markDisconnected(player: RoomPlayerState): RoomResult {
    player.connected = false;
    player.disconnectedAt = Date.now();
    if (this.state.game) {
      this.state.game = setConnected(this.state.game, player.id, false);
    }
    this.syncHost();
    this.touch();
    return { ok: true, broadcast: true, ack: { ok: true } };
  }

  /**
   * Anfitrión efectivo: el dueño si está conectado; si salió o se
   * desconectó, el primer jugador conectado en orden de llegada actúa
   * de interino (configura, inicia, revancha, expulsa desconectados).
   * Sin nadie conectado, el rol queda en el dueño ausente.
   */
  effectiveHostId(): string | null {
    const room = this.state;
    const owner = room.players.find((p) => p.id === room.ownerHostId);
    if (owner?.connected) return owner.id;
    for (const id of room.order) {
      const player = room.players.find((p) => p.id === id);
      if (player?.connected) return player.id;
    }
    return room.ownerHostId ?? room.order[0] ?? null;
  }

  private syncHost(): void {
    this.state.hostId = this.effectiveHostId();
  }

  private syncStatus(): void {
    const room = this.state;
    if (!room.game) room.status = 'lobby';
    else room.status = room.game.phase === 'roundEnd' ? 'roundEnd' : 'playing';
  }

  /**
   * Reinicia el deadline del turno actual: TURN_DURATION_MS desde ahora si
   * hay partida en curso, null en cualquier otro caso (lobby, fin de ronda,
   * sin partida). Se llama al iniciar/revanchar, en cada acción exitosa, en
   * cada expulsión con partida y tras aplicar un vencimiento.
   */
  private resetTurnTimer(): void {
    const room = this.state;
    room.turnDeadlineAt =
      room.game && room.status === 'playing' ? Date.now() + TURN_DURATION_MS : null;
  }

  private touch(): void {
    this.state.lastActivity = Date.now();
  }

  private uniqueName(base: string, exceptId?: string): string {
    const taken = new Set(
      this.state.players
        .filter((p) => p.id !== exceptId)
        .map((p) => p.name.toLowerCase()),
    );
    if (!taken.has(base.toLowerCase())) return base;
    for (let i = 2; i < 100; i++) {
      const candidate = `${base} ${i}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return base;
  }

  private rateOk(
    playerId: string,
    bucket: 'chat' | 'action' | 'reaction',
    limit: number,
    windowMs: number,
  ): boolean {
    let entry = this.rate.get(playerId);
    if (!entry) {
      entry = { chat: [], action: [], reaction: [] };
      this.rate.set(playerId, entry);
    }
    const stamps = entry[bucket];
    const now = Date.now();
    while (stamps.length && now - stamps[0] > windowMs) stamps.shift();
    if (stamps.length >= limit) return false;
    stamps.push(now);
    return true;
  }
}

/** Completa una config persistida incompleta con los valores por defecto. */
function normalizeConfig(raw: unknown): GameConfig {
  const config = structuredClone(DEFAULT_CONFIG);
  if (!isRecord(raw)) return config;
  if (isRecord(raw.packs)) {
    for (const key of ['stack', 'swap', 'reverse', 'speed'] as const) {
      if (typeof raw.packs[key] === 'boolean') config.packs[key] = raw.packs[key];
    }
  }
  if (isRecord(raw.modes)) {
    for (const key of ['liar', 'noMercy'] as const) {
      if (typeof raw.modes[key] === 'boolean') config.modes[key] = raw.modes[key];
    }
  }
  if (isRecord(raw.houseRules)) {
    if (typeof raw.houseRules.drawUntilPlayable === 'boolean') {
      config.houseRules.drawUntilPlayable = raw.houseRules.drawUntilPlayable;
    }
  }
  if (typeof raw.handSize === 'number' && Number.isFinite(raw.handSize)) {
    config.handSize = raw.handSize;
  }
  return config;
}
