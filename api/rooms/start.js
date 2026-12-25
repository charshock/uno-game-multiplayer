// Iniciar una partida de UNO: solo el creador puede iniciar, valida estado waiting
// POST /api/rooms/start  body: { roomId: string, playerId: string }
const { getRoom, setRoom } = require("../../shared/game-state");
const { generateDeck, shuffle, drawInitialTopCard, createInitialGameState } = require("../../shared/rules");
const { parseRequestBody } = require("../../shared/parse-body");
const { withErrorHandling } = require("../../shared/with-error-handling");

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

  // Solo el creador puede iniciar la partida
  if (room.creatorId !== playerId) {
    res.status(403).json({ ok: false, error: "Solo el creador de la sala puede iniciar la partida" });
    return;
  }

  if (room.status !== "waiting") {
    res.status(400).json({ ok: false, error: "La sala ya inició o terminó" });
    return;
  }

  if (room.players.length < 1) {
    res.status(400).json({ ok: false, error: "Se necesita al menos un jugador para iniciar" });
    return;
  }

  // Generar baraja y estado inicial de la partida
  const deck = generateDeck();
  const gameState = createInitialGameState(room.players, deck);

  const updatedRoom = {
    ...room,
    status: "playing",
    // Sincronizar room.players con las manos generadas en gameState.players,
    // para que los endpoints de juego (state, play, draw, etc.) lean las manos correctas.
    players: gameState.players,
    gameState,
    events: [
      ...(room.events || []),
      {
        id: (room.lastEventId || 0) + 1,
        type: "gameStarted",
        roomId,
        playerId,
        timestamp: Date.now(),
        payload: { currentPlayerId: gameState.currentPlayerId },
      },
    ],
    lastEventId: (room.lastEventId || 0) + 1,
  };

  await setRoom(roomId, updatedRoom);

  res.status(200).json({
    ok: true,
    roomId,
    status: "playing",
    gameState,
    players: updatedRoom.players,
    message: "Partida iniciada",
  });
});
