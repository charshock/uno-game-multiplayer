// Almacenamiento compartido de estado de salas y partidas
// En producción (Vercel) usar Upstash Redis; en desarrollo usa memoria.
// Este módulo es importado por las API de juego y salas.

const { v4: uuidv4 } = require("uuid");

let rooms;
let useRedis = false;

try {
  const { Redis } = require("@upstash/redis");
  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (redisUrl && redisToken) {
    const redis = new Redis({
      url: redisUrl,
      token: redisToken,
    });
    useRedis = true;
  }
} catch {
  // Redis no disponible en este entorno, usar memoria
}

if (!useRedis) {
  rooms = new Map();
}

module.exports = {
  rooms,
  useRedis,
  uuidv4,
  async getRoom(roomId) {
    if (useRedis) {
      const data = await redis.get(`room:${roomId}`);
      return data ? JSON.parse(data) : null;
    }
    return rooms.get(roomId) || null;
  },
  async setRoom(roomId, room, ttlMs = 30 * 60 * 1000) {
    if (useRedis) {
      await redis.set(`room:${roomId}`, JSON.stringify(room), { ex: Math.ceil(ttlMs / 1000) });
      return;
    }
    rooms.set(roomId, room);
  },
  async deleteRoom(roomId) {
    if (useRedis) {
      await redis.del(`room:${roomId}`);
      return;
    }
    rooms.delete(roomId);
  },
};
