// Obtener el estado actual de una partida de UNO desde Upstash Redis
// GET /api/game/state?roomId=...&playerId=...
const { getRoom } = require("../../../shared/game-state");

module.exports = async (req, res) => {
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  if (req.method !== "GET") {
    res.status(405).json({ ok: false, error: "Método no permitido" });
    return;
  }

  const { roomId, playerId } = req.query;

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

  const player = room.players.find((p) => p.playerId === playerId);
  if (!player) {
    res.status(403).json({ ok: false, error: "No eres parte de esta sala" });
    return;
  }

  // Devolver estado sin revelar las cartas de otros jugadores
  const safePlayers = room.players.map((p) => ({
    playerId: p.playerId,
    username: p.username,
    isCreator: p.isCreator,
    handSize: p.hand.length,
    hasUnoDeclared: p.hasUnoDeclared,
    reaction: p.reaction,
  }));

  const safeState = room.gameState
    ? {
        currentPlayerId: room.gameState.currentPlayerId,
        direction: room.gameState.direction,
        topCard: room.gameState.topCard,
        deckSize: room.gameState.deck.length,
        discardPileSize: room.gameState.discardPile.length,
        unoRequired: room.gameState.unoRequired,
        drawPenalty: room.gameState.drawPenalty,
        winnerId: room.gameState.winnerId,
      }
    : null;

  res.status(200).json({
    ok: true,
    roomId,
    status: room.status,
    players: safePlayers,
    gameState: safeState,
    myHand: player.hand, // solo las cartas propias se revelan al jugador
    lastEventId: room.lastEventId || 0,
  });
};
