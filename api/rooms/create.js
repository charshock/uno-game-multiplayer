// Crear una sala de UNO: genera código de sala y estado inicial en Upstash Redis
// POST /api/rooms/create  body: { username: string }
// El servidor genera roomId y creatorId; el cliente no debe proveerlos.
const { setRoom } = require("../../shared/game-state");
const { parseRequestBody } = require("../../shared/parse-body");
const { withErrorHandling } = require("../../shared/with-error-handling");
const { resolveUsername } = require("../../shared/username");
const { respondStorageUnavailable } = require("../../shared/respond-room-not-found");
const { isValidOpaqueId } = require("../../shared/opaque-id");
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

  const { username, clientId: providedClientId } = body;

  // clientId opcional del dispositivo (mismo criterio de validación que join).
  // Si viene, se guarda en el creador: así el join-idempotente puede
  // reconocerlo por clientId aunque el cliente pierda el playerId (recarga,
  // URL sin parámetros). Sin esto, un re-join del propio creador cae en la
  // ruta de jugador nuevo y choca con su PROPIO nombre ("Ese nombre de
  // usuario ya está en la sala") aunque sea la única persona en la sala.
  if (providedClientId !== undefined && providedClientId !== null && !isValidOpaqueId(providedClientId)) {
    res.status(400).json({ ok: false, error: "clientId inválido" });
    return;
  }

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
  if (isValidOpaqueId(providedClientId)) {
    creator.clientId = providedClientId;
  }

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

  // FAIL-LOUD EN ESCRITOR: setRoom reintentó Redis internamente (3 reintentos,
  // backoff 200/400/800ms). Si igualmente no pudo escribir, la sala NO existe
  // en el almacenamiento compartido (no se aceptó en memoria: sería una sala
  // fantasma invisible para los demás contenedores). Responder 201 acá sería
  // mentir: el creador vería "Sala creada" y luego un 404 al entrar al juego.
  const write = await setRoom(roomId, room);
  if (!write || write.ok !== true) {
    respondStorageUnavailable(
      res,
      "No pudimos crear la sala: el almacenamiento compartido está temporalmente no disponible. Reintentá en unos segundos."
    );
    return;
  }

  return res.status(201).json({
    ok: true,
    roomId,
    playerId: creatorId,
    username: cleanUsername,
    message: "Sala creada",
  });
});
