// Almacenamiento compartido de estado de salas y partidas.
// En producción (Vercel) usa Upstash Redis; si Redis falla o las credenciales
// son inválidas, degrada a almacenamiento en memoria SIN lanzar errores.
// Este módulo es importado por las API de juego y salas.
//
// Diseño de resiliencia:
//   - `redis` se declara fuera del bloque try para que sea accesible en los métodos.
//   - Cada operación Redis va envuelta en try/catch. Ante un error se activa un
//     cooldown ADAPTATIVO: tras el primer fallo se reintenta a los 2s (un fallo
//     transitorio no ciega al contenedor por mucho tiempo); fallos consecutivos
//     escalan el backoff (2s, 4s, 8s...) hasta un máximo de 15s; cualquier éxito
//     reinicia el contador. Los contenedores de Vercel se reutilizan entre
//     invocaciones y el estado del módulo persiste, por eso el cooldown es
//     temporal y nunca permanente.
//   - Durante el cooldown las operaciones usan memoria por-contenedor. Como un
//     null ahí no prueba que la sala no exista, los handlers consultan
//     isStorageDegraded() y responden 503 retryable en vez de un 404 que miente.
//   - El último error de Redis se registra (sin el token) y se expone vía
//     getStorageStatus() para diagnosticar fallos reales desde /api/game/health.
//   - Ningún método lanza: siempre devuelven un valor o fallback, para que el
//     handler nunca vea una excepción de Redis y siempre responda JSON.
//
// IMPORTANTE sobre la API de @upstash/redis (verificado contra node_modules):
//   - `redis.get(key)` DESERIALIZA automáticamente la respuesta: si el valor
//     almacenado es JSON válido, devuelve un OBJETO (no un string). Por eso el
//     parseo aquí es tolerante: objeto -> usar directo; string -> JSON.parse.
//     Hacer JSON.parse() sobre el valor ya deserializado lanza SyntaxError
//     ("[object Object]" is not valid JSON): era la causa del 404 en producción.
//   - `redis.set(key, value, { ex: <number> })`: `ex` debe ser un número
//     (segundos). La serialización acepta strings; pasamos JSON.stringify(room).
//   - `redis.del(key)`: sin opciones. Correcto.

const { v4: uuidv4 } = require("uuid");

// `redis` y `rooms` se declaran a nivel de módulo (fuera del try) para que
// los métodos getRoom/setRoom/deleteRoom puedan accederlos.
let redis = null;
const rooms = new Map();
let useRedis = false;

// Cooldown adaptativo tras fallos de Redis:
//   - Primer fallo: reintento a los REDIS_RETRY_BASE_MS (2s). Un fallo único
//     y transitorio (red, cold start de Upstash, rate limit momentáneo) no
//     debe cegar al contenedor durante segundos largos.
//   - Fallos consecutivos: backoff exponencial (2s, 4s, 8s...) tope
//     REDIS_MAX_COOLDOWN_MS (15s). El cooldown largo es solo para fallos
//     sostenidos (DB caída, creds revocadas) y evita martillar Redis.
//   - Cualquier operación exitosa reinicia el contador a cero.
const REDIS_RETRY_BASE_MS = 2_000;
const REDIS_MAX_COOLDOWN_MS = 15_000;
// Compatibilidad: export viejo de 15s fijos; ahora es el tope del backoff.
const REDIS_COOLDOWN_MS = REDIS_MAX_COOLDOWN_MS;
let redisLastFailureAt = 0; // timestamp del último fallo (0 = nunca falló)
let redisConsecutiveFailures = 0; // fallos seguidos sin un éxito intermedio
let lastRedisError = null; // { operation, name, message, at, consecutiveFailures }

try {
  const { Redis } = require("@upstash/redis");
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (redisUrl && redisToken) {
    redis = new Redis({ url: redisUrl, token: redisToken });
    useRedis = true;
  }
} catch (e) {
  // @upstash/redis no instalado o error al construir el cliente; usar memoria.
  redis = null;
  useRedis = false;
}

