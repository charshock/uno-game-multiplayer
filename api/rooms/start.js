// Iniciar una partida de UNO: solo el creador puede iniciar, valida estado waiting.
// SALA MUERTA: si la sala está "playing" pero lleva más de STALE_PLAYING_MS (15 min)
// sin actividad (nadie jugó/robó), el creador puede reiniciar la partida en vez de
// quedar bloqueado con "ya hay un juego corriendo" (jugar vs CPU abandonado,
// clientes que perdieron la sesión, etc.).
// POST /api/rooms/start  body: { roomId: string, playerId: string }
const { getRoom, setRoom, isRoomStale, STALE_PLAYING_MS } = require("../../shared/game-state");
const { generateDeck, shuffle, drawInitialTopCard, createInitialGameState } = require("../../shared/rules");
const { parseRequestBody } = require("../../shared/parse-body");
const { withErrorHandling } = require("../../shared/with-error-handling");
const { respondRoomNotFound, respondStorageUnavailable } = require("../../shared/respond-room-not-found");
const { buildSafePlayers, buildSafeGameState } = require("../../shared/safe-projections");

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
    // 503 retryable si el almacenamiento está degradado; 404 notFound solo
    // con Redis sano (el admin de una sala viva no debe recibir un 404).
    respondRoomNotFound(res);
    return;
  }

  // Solo el creador puede iniciar la partida
  if (room.creatorId !== playerId) {
    res.status(403).json({ ok: false, error: "Solo el creador de la sala puede iniciar la partida" });
    return;
  }

  // Una partida "playing" solo puede reiniciarse si está ABANDONADA (sala muerta:
  // más de STALE_PLAYING_MS sin actividad). El chequeo de creador ya pasó arriba.
  const isRestart = room.status === "playing";
  if (isRestart && !isRoomStale(room)) {
    res.status(400).json({
      ok: false,
      error: "La partida ya está en curso",
      stalePlayingMs: STALE_PLAYING_MS,
    });
    return;
  }
  if (!isRestart && room.status !== "waiting") {
    res.status(400).json({ ok: false, error: "La partida ya terminó" });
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
    lastActivityAt: Date.now(),
    // Sincronizar room.players con las manos generadas en gameState.players,
    // para que los endpoints de juego (state, play, draw, etc.) lean las manos correctas.
    players: gameState.players,
    gameState,
    events: [
      ...(room.events || []),
      {
        id: (room.lastEventId || 0) + 1,
        type: isRestart ? "gameRestarted" : "gameStarted",
        roomId,
        playerId,
        timestamp: Date.now(),
        payload: { currentPlayerId: gameState.currentPlayerId },
      },
    ],
    lastEventId: (room.lastEventId || 0) + 1,
  };

  // FAIL-LOUD EN ESCRITOR: si la escritura no llegó al almacenamiento
  // compartido (Redis caído tras los reintentos internos), la partida NO
  // empezó. Responder 200 acá crearía un estado fantasma: el creador vería
  // "partida iniciada" y todos los jugadores recibirían 404/503 al entrar.
  const write = await setRoom(roomId, updatedRoom);
  if (!write || write.ok !== true) {
    respondStorageUnavailable(
      res,
      "No pudimos iniciar la partida: el almacenamiento compartido está temporalmente no disponible. Reintentá."
    );
    return;
  }

  // RESPUESTA SANEA DA (misma proyección segura que state/poll): antes traía
  // el gameState CRUDO con las manos de TODOS los jugadores y el mazo
  // restante — quien inicia (o cualquier cliente) se llevaba la partida
  // entera. Ahora: gameState sin `players` ni `deck` (deckSize público),
  // players con handSize (nunca la mano) y `myHand` con la mano PROPIA del
  // creador (legítimo: es su información).
  const creator = updatedRoom.players.find((p) => p.playerId === playerId);
  res.status(200).json({
    ok: true,
    roomId,
    status: "playing",
    gameState: buildSafeGameState(updatedRoom.gameState, updatedRoom.events),
    players: buildSafePlayers(updatedRoom.players),
    myHand: (creator && creator.hand) || [],
    restarted: isRestart,
    message: isRestart
      ? "Partida reiniciada (la anterior quedó sin actividad)"
      : "Partida iniciada",
  });
});
