// Unirse a una sala de UNO: valida código, agrega jugador, guarda en Upstash Redis
// POST /api/rooms/join  body: { roomId: string, username?: string, playerId?: string, clientId?: string }
// El servidor genera playerId para joins nuevos. IDEMPOTENCIA: si el cliente
// reenvía el join con un playerId (o clientId) que ya está en la sala, se
// responde 200 con el estado actual en vez de crear un jugador duplicado o
// rechazar con "sala llena". Esto cubre:
//   - dobles disparos del cliente (reintentos en paralelo/secuencia),
//   - reconexión desde otro dispositivo con la misma sesión guardada,
//   - reentrada de un jugador fantasma cuando el límite se alcanzó por él.
// clientId es un token estable que el cliente puede generar por dispositivo;
// permite que un double-fire sin playerId aún conocer su jugador.
const { getRoom, setRoom, isRoomStale } = require("../../shared/game-state");
const { parseRequestBody } = require("../../shared/parse-body");
const { withErrorHandling } = require("../../shared/with-error-handling");
const { resolveUsername, generateDefaultUsername } = require("../../shared/username");
const { respondRoomNotFound, respondStorageUnavailable } = require("../../shared/respond-room-not-found");
const { buildSafePlayers } = require("../../shared/safe-projections");
const MAX_PLAYERS = 4;

function generatePlayerId() {
  return `p-${Math.random().toString(36).slice(2, 15)}`;
}

