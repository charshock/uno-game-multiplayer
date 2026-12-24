// Polling para actualizaciones de turno y eventos de sala en tiempo real
// GET /api/game/poll?roomId=...&playerId=...&lastEventId=...
// Devuelve eventos nuevos desde lastEventId, con long-polling de hasta 25 segundos
const { getRoom } = require("../../../shared/game-state");

const LONG_POLL_TIMEOUT_MS = 25000;
const POLL_INTERVAL_MS = 1000;

module.exports = async (req, res) => {
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  if (req.method !== "GET") {
    res.status(405).json({ ok: false, error: "Método no permitido" });
    return;
  }

  const { roomId, playerId, lastEventId } = req.query;

  if (!roomId || typeof roomId !== "string") {
    res.status(400).json({ ok: false, error: "roomId requerido" });
    return;
  }

  if (!playerId || typeof playerId !== "string") {
    res.status(400).json({ ok: false, error: "playerId requerido" });
    return;
  }

  const fromEventId = parseInt(lastEventId || "0", 10);
  if (isNaN(fromEventId) || fromEventId < 0) {
    res.status(400).json({ ok: false, error: "lastEventId inválido" });
    return;
  }

  const room = await getRoom(roomId);
  if (!room) {
    res.status(404).json({ ok: false, error: "Sala no encontrada" });
    return;
  }

  const player = room.players.find((p) => p.playerId === playerId);
  if (!player) {
    res.status(403).json({ ok: false, error: "No eres parte de esta sala" });
    return;
  }

  const events = room.events || [];
  const newEvents = events.filter((e) => e.id > fromEventId);

  if (newEvents.length > 0) {
    const maxEventId = Math.max(...newEvents.map((e) => e.id));
    return res.status(200).json({
      ok: true,
      roomId,
      lastEventId: maxEventId,
      events: newEvents,
      status: room.status,
      gameState: room.gameState,
      players: room.players,
    });
  }

  // Long-polling: esperar hasta LONG_POLL_TIMEOUT_MS por un evento nuevo
  const startTime = Date.now();
  const checkInterval = setInterval(async () => {
    const currentRoom = await getRoom(roomId);
    if (!currentRoom) {
      clearInterval(checkInterval);
      return res.status(404).json({ ok: false, error: "Sala no encontrada" });
    }

    const currentEvents = currentRoom.events || [];
    const latestEvents = currentEvents.filter((e) => e.id > fromEventId);

    if (latestEvents.length > 0) {
      clearInterval(checkInterval);
      const maxEventId = Math.max(...latestEvents.map((e) => e.id));
      return res.status(200).json({
        ok: true,
        roomId,
        lastEventId: maxEventId,
        events: latestEvents,
        status: currentRoom.status,
        gameState: currentRoom.gameState,
        players: currentRoom.players,
      });
    }

    if (Date.now() - startTime >= LONG_POLL_TIMEOUT_MS) {
      clearInterval(checkInterval);
      return res.status(204).end(); // Sin cambios, timeout de long-polling
    }
  }, POLL_INTERVAL_MS);
};
