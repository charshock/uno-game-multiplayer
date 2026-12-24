const { Redis } = require("@upstash/redis");

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

// Obtener una sala desde Redis
async function getRoom(roomId) {
  const raw = await redis.get(`room:${roomId}`);
  if (!raw) return null;
  return JSON.parse(raw);
}

// Guardar una sala en Redis
async function setRoom(roomId, room) {
  await redis.set(`room:${roomId}`, JSON.stringify(room));
}

module.exports = { getRoom, setRoom };
