/**
 * Transporte WebSocket nativo de ¡Una! (sustituye a Socket.IO).
 *
 * Protocolo JSON contra el mismo origen:
 * - POST /api/rooms -> { ok: true, code }
 * - WS /ws/:code; cliente -> servidor: { id?, event, payload? }
 * - Servidor -> cliente: { id, event: 'ack', payload: { ok, ... } } como
 *   respuesta a mensajes con id, y pushes { event, payload } para
 *   room:view / game:events / chat:message / room:kicked / error.
 * - Sala inexistente: push error y cierre WS con código 4404.
 *
 * Imita la superficie que App.tsx usaba de Socket.IO (on / emitAck /
 * disconnect) para no tocar la lógica ni la UI.
 */

export interface UnaAck {
  ok: boolean;
  error?: string;
  code?: string;
  playerId?: string;
  token?: string;
}

interface JoinInfo {
  code: string;
  name: string;
  avatar: string;
  token?: string;
  playerId?: string;
}

interface PendingAck {
  timer: ReturnType<typeof setTimeout>;
  resolve: (ack: UnaAck, fromServer: boolean) => void;
}

interface RawResult {
  ack: UnaAck;
  /** true si el ack vino del servidor; false si lo generamos localmente
   *  (timeout, cierre, sin conexión). */
  fromServer: boolean;
}

const ACK_TIMEOUT_MS = 10_000;
const OPEN_TIMEOUT_MS = 10_000;
const PING_MS = 25_000;
const RECONNECT_MIN_MS = 500;
const RECONNECT_MAX_MS = 8_000;
/** Cierre del servidor cuando la sala no existe: nunca reconectar. */
const CLOSE_ROOM_NOT_FOUND = 4404;

