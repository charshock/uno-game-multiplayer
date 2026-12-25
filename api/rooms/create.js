// Crear una sala de UNO: genera código de sala y estado inicial en Upstash Redis
// POST /api/rooms/create  body: { username: string }
// El servidor genera roomId y creatorId; el cliente no debe proveerlos.
const { setRoom } = require("../../shared/game-state");
const { parseRequestBody } = require("../../shared/parse-body");
const { withErrorHandling } = require("../../shared/with-error-handling");
const { resolveUsername } = require("../../shared/username");
const MAX_PLAYERS = 4;

function generateRoomCode() {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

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

  const { username } = body;

  // Nombre opcional: si falta se autogenera; si viene se valida (longitud/caracteres).
  const resolved = resolveUsername(username);
  if (!resolved.ok) {
    res.status(400).json({ ok: false, error: resolved.error });
    return;
  }
  const cleanUsername = resolved.username;

  let roomId;
  let attempts = 0;
  while (attempts < 10) {
    roomId = generateRoomCode();
    const existing = await (require("../../shared/game-state").getRoom)(roomId);
    if (!existing) break;
    attempts++;
  }
  if (attempts >= 10) {
    return res.status(500).json({ ok: false, error: "No se pudo generar un código de sala único" });
  }

  const creatorId = generatePlayerId();

  const creator = {
    playerId: creatorId,
    username: cleanUsername,
    isCreator: true,
    hand: [],
    hasUnoDeclared: false,
    reaction: "none",
  };

  const room = {
    roomId,
    creatorId,
    name: null,
    players: [creator],
    status: "waiting",
    createdAt: Date.now(),
    lastActivityAt: Date.now(),
    gameState: null,
    lastEventId: 0,
    events: [],
  };

  await setRoom(roomId, room);

  return res.status(201).json({
    ok: true,
    roomId,
    playerId: creatorId,
    username: cleanUsername,
    message: "Sala creada",
  });
});
