// Unirse a una sala de UNO: valida código, agrega jugador, guarda en Upstash Redis
// POST /api/rooms/join  body: { roomId: string, username: string }
// El servidor genera playerId; el cliente no debe proveerlo.
const { getRoom, setRoom } = require("../../shared/game-state");
const { parseRequestBody } = require("../../shared/parse-body");
const { withErrorHandling } = require("../../shared/with-error-handling");
const MAX_PLAYERS = 4;

function generatePlayerId() {
  return `p-${Math.random().toString(36).slice(2, 15)}`;
}

module.exports = withErrorHandling(async (req, res) => {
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
    body = await parseRequestBody(req);
  } catch {
    res.status(400).json({ ok: false, error: "Cuerpo inválido" });
    return;
  }

  const { roomId, username } = body;

  if (!roomId || typeof roomId !== "string") {
    res.status(400).json({ ok: false, error: "roomId requerido" });
    return;
  }

  if (!username || typeof username !== "string" || username.trim().length === 0) {
    res.status(400).json({ ok: false, error: "username requerido" });
    return;
  }

  const cleanUsername = username.trim();

  const room = await getRoom(roomId);
  if (!room) {
    res.status(404).json({ ok: false, error: "Sala no encontrada" });
    return;
  }

  if (room.status !== "waiting") {
    res.status(400).json({ ok: false, error: "La sala ya inició o terminó" });
    return;
  }

  if (room.players.length >= MAX_PLAYERS) {
    res.status(400).json({ ok: false, error: "La sala está llena" });
    return;
  }

  if (room.players.some((p) => p.username.toLowerCase() === cleanUsername.toLowerCase())) {
    res.status(400).json({ ok: false, error: "Ese nombre de usuario ya está en la sala" });
    return;
  }

  const playerId = generatePlayerId();
  const newPlayer = {
    playerId,
    username: cleanUsername,
    isCreator: false,
    hand: [],
    hasUnoDeclared: false,
    reaction: "none",
  };

  const updatedRoom = {
    ...room,
    players: [...room.players, newPlayer],
    events: [
      ...(room.events || []),
      {
        id: (room.lastEventId || 0) + 1,
        type: "playerJoined",
        roomId,
        playerId,
        timestamp: Date.now(),
        payload: { username: cleanUsername },
      },
    ],
    lastEventId: (room.lastEventId || 0) + 1,
  };

  await setRoom(roomId, updatedRoom);

  res.status(200).json({
    ok: true,
    roomId,
    playerId,
    username: cleanUsername,
    players: updatedRoom.players,
    message: "Unido a la sala",
  });
});
