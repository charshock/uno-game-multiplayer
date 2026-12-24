// Jugar una carta en una partida de UNO y registrar evento
// POST /api/game/play  body: { roomId: string, playerId: string, cardId: string, chosenColor?: string }
const { getRoom, setRoom } = require("../../../shared/game-state");
const { validatePlayCard, applyCardPlay } = require("../../../shared/rules");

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

  const { roomId, playerId, cardId, chosenColor } = body;

  if (!roomId || typeof roomId !== "string") {
    res.status(400).json({ ok: false, error: "roomId requerido" });
    return;
  }

  if (!playerId || typeof playerId !== "string") {
    res.status(400).json({ ok: false, error: "playerId requerido" });
    return;
  }

  if (!cardId || typeof cardId !== "string") {
    res.status(400).json({ ok: false, error: "cardId requerido" });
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

  const validation = validatePlayCard(room, playerId, cardId, chosenColor);
  if (!validation.valid) {
    res.status(400).json({ ok: false, error: validation.error });
    return;
  }

  const { room: updatedRoom, penaltyCards, unoRequired } = applyCardPlay(
    room,
    playerId,
    cardId,
    chosenColor
  );

  const roomWithEvent = addEvent(updatedRoom, "cardPlayed", playerId, {
    cardId,
    chosenColor,
    penaltyCards,
    unoRequired,
    currentPlayerId: updatedRoom.gameState.currentPlayerId,
  });

  await setRoom(roomId, roomWithEvent);

  res.status(200).json({
    ok: true,
    roomId,
    currentPlayerId: updatedRoom.gameState.currentPlayerId,
    topCard: updatedRoom.gameState.topCard,
    penaltyCards,
    unoRequired,
    winnerId: updatedRoom.gameState.winnerId,
    message: "Carta jugada",
  });
};