// Cuánto tiempo esperar antes de reintentar Redis según los fallos consecutivos.
function currentCooldownMs() {
  if (redisConsecutiveFailures <= 0) return 0;
  const delay = REDIS_RETRY_BASE_MS * Math.pow(2, redisConsecutiveFailures - 1);
  return Math.min(delay, REDIS_MAX_COOLDOWN_MS);
}

// Redis solo se usa si está disponible Y ya pasó la ventana de reintento
// tras el último fallo (backoff adaptativo).
function redisAvailable() {
  if (!useRedis || redis === null) return false;
  return Date.now() - redisLastFailureAt >= currentCooldownMs();
}

// El almacenamiento está DEGRADADO cuando Redis está configurado pero en
// backoff tras un fallo: las operaciones caen a memoria por-contenedor y un
// "sala no encontrada" NO es confiable (la sala puede existir en Redis o en la
// memoria de otro contenedor). Los handlers usan esto para responder 503
// retryable en vez de un 404 que miente.
// El modo memoria pura (Redis sin configurar, p.ej. dev/tests) NO cuenta como
// degradado: ahí la memoria es el único almacenamiento y no hay backoff.
function isStorageDegraded() {
  if (!useRedis || redis === null) return false;
  return Date.now() - redisLastFailureAt < currentCooldownMs();
}

// Registra el error real de Redis (sin el token) y activa el backoff.
// Se loguea con nombre de operación, mensaje completo, contador de fallos
// consecutivos y espera hasta el próximo reintento (diagnóstico desde logs
// de Vercel y /api/game/health).
function markRedisFailure(operation, e) {
  redisLastFailureAt = Date.now();
  redisConsecutiveFailures++;
  const message = sanitizeError((e && e.message) || String(e));
  lastRedisError = {
    operation,
    name: (e && e.name) || "Error",
    message,
    at: new Date().toISOString(),
    consecutiveFailures: redisConsecutiveFailures,
  };
  console.error(
    `[game-state] Redis ${operation} falló (${lastRedisError.name}): ${message}. ` +
      `Fallo n°${redisConsecutiveFailures} consecutivo(s); reintento en ${currentCooldownMs() / 1000}s.`
  );
}

// Un éxito prueba que Redis respondió: reinicia el backoff.
function markRedisSuccess() {
  redisConsecutiveFailures = 0;
}

// Elimina el token de Upstash de cualquier mensaje de error, por seguridad.
function sanitizeError(text) {
  if (typeof text !== "string") return String(text);
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (token && text.includes(token)) {
    return text.split(token).join("[REDACTED]");
  }
  return text;
}

// ---- Sala muerta (partida atascada) ----
// Una sala en status "playing" sin actividad (mutaciones: join, start, play,
// draw, etc.) durante más de STALE_PLAYING_MS se considera ABANDONADA: el
// creador puede reiniciarla en vez de quedar bloqueado con "ya hay un juego
// corriendo". Las lecturas (state/poll) NO cuentan como actividad a propósito:
// evitarían la muerte de salas con una pestaña abierta y generaría escrituras
// innecesarias en Redis.
// Salas creadas antes de este cambio (sin lastActivityAt) caen en createdAt;
// si tampoco lo tienen, se consideran inmediatamente abandonadas (desbloquea
// salas atascadas ya en producción).
const STALE_PLAYING_MS = 15 * 60 * 1000; // 15 minutos sin actividad

function isRoomStale(room) {
  if (!room || room.status !== "playing") return false;
  const lastActivity = room.lastActivityAt || room.createdAt || 0;
  return Date.now() - lastActivity > STALE_PLAYING_MS;
}

// Convierte el valor devuelto por redis.get() en el objeto de sala.
// @upstash/redis auto-deserializa: el valor puede llegar ya como objeto (si se
// almacenó JSON válido) o como string. Si es un string corrupto, devuelve null
// SIN marcar Redis como caído (datos corruptos no son un fallo de conexión).
function parseRoomValue(data) {
  if (data === null || data === undefined) return null;
  if (typeof data === "object") return data; // ya deserializado por la librería
  if (typeof data === "string") {
    try {
      return JSON.parse(data);
    } catch {
      console.error(
        "[game-state] Valor de sala corrupto en Redis (no es JSON válido); se ignora."
      );
      return null;
    }
  }
  return null;
}