function strField(payload: unknown, key: string): string | undefined {
  if (payload && typeof payload === 'object') {
    const value = (payload as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

function errorMessage(payload: unknown): string | undefined {
  if (typeof payload === 'string' && payload.length > 0) return payload;
  return strField(payload, 'error') ?? strField(payload, 'message');
}

export class UnaTransport {
  private handlers = new Map<string, Set<(payload: any) => void>>();
  private ws: WebSocket | null = null;
  private code: string | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingAck>();
  /** Datos del último join exitoso: con esto se re-entra al reconectar. */
  private lastJoin: JoinInfo | null = null;
  /** true solo cuando el join de la conexión actual ya fue aceptado. */
  private ready = false;
  private joiningCount = 0;
  private manualClose = false;
  private suppressReconnect = false;
  private leaving = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  /** Error empujado por el servidor mientras un join está en vuelo: se
   *  entrega en el ack de ese join en vez de disparar el handler 'error',
   *  para que App.tsx no muestre el mismo toast dos veces. */
  private capturedJoinError: string | null = null;
  private stateWaiters = new Set<() => void>();
  /** Serializa create/join manuales (p. ej. re-join de sesión al cargar y
   *  un clic rápido en "Crear sala" no se pisan). */
  private joinChain: Promise<unknown> = Promise.resolve();

  private get joining(): boolean {
    return this.joiningCount > 0;
  }

  /** Registra un handler para pushes del servidor. No conecta nada. */
  on(event: string, cb: (payload: any) => void): void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(cb);
  }

  /**
   * Envía un evento y espera su ack. Nunca se pierde un mensaje en
   * silencio: si no hay conexión se espera a que abra/reconecte (con
   * timeout) y si no se puede, se devuelve { ok: false, error }.
   */
  async emitAck(event: string, payload: unknown): Promise<UnaAck> {
    if (event === 'room:create') {
      return this.enqueueJoin(() => this.createRoom(payload));
    }
    if (event === 'room:join') {
      return this.enqueueJoin(() => this.joinRoom(payload));
    }
    if (event === 'room:leave') {
      return this.leaveRoom(payload);
    }
    const readiness = await this.waitForReady(OPEN_TIMEOUT_MS);
    if (readiness !== 'ready') {
      return {
        ok: false,
        error: readiness === 'timeout'
          ? 'Sin respuesta del servidor: no se pudo reconectar a la sala. Inténtalo otra vez.'
          : 'No estás conectado a una sala. Entra o crea una primero.',
      };
    }
    const { ack } = await this.request(event, payload);
    return ack;
  }

  /** Cierra sin reconectar y resuelve los acks pendientes con ok:false. */
  disconnect(): void {
    this.manualClose = true;
    this.suppressReconnect = true;
    this.clearReconnectTimer();
    this.lastJoin = null;
    this.ready = false;
    this.dropSocket('Conexión cerrada.');
  }

  // ------------------------------------------------------------------
  // Crear / entrar / salir
  // ------------------------------------------------------------------

  private enqueueJoin(fn: () => Promise<UnaAck>): Promise<UnaAck> {
    const run = this.joinChain.then(() => fn());
    this.joinChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async createRoom(payload: unknown): Promise<UnaAck> {
    const name = strField(payload, 'name') ?? '';
    const avatar = strField(payload, 'avatar') ?? '';
    let code: string;
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { accept: 'application/json' },
      });
      let data: unknown = null;
      try {
        data = await res.json();
      } catch {
        /* respuesta sin JSON: se reporta con el status */
      }
      const ok = data !== null && typeof data === 'object'
        && (data as Record<string, unknown>).ok === true;
      const createdCode = strField(data, 'code');
      if (!res.ok || !ok || !createdCode) {
        return {
          ok: false,
          error: errorMessage(data)
            ?? `No se pudo crear la sala (el servidor respondió ${res.status}). Inténtalo otra vez.`,
        };
      }
      code = createdCode;
    } catch {
      return {
        ok: false,
        error: 'No se pudo conectar con el servidor para crear la sala. Revisa tu conexión e inténtalo otra vez.',
      };
    }
    // El primer jugador que entra a la sala creada es el anfitrión.
    return this.joinRoom({ code, name, avatar });
  }

  private async joinRoom(payload: unknown): Promise<UnaAck> {
    const code = strField(payload, 'code')?.trim() ?? '';
    const name = strField(payload, 'name') ?? '';
    const avatar = strField(payload, 'avatar') ?? '';
    const token = strField(payload, 'token');
    if (!code) return { ok: false, error: 'Escribe el código de la sala' };

    // Ya estamos dentro de esta sala con esta identidad: ack idempotente,
    // sin mandar otro join que pudiera duplicar al jugador.
    if (
      this.ready && this.ws?.readyState === WebSocket.OPEN
      && this.lastJoin?.code === code
      && this.lastJoin.name === name
      && this.lastJoin.avatar === avatar
      && (token === undefined || token === this.lastJoin.token)
      && this.lastJoin.playerId && this.lastJoin.token
    ) {
      return {
        ok: true,
        code,
        playerId: this.lastJoin.playerId,
        token: this.lastJoin.token,
      };
    }

    this.manualClose = false;
    this.suppressReconnect = false;
    this.leaving = false;
    this.clearReconnectTimer();

    if (this.ws && this.code !== code) {
      // Cambió el código: se cierra la conexión anterior sin reconectar.
      this.lastJoin = null;
      this.ready = false;
      this.dropSocket('Cambiaste de sala.');
    }
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED
      || this.ws.readyState === WebSocket.CLOSING) {
      this.connect(code);
    }

    this.joiningCount += 1;
    this.capturedJoinError = null;
    this.notifyState();
    try {
      const open = await this.waitForOpen(OPEN_TIMEOUT_MS);
      if (open !== 'open') {
        return {
          ok: false,
          error: this.capturedJoinError
            ?? (open === 'timeout'
              ? 'Sin respuesta del servidor al conectar con la sala. Inténtalo otra vez.'
              : 'No se pudo conectar con la sala. Revisa el código y tu conexión.'),
        };
      }
      const { ack, fromServer } = await this.request('room:join', {
        code,
        name,
        avatar,
        ...(token ? { token } : {}),
      });
      if (ack.ok) {
        const effectiveCode = ack.code ?? code;
        this.lastJoin = {
          code: effectiveCode,
          name,
          avatar,
          token: ack.token ?? token,
          playerId: ack.playerId,
        };
        this.ready = true;
        this.reconnectAttempt = 0;
        if (this.capturedJoinError) {
          // Error empujado durante el join pero el join sí entró: no se
          // pierde, se avisa por el handler normal.
          this.dispatch('error', { error: this.capturedJoinError });
        }
        return { ...ack, code: effectiveCode };
      }
      return {
        ok: false,
        error: (fromServer
          ? ack.error ?? this.capturedJoinError
          : this.capturedJoinError ?? ack.error)
          ?? 'No se pudo entrar a la sala',
      };
    } finally {
      this.joiningCount -= 1;
      this.capturedJoinError = null;
      this.notifyState();
    }
  }

  private async leaveRoom(payload: unknown): Promise<UnaAck> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.ready) {
      // Ya estamos fuera: solo se limpia el estado local.
      this.lastJoin = null;
      this.suppressReconnect = true;
      this.ready = false;
      this.clearReconnectTimer();
      this.dropSocket('Saliste de la sala.');
      return { ok: true };
    }
    // Mientras sale, un cierre del WS no debe disparar la reconexión
    // automática (re-entraría a la sala que se está dejando).
    this.leaving = true;
    const { ack, fromServer } = await this.request('room:leave', payload ?? {});
    if (fromServer && !ack.ok) {
      // El servidor rechazó la salida: seguimos dentro.
      this.leaving = false;
      if (!this.ws && this.lastJoin) this.scheduleReconnect();
      return ack;
    }
    this.leaving = false;
    this.lastJoin = null;
    this.suppressReconnect = true;
    this.ready = false;
    this.clearReconnectTimer();
    this.dropSocket('Saliste de la sala.');
    return ack;
  }

  // ------------------------------------------------------------------
  // Conexión y reconexión
  // ------------------------------------------------------------------

  private connect(code: string): void {
    this.code = code;
    this.ready = false;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(
      `${proto}//${location.host}/ws/${encodeURIComponent(code)}`,
    );
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.startPing();
      this.notifyState();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.handleMessage(ev.data);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.handleClose(ev.code);
    };
    ws.onerror = () => {
      /* el cierre llega enseguida por onclose */
    };
    this.notifyState();
  }

  private handleClose(closeCode: number): void {
    this.ws = null;
    this.ready = false;
    this.stopPing();
    this.resolveAllPending({
      ok: false,
      error: 'Se perdió la conexión con la sala.',
    });
    if (closeCode === CLOSE_ROOM_NOT_FOUND) {
      // La sala no existe (el push error ya avisó): no reconectar jamás.
      this.lastJoin = null;
      this.suppressReconnect = true;
      this.notifyState();
      return;
    }
    this.notifyState();
    if (this.manualClose || this.suppressReconnect || this.leaving
      || !this.lastJoin) {
      return;
    }
    // Cierre inesperado después de un join exitoso: reconectar con
    // backoff y re-entrar con el token guardado. Al re-entrar, el
    // servidor empuja room:view y la UI se recupera sola.
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null || !this.lastJoin
      || this.manualClose || this.suppressReconnect) {
      return;
    }
    const base = Math.min(
      RECONNECT_MAX_MS,
      RECONNECT_MIN_MS * 2 ** this.reconnectAttempt,
    );
    // Jitter ±25% para no reconectar todos al mismo tiempo.
    const delay = Math.min(
      RECONNECT_MAX_MS,
      Math.round(base * (0.75 + Math.random() * 0.5)),
    );
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.attemptReconnect();
    }, delay);
    this.notifyState();
  }

  private async attemptReconnect(): Promise<void> {
    const join = this.lastJoin;
    if (!join || this.manualClose || this.suppressReconnect) return;
    this.joiningCount += 1;
    this.capturedJoinError = null;
    this.notifyState();
    try {
      this.connect(join.code);
      const open = await this.waitForOpen(OPEN_TIMEOUT_MS);
      if (open !== 'open') {
        if (open === 'timeout') {
          // El WS quedó colgado conectando: se tira y se reintenta.
          this.dropSocket('Se perdió la conexión con la sala.');
          this.scheduleReconnect();
        } else if (!this.lastJoin && this.capturedJoinError) {
          // Cierre 4404 al reconectar: la sala ya no existe. El error se
          // capturó durante el join; se avisa una sola vez y no se reintenta.
          this.dispatch('error', { error: this.capturedJoinError });
        }
        // Si cerró por otra causa, handleClose ya programó el reintento.
        return;
      }
      const { ack, fromServer } = await this.request('room:join', {
        code: join.code,
        name: join.name,
        avatar: join.avatar,
        ...(join.token ? { token: join.token } : {}),
      });
      if (ack.ok) {
        this.lastJoin = {
          ...join,
          code: ack.code ?? join.code,
          token: ack.token ?? join.token,
          playerId: ack.playerId ?? join.playerId,
        };
        this.ready = true;
        this.reconnectAttempt = 0;
        return;
      }
      if (fromServer) {
        // Rechazo explícito (token inválido, sala llena…): reintentar no
        // lo arregla. Se avisa y se deja de reconectar.
        const message = ack.error ?? this.capturedJoinError
          ?? 'No se pudo volver a la sala';
        this.lastJoin = null;
        this.suppressReconnect = true;
        this.ready = false;
        this.dropSocket(message);
        this.dispatch('error', { error: message });
        return;
      }
      // Fallo local (timeout o cierre durante el ack): si handleClose ya
      // programó el siguiente intento, nada que hacer; si el WS sigue
      // abierto fue timeout y se tira para reintentar desde cero.
      if (this.reconnectTimer === null && this.lastJoin
        && !this.manualClose && !this.suppressReconnect) {
        this.dropSocket('Se perdió la conexión con la sala.');
        this.scheduleReconnect();
      }
    } finally {
      this.joiningCount -= 1;
      this.capturedJoinError = null;
      this.notifyState();
    }
  }

  /** Cierra el WS actual sin que su onclose dispare reconexión. */
  private dropSocket(pendingError: string): void {
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    this.stopPing();
    this.resolveAllPending({ ok: false, error: pendingError });
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close();
      } catch {
        /* ya estaba cerrado */
      }
    }
    this.notifyState();
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(JSON.stringify({ event: 'ping' }));
        } catch {
          /* el cierre lo maneja onclose */
        }
      }
    }, PING_MS);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  // ------------------------------------------------------------------
  // Mensajes
  // ------------------------------------------------------------------

  private request(event: string, payload: unknown): Promise<RawResult> {
    return new Promise((resolve) => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        resolve({
          ack: { ok: false, error: 'Sin conexión con la sala. Inténtalo otra vez.' },
          fromServer: false,
        });
        return;
      }
      const id = this.nextId;
      this.nextId += 1;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({
          ack: {
            ok: false,
            error: 'Sin respuesta del servidor. Revisa tu conexión e inténtalo otra vez.',
          },
          fromServer: false,
        });
      }, ACK_TIMEOUT_MS);
      this.pending.set(id, {
        timer,
        resolve: (ack, fromServer) => resolve({ ack, fromServer }),
      });
      try {
        ws.send(JSON.stringify({ id, event, payload }));
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({
          ack: { ok: false, error: 'Sin conexión con la sala. Inténtalo otra vez.' },
          fromServer: false,
        });
      }
    });
  }

  private resolveAllPending(ack: UnaAck): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.resolve(ack, false);
    }
    this.pending.clear();
  }

  private handleMessage(data: unknown): void {
    if (typeof data !== 'string') return;
    let msg: { id?: unknown; event?: unknown; payload?: unknown };
    try {
      msg = JSON.parse(data) as typeof msg;
    } catch {
      return; // mensaje malformado: se ignora
    }
    if (!msg || typeof msg.event !== 'string') return;

    if (msg.event === 'ack') {
      if (typeof msg.id !== 'number') return;
      const pending = this.pending.get(msg.id);
      if (!pending) return; // ack tardío de un timeout: ya se resolvió
      this.pending.delete(msg.id);
      clearTimeout(pending.timer);
      const payload = msg.payload;
      pending.resolve(
        {
          ok: payload !== null && typeof payload === 'object'
            && (payload as Record<string, unknown>).ok === true,
          error: errorMessage(payload),
          code: strField(payload, 'code'),
          playerId: strField(payload, 'playerId'),
          token: strField(payload, 'token'),
        },
        true,
      );
      return;
    }

    if (msg.event === 'room:kicked') {
      // Nos sacaron: no reconectar ni re-entrar con el token guardado.
      this.suppressReconnect = true;
      this.lastJoin = null;
      this.ready = false;
      this.clearReconnectTimer();
      this.dispatch('room:kicked', msg.payload);
      this.dropSocket(
        errorMessage(msg.payload) ?? 'Te sacaron de la sala.',
      );
      return;
    }

    if (msg.event === 'error' && this.joining) {
      // Se entrega en el resultado del join en vuelo (ver capturedJoinError).
      const message = errorMessage(msg.payload);
      if (message) this.capturedJoinError = message;
      return;
    }

    this.dispatch(msg.event, msg.payload);
  }

  private dispatch(event: string, payload: unknown): void {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const cb of set) {
      try {
        cb(payload);
      } catch {
        /* un handler roto no debe tumbar el transporte */
      }
    }
  }

  // ------------------------------------------------------------------
  // Espera de estado (apertura / listo) sin perder mensajes
  // ------------------------------------------------------------------

  private notifyState(): void {
    const waiters = [...this.stateWaiters];
    this.stateWaiters.clear();
    for (const waiter of waiters) waiter();
  }

  private waitStateChange(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const waiter = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.stateWaiters.delete(waiter);
        resolve();
      }, timeoutMs);
      this.stateWaiters.add(waiter);
    });
  }

  private async waitForOpen(
    timeoutMs: number,
  ): Promise<'open' | 'timeout' | 'closed'> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (this.ws?.readyState === WebSocket.OPEN) return 'open';
      if (!this.ws || this.ws.readyState === WebSocket.CLOSED
        || this.ws.readyState === WebSocket.CLOSING) {
        return 'closed';
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) return 'timeout';
      await this.waitStateChange(remaining);
    }
  }

  /**
   * Espera a estar dentro de la sala (WS abierto + join aceptado), no
   * solo a que el WS abra: mandar una jugada antes de re-entrar tras una
   * reconexión haría que el servidor la rechazara.
   */
  private async waitForReady(
    timeoutMs: number,
  ): Promise<'ready' | 'timeout' | 'unavailable'> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (this.ready && this.ws?.readyState === WebSocket.OPEN) {
        return 'ready';
      }
      const inFlight = this.joining
        || this.reconnectTimer !== null
        || this.ws?.readyState === WebSocket.CONNECTING
        || (this.ws?.readyState === WebSocket.OPEN && this.lastJoin !== null);
      if (!inFlight) return 'unavailable';
      const remaining = deadline - Date.now();
      if (remaining <= 0) return 'timeout';
      await this.waitStateChange(remaining);
    }
  }
}
