// Avanzar turno y registrar evento en la sala
// POST /api/game/turn  body: { roomId: string, playerId: string }
const { getRoom, setRoom } = require("../../../shared/game-state");
const { advanceTurn } = require("../../../shared/rules");

function addEvent(room, type, playerId, payload) {
  return {
    ...room,
    events: [
      ...(room.events || []),
      {
        id: (room.lastEventId || 0) + 1,
        type,
        roomId: room.roomId,
        playerId,
        timestamp: Date.now(),
        payload,
      },
    ],
    lastEventId: (room.lastEventId || 0) + 1,
  };
}

module.exports = async (req, res) => {
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Método no permitido" });
    return;
  }

  let body;
  try {
    body = JSON.parse(req.body || "{}");
  } catch {
    res.status(400).json({ ok: false, error: "Cuerpo inválido" });
    return;
  }

  const { roomId, playerId } = body;

  if (!roomId || typeof roomId !== "string") {
    res.status(400).json({ ok: false, error: "roomId requerido" });
    return;
  }

  if (!playerId || typeof playerId !== "string") {
    res.status(400).json({ ok: false, error: "playerId requerido" });
    return;
  }

  const room = await getRoom(roomId);
  if (!room) {
    res.status(404).json({ ok: false, error: "Sala no encontrada" });
    return;
  }

  if (!room.gameState) {
    res.status(400).json({ ok: false, error: "No hay partida en curso" });
    return;
  }

  const player = room.players.find((p) => p.playerId === playerId);
  if (!player) {
    res.status(403).json({ ok: false, error: "No eres parte de esta sala" });
    return;
  }

  const updatedRoom = advanceTurn(room);
  const roomWithEvent = addEvent(updatedRoom, "turnAdvanced", playerId, {
    currentPlayerId: updatedRoom.gameState.currentPlayerId,
  });

  await setRoom(roomId, roomWithEvent);

  res.status(200).json({
    ok: true,
    roomId,
    currentPlayerId: updatedRoom.gameState.currentPlayerId,
    message: "Turno avanzado",
  });
};