// Diagnóstico del estado del almacenamiento. Expone si Redis está configurado,
// si es alcanzable (round-trip real de lectura Y escritura), si el fallback a
// memoria está activo y cuál fue el último error real. No expone el token.
// Se usa desde el endpoint /api/game/health para investigar fallos en producción.
async function getStorageStatus() {
  const status = {
    configured: useRedis && redis !== null, // hay env vars y cliente creado
    reachable: null, // resultado de la operación de prueba
    usingFallback: false, // el fallback a memoria está activo ahora
    // Estado capturado ANTES del probe (el probe exitoso reinicia el backoff):
    inCooldown: isStorageDegraded(), // Redis en pausa tras un fallo
    cooldownRemainingMs: Math.max(
      0,
      redisLastFailureAt + currentCooldownMs() - Date.now()
    ),
    consecutiveFailures: redisConsecutiveFailures,
    lastError: lastRedisError, // último fallo REAL de Redis (sin token)
    error: null,
  };

  if (!useRedis || redis === null) {
    status.reachable = false;
    status.usingFallback = true;
    status.error =
      "Redis no configurado: faltan UPSTASH_REDIS_REST_URL y/o UPSTASH_REDIS_REST_TOKEN";
    return status;
  }

  try {
    // Round-trip completo (escribe + lee + borra) para probar lectura Y escritura.
    // Un chequeo de solo lectura NO detecta fallos del lado escritura/parseo.
    const probeKey = "__uno_healthcheck__";
    const probeValue = JSON.stringify({ ok: true, at: Date.now() });
    await redis.set(probeKey, probeValue, { ex: 60 });
    const readBack = await redis.get(probeKey);
    await redis.del(probeKey);
    markRedisSuccess(); // Redis respondió: backoff reiniciado
    status.reachable = true;
    status.usingFallback = !redisAvailable();
    if (status.inCooldown) {
      status.error =
        `Redis alcanzable, pero hubo fallos recientes en este contenedor ` +
        `(se usa memoria ${Math.ceil(status.cooldownRemainingMs / 1000)}s más). ` +
        `Último error: ${lastRedisError ? `${lastRedisError.operation}: ${lastRedisError.message}` : "desconocido"}`;
    } else if (readBack === null || readBack === undefined) {
      // Escritura y lectura funcionaron pero el valor no volvió: raro, avisar.
      status.error = "Redis respondió al round-trip pero la lectura volvió vacío";
    }
  } catch (e) {
    status.reachable = false;
    status.usingFallback = true;
    markRedisFailure("health", e);
    status.error = `Redis falló al contactar: ${sanitizeError((e && e.message) || String(e))}`;
  }

  return status;
}

module.exports = {
  rooms,
  // Nota: `useRedis` puede quedar desactualizado tras un fallo en runtime;
  // la lógica real usa redisAvailable(). Se exporta por compatibilidad.
  useRedis,
  uuidv4,
  getStorageStatus,
  isStorageDegraded,
  REDIS_COOLDOWN_MS,
  REDIS_RETRY_BASE_MS,
  REDIS_MAX_COOLDOWN_MS,
  STALE_PLAYING_MS,
  isRoomStale,

  async getRoom(roomId) {
    if (redisAvailable()) {
      try {
        const data = await redis.get(`room:${roomId}`);
        markRedisSuccess();
        return parseRoomValue(data);
      } catch (e) {
        markRedisFailure("getRoom", e);
        return rooms.get(roomId) || null;
      }
    }
    return rooms.get(roomId) || null;
  },

  async setRoom(roomId, room, ttlMs = 30 * 60 * 1000) {
    if (redisAvailable()) {
      try {
        await redis.set(`room:${roomId}`, JSON.stringify(room), {
          ex: Math.ceil(ttlMs / 1000),
        });
        markRedisSuccess();
        return;
      } catch (e) {
        markRedisFailure("setRoom", e);
      }
    }
    rooms.set(roomId, room);
  },

  async deleteRoom(roomId) {
    if (redisAvailable()) {
      try {
        await redis.del(`room:${roomId}`);
        markRedisSuccess();
        return;
      } catch (e) {
        markRedisFailure("deleteRoom", e);
      }
    }
    rooms.delete(roomId);
  },
};