// Validación de identificadores opacos proveídos por el cliente (playerId /
// clientId): string razonable, sin espacios ni caracteres de control. No se
// exige el formato interno "p-..." (los clientes pueden mandar sus propios
// tokens de reintento), solo que sean seguros de almacenar y comparar.
function isValidOpaqueId(value) {
  return (
    typeof value === "string" &&
    value.length >= 3 &&
    value.length <= 64 &&
    /^[\w-]+$/.test(value)
  );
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

  const { roomId, username, playerId: providedPlayerId, clientId: providedClientId } = body;

  if (!roomId || typeof roomId !== "string") {
    res.status(400).json({ ok: false, error: "roomId requerido" });
    return;
  }

  // Identificadores de idempotencia (opcionales): si vienen, deben ser válidos.
  if (providedPlayerId !== undefined && providedPlayerId !== null && !isValidOpaqueId(providedPlayerId)) {
    res.status(400).json({ ok: false, error: "playerId inválido" });
    return;
  }
  if (providedClientId !== undefined && providedClientId !== null && !isValidOpaqueId(providedClientId)) {
    res.status(400).json({ ok: false, error: "clientId inválido" });
    return;
  }

  const room = await getRoom(roomId);
  if (!room) {
    // 503 retryable si el almacenamiento está degradado; 404 notFound solo
    // con Redis sano. Join idempotente no puede reentrar en una sala que
    // este contenedor no puede ver: mejor retry que abandono.
    respondRoomNotFound(res);
    return;
  }

  // ---- Reentrada idempotente: jugador ya presente en la sala ----
  // Se busca por playerId o por clientId (token estable del dispositivo).
  // Aplica en cualquier estado (waiting o playing) y aun con la sala llena:
  // es el MISMO jugador, no uno nuevo. Responde 200 con el estado actual.
  const existingPlayer = room.players.find(
    (p) =>
      (providedPlayerId && p.playerId === providedPlayerId) ||
      (providedClientId && p.clientId === providedClientId)
  );
  if (existingPlayer) {
    const roomWithActivity = { ...room, lastActivityAt: Date.now() };
    // Best-effort: esta escritura SOLO refresca lastActivityAt. La sala ya
    // existe en el almacenamiento compartido (la acabamos de leer de ahí), así
    // que si el refresco falla la reentrada sigue siendo veraz: el jugador SÍ
    // está en la sala y su estado se sirve igual. No se aplica fail-loud acá.
    await setRoom(roomId, roomWithActivity);
    // Seguridad: la reentrada puede ocurrir con la sala EN JUEGO, así que con
    // la MISMA proyección segura que state/poll (shared/safe-projections):
    // players sin manos (solo handSize) y `myHand` con la mano PROPIA del
    // reentrante (legítimo: es su información; en waiting está vacía, en
    // playing es su mano real y deja al join-resume como punto de reentrada
    // completo, igual que state).
    res.status(200).json({
      ok: true,
      roomId,
      playerId: existingPlayer.playerId,
      username: existingPlayer.username,
      isCreator: existingPlayer.isCreator,
      status: room.status,
      players: buildSafePlayers(room.players),
      myHand: existingPlayer.hand || [],
      resumed: true,
      message: "Ya formabas parte de la sala",
    });
    return;
  }

  // ---- Join nuevo: a partir de acá se exige username/sala disponible ----
  // Nombre opcional: si falta se autogenera; si viene se valida (longitud/caracteres).
  const resolved = resolveUsername(username);
  if (!resolved.ok) {
    res.status(400).json({ ok: false, error: resolved.error });
    return;
  }
  let cleanUsername = resolved.username;

  if (room.status === "playing") {
    // Partida en curso: los jugadores existentes reentran por la ruta de arriba;
    // los nuevos no entran a mitad de partida.
    const error = isRoomStale(room)
      ? "La partida quedó sin actividad; el creador puede reiniciarla"
      : "La partida ya está en curso";
    res.status(400).json({ ok: false, error });
    return;
  }

  if (room.status !== "waiting") {
    res.status(400).json({ ok: false, error: "La partida ya terminó" });
    return;
  }

  if (room.players.length >= MAX_PLAYERS) {
    res.status(400).json({ ok: false, error: "La sala está llena" });
    return;
  }

  // Colisión de nombres: si el nombre se autogeneró y ya existe en la sala,
  // reintentar con otro aleatorio. Si fue proporcionado por el usuario y ya
  // existe, devolver error (no pisar la elección del usuario).
  let collisionAttempts = 0;
  while (room.players.some((p) => p.username.toLowerCase() === cleanUsername.toLowerCase())) {
    if (!resolved.autogenerated || collisionAttempts >= 5) {
      res.status(400).json({ ok: false, error: "Ese nombre de usuario ya está en la sala" });
      return;
    }
    cleanUsername = generateDefaultUsername();
    collisionAttempts++;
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
  // clientId opcional: token estable del dispositivo para que reintentos
  // futuros de ESTE join encuentren al jugador (idempotencia ante double-fire).
  if (isValidOpaqueId(providedClientId)) {
    newPlayer.clientId = providedClientId;
  }

  const updatedRoom = {
    ...room,
    lastActivityAt: Date.now(),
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

  // FAIL-LOUD EN ESCRITOR: si la escritura no llegó al almacenamiento
  // compartido (Redis caído tras los reintentos internos), el jugador NO
  // quedó en la sala. Responder 200 acá crearía un jugador fantasma: creería
  // que unió y el state/juego lo seguiría sin ver.
  const write = await setRoom(roomId, updatedRoom);
  if (!write || write.ok !== true) {
    respondStorageUnavailable(
      res,
      "No pudimos unirte a la sala: el almacenamiento compartido está temporalmente no disponible. Reintentá."
    );
    return;
  }

  // Proyección segura (mismo criterio que state/poll/start): players con
  // handSize, nunca las manos. En una sala "waiting" las manos están vacías
  // (se reparten al iniciar), pero se saneara igual por defense in depth:
  // si algún día se permite entrar con la sala en otro estado, la fuga ya
  // está cerrada. `myHand` del que recién llega (vacío en waiting).
  // (Defense in depth: hoy solo se puede entrar en "waiting", sin manos.)
  res.status(200).json({
    ok: true,
    roomId,
    playerId,
    username: cleanUsername,
    players: buildSafePlayers(updatedRoom.players),
    myHand: newPlayer.hand || [],
    status: updatedRoom.status,
    resumed: false,
    message: "Unido a la sala",
  });
});
