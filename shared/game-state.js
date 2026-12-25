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

module.exports = {
  rooms,
  // Nota: `useRedis` puede quedar desactualizado tras un fallo en runtime;
  // la lógica real usa redisAvailable(). Se exporta por compatibilidad.
  useRedis,
  uuidv4,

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
