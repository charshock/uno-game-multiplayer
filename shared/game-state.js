// Almacenamiento compartido de estado de salas y partidas.
// En producción (Vercel) usa Upstash Redis; si Redis falla o las credenciales
// son inválidas, degrada a almacenamiento en memoria SIN lanzar errores.
// Este módulo es importado por las API de juego y salas.
//
// Diseño de resiliencia:
//   - `redis` se declara fuera del bloque try para que sea accesible en los métodos.
//   - Cada operación Redis va envuelta en try/catch; ante el primer error se marca
//     `redisBroken = true` y se usa memoria para el resto de la invocación.
//   - Ningún método lanza: siempre devuelven un valor o fallback, para que el
//     handler nunca vea una excepción de Redis y siempre responda JSON.

const { v4: uuidv4 } = require("uuid");

// `redis` y `rooms` se declaran a nivel de módulo (fuera del try) para que
// los métodos getRoom/setRoom/deleteRoom puedan accederlos.
let redis = null;
const rooms = new Map();
let useRedis = false;
let redisBroken = false;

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

// Redis solo se usa si está disponible Y no se ha roto en esta invocación.
function redisAvailable() {
  return useRedis && !redisBroken && redis !== null;
}

// Diagnóstico del estado del almacenamiento. Expone si Redis está configurado,
// si es alcanzable y si el fallback a memoria está activo. No expone el token.
// Se usa desde el endpoint /api/game/health para investigar el 404 de producción.
async function getStorageStatus() {
  const status = {
    configured: useRedis && redis !== null, // hay env vars y cliente creado
    reachable: null, // resultado de la operación de prueba
    usingFallback: false, // el fallback a memoria está activo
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
    // Operación de prueba sin efectos secundarios (clave inexistente -> null)
    await redis.get("__uno_healthcheck__");
    status.reachable = true;
    status.usingFallback = redisBroken;
    if (redisBroken) {
      status.error =
        "Redis alcanzable ahora, pero marcó fallos previos en esta invocación (se usó memoria)";
    }
  } catch (e) {
    status.reachable = false;
    status.usingFallback = true;
    status.error = `Redis falló al contactar: ${(e && e.message) || String(e)}`;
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

  async getRoom(roomId) {
    if (redisAvailable()) {
      try {
        const data = await redis.get(`room:${roomId}`);
        return data ? JSON.parse(data) : null;
      } catch (e) {
        redisBroken = true;
        console.error("[game-state] Redis getRoom falló, fallback a memoria:", e && e.message);
        return rooms.get(roomId) || null;
      }
    }
    return rooms.get(roomId) || null;
  },

  async setRoom(roomId, room, ttlMs = 30 * 60 * 1000) {
    if (redisAvailable()) {
      try {
        await redis.set(`room:${roomId}`, JSON.stringify(room), { ex: Math.ceil(ttlMs / 1000) });
        return;
      } catch (e) {
        redisBroken = true;
        console.error("[game-state] Redis setRoom falló, fallback a memoria:", e && e.message);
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
        redisBroken = true;
        console.error("[game-state] Redis deleteRoom falló:", e && e.message);
      }
    }
    rooms.delete(roomId);
  },
};
