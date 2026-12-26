import WebSocket from 'ws';
import type { AnnouncedCard, Card, GameConfig, GameState } from '@una/engine';

// Cliente de prueba sobre el protocolo WebSocket nativo JSON:
// { id?, event, payload } -> ack { id, event: 'ack', payload } y pushes
// { event, payload } (room:view, game:events, chat:message, ...).

export interface RoomView {
  gameName: string;
  code: string;
  status: 'lobby' | 'playing' | 'roundEnd';
  /** Epoch (ms) en que vence el turno actual; null sin partida en curso. */
  turnDeadlineAt: number | null;
  hostId: string | null;
  ownerHostId: string | null;
  youId: string;
  config: GameConfig;
  players: {
    id: string;
    name: string;
    avatar: string;
    connected: boolean;
    isHost: boolean;
    isOwnerHost: boolean;
    cardCount: number;
    eliminated: boolean;
    score: number;
  }[];
  game: {
    yourHand: Card[];
    topCard: Card;
    topCardFaceDown: boolean;
    liarPending: { playerId: string; announced: AnnouncedCard; isLastCard: boolean } | null;
    lastLiar: {
      playerId: string;
      challengerId: string | null;
      announced: AnnouncedCard;
      card: Card | null;
      lied: boolean | null;
      outcome: 'lie' | 'truth' | 'unchallenged';
    } | null;
    speedRemaining: number;
    currentColor: GameState['currentColor'];
    turnPlayerId: string | null;
    direction: 1 | -1;
    pendingDraw: number;
    pendingKind: GameState['pendingKind'];
    phase: GameState['phase'];
    drawnCardId: string | null;
    drawnCount: number;
    legalCardIds: string[];
    canDraw: boolean;
    canPass: boolean;
    unoWindow: GameState['unoWindow'];
    roundWinnerId: string | null;
    lastRoundPoints: number;
    roundNumber: number;
    drawPileCount: number;
    /** Epoch ms del vencimiento del turno actual; null sin partida en curso. */
    turnDeadlineAt: number | null;
  } | null;
  chat: { id: string; playerId: string; name: string; avatar: string; text: string; at: number }[];
}

type Handler = (payload: never) => void;

export class TestClient {
  /**
   * Vistas recibidas aún no consumidas por nextView. Una vista puede llegar
   * justo antes de que el test registre su nextView (p. ej. el broadcast a
   * otro cliente tras un ack); la cola la guarda, y nextView consume hasta
   * la que coincide para no resolver con vistas viejas de fases anteriores.
   */
  viewQueue: RoomView[] = [];
  private handlers = new Map<string, Set<Handler>>();
  private pendingAcks = new Map<number, (payload: unknown) => void>();
  private nextId = 1;

  private constructor(private ws: WebSocket) {
    ws.on('message', (data) => {
      const message = JSON.parse(data.toString()) as {
        id?: number;
        event: string;
        payload: unknown;
      };
      if (message.event === 'ack' && typeof message.id === 'number') {
        const resolve = this.pendingAcks.get(message.id);
        if (resolve) {
          this.pendingAcks.delete(message.id);
          resolve(message.payload);
        }
        return;
      }
      if (message.event === 'room:view') {
        this.viewQueue.push(message.payload as RoomView);
        if (this.viewQueue.length > 100) this.viewQueue.shift();
      }
      for (const handler of this.handlers.get(message.event) ?? []) {
        (handler as (payload: unknown) => void)(message.payload);
      }
    });
  }

  static connect(baseUrl: string, code: string): Promise<TestClient> {
    const wsUrl = `${baseUrl.replace(/^http/, 'ws')}/ws/${code}`;
    const ws = new WebSocket(wsUrl);
    return new Promise((resolve, reject) => {
      ws.once('open', () => resolve(new TestClient(ws)));
      ws.once('error', reject);
    });
  }

  on<T>(event: string, handler: (payload: T) => void): void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler as Handler);
  }

  once<T>(event: string, handler: (payload: T) => void): void {
    const wrapper = (payload: T) => {
      this.off(event, wrapper);
      handler(payload);
    };
    this.on(event, wrapper);
  }

  off<T>(event: string, handler: (payload: T) => void): void {
    this.handlers.get(event)?.delete(handler as Handler);
  }

  emitAck<T = { ok: boolean; error?: string }>(event: string, payload?: unknown): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingAcks.delete(id);
        reject(new Error(`Sin ack para ${event} en 10 s`));
      }, 10_000);
      this.pendingAcks.set(id, (ackPayload) => {
        clearTimeout(timer);
        resolve(ackPayload as T);
      });
      this.ws.send(JSON.stringify({ id, event, payload: payload ?? {} }));
    });
  }

  disconnect(): void {
    this.ws.close();
  }
}

/** POST /api/rooms: crea la sala; el primero que entra con room:join es anfitrión. */
export async function createRoom(baseUrl: string): Promise<{ ok: boolean; code: string }> {
  const res = await fetch(`${baseUrl}/api/rooms`, { method: 'POST' });
  return (await res.json()) as { ok: boolean; code: string };
}

export function emitAck<T = { ok: boolean; error?: string }>(
  client: TestClient,
  event: string,
  payload?: unknown,
): Promise<T> {
  return client.emitAck<T>(event, payload);
}

export function nextView(
  client: TestClient,
  pred: (v: RoomView) => boolean = () => true,
): Promise<RoomView> {
  const queued = client.viewQueue.findIndex(pred);
  if (queued !== -1) {
    const [view] = client.viewQueue.splice(0, queued + 1).slice(-1);
    return Promise.resolve(view);
  }
  return new Promise((resolve) => {
    const handler = (v: RoomView) => {
      if (pred(v)) {
        client.off('room:view', handler);
        const idx = client.viewQueue.indexOf(v);
        if (idx !== -1) client.viewQueue.splice(0, idx + 1);
        resolve(v);
      }
    };
    client.on('room:view', handler);
  });
}
