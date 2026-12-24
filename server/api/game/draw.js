// Robar una carta en una partida de UNO y registrar evento
// POST /api/game/draw  body: { roomId: string, playerId: string }
const { getRoom, setRoom } = require("../../../shared/game-state");
const { validateDrawCard, applyDrawCard } = require("../../../shared/rules");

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

  if (room.status !== "playing") {
    res.status(400).json({ ok: false, error: "La partida no está en curso" });
    return;
  }

  const player = room.players.find((p) => p.playerId === playerId);
  if (!player) {
    res.status(403).json({ ok: false, error: "No eres parte de esta sala" });
    return;
  }

  if (room.gameState.currentPlayerId !== playerId) {
    res.status(403).json({ ok: false, error: "No es tu turno" });
    return;
  }

  const validation = validateDrawCard(room, playerId);
  if (!validation.valid) {
    res.status(400).json({ ok: false, error: validation.error });
    return;
  }

  const { room: updatedRoom, drawnCard } = applyDrawCard(room, playerId);

  const roomWithEvent = addEvent(updatedRoom, "cardDrawn", playerId, {
    drawnCard: drawnCard ? { id: drawnCard.id, color: drawnCard.color, value: drawnCard.value } : null,
    drawPenalty: updatedRoom.gameState.drawPenalty,
  });

  await setRoom(roomId, roomWithEvent);

  res.status(200).json({
    ok: true,
    roomId,
    drawnCard: drawnCard ? { id: drawnCard.id, color: drawnCard.color, value: drawnCard.value } : null,
    drawPenalty: updatedRoom.gameState.drawPenalty,
    message: drawnCard ? "Carta robada" : "No se pudo robar",
  });
};
