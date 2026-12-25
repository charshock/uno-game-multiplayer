// Almacenamiento compartido de estado de salas y partidas.
// En producción (Vercel) usa Upstash Redis; si Redis falla o las credenciales
// son inválidas, degrada a almacenamiento en memoria SIN lanzar errores.
// Este módulo es importado por las API de juego y salas.
//
// Diseño de resiliencia:
//   - `redis` se declara fuera del bloque try para que sea accesible en los métodos.
//   - Cada operación Redis va envuelta en try/catch. Ante un error se activa un
//     COOLDOWN temporal (no permanente): durante REDIS_COOLDOWN_MS las operaciones
//     usan memoria y luego se reintenta Redis automáticamente. Un fallo transitorio
//     ya no envenena al contenedor para siempre (los contenedores de Vercel se
//     reutilizan entre invocaciones y el estado del módulo persiste).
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

// Cooldown tras un fallo de Redis: durante este tiempo se usa memoria y luego
// se reintenta Redis (el fallo puede ser transitorio: red, rate limit, etc.).
const REDIS_COOLDOWN_MS = 15_000;
let redisDownUntil = 0; // timestamp hasta el cual Redis se considera caído
let lastRedisError = null; // { operation, name, message, at } del último fallo real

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

// Redis solo se usa si está disponible Y no está en cooldown tras un fallo.
function redisAvailable() {
  return useRedis && redis !== null && Date.now() >= redisDownUntil;
}

// Registra el error real de Redis (sin el token) y activa el cooldown.
// Se loguea con nombre de operación y mensaje completo para diagnóstico
// desde los logs de Vercel y desde /api/game/health.
function markRedisFailure(operation, e) {
  redisDownUntil = Date.now() + REDIS_COOLDOWN_MS;
  const message = sanitizeError((e && e.message) || String(e));
  lastRedisError = {
    operation,
    name: (e && e.name) || "Error",
    message,
    at: new Date().toISOString(),
  };
  console.error(
    `[game-state] Redis ${operation} falló (${lastRedisError.name}): ${message}. ` +
      `Fallback a memoria durante ${REDIS_COOLDOWN_MS / 1000}s.`
  );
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
    inCooldown: Date.now() < redisDownUntil, // Redis en pausa tras un fallo
    cooldownRemainingMs: Math.max(0, redisDownUntil - Date.now()),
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
  REDIS_COOLDOWN_MS,
  STALE_PLAYING_MS,
  isRoomStale,

  async getRoom(roomId) {
    if (redisAvailable()) {
      try {
        const data = await redis.get(`room:${roomId}`);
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
        return;
      } catch (e) {
        markRedisFailure("deleteRoom", e);
      }
    }
    rooms.delete(roomId);
  },
};
