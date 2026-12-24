// Elegir color tras jugar un comodín (wild o wildDraw4) y registrar evento
// POST /api/game/color  body: { roomId: string, playerId: string, color: string }
const { getRoom, setRoom } = require("../../../shared/game-state");
const { applyChooseColor } = require("../../../shared/rules");

const VALID_COLORS = ["red", "yellow", "green", "blue"];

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

  const { roomId, playerId, color } = body;

  if (!roomId || typeof roomId !== "string") {
    res.status(400).json({ ok: false, error: "roomId requerido" });
    return;
  }

  if (!playerId || typeof playerId !== "string") {
    res.status(400).json({ ok: false, error: "playerId requerido" });
    return;
  }

  if (!color || !VALID_COLORS.includes(color)) {
    res.status(400).json({ ok: false, error: "Color inválido. Usa: red, yellow, green o blue" });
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

  const topCard = room.gameState.topCard;
  if (topCard.color !== "wild") {
    res.status(400).json({ ok: false, error: "La carta en juego no es un comodín" });
    return;
  }

  const updatedRoom = applyChooseColor(room, playerId, color);
  const roomWithEvent = addEvent(updatedRoom, "colorChosen", playerId, { color });

  await setRoom(roomId, roomWithEvent);

  res.status(200).json({
    ok: true,
    roomId,
    topCard: updatedRoom.gameState.topCard,
    message: "Color elegido",
  });
};
