// Proyecciones seguras de sala/partida para las respuestas HTTP.
// Criterio único (extraído de api/game.js y compartido con api/rooms/*):
// los clientes NUNCA reciben las manos ajenas ni el mazo restante; solo
// información pública (topCard, tamaños, turno, UNO pendiente). Cada jugador
// recibe SU mano propia vía `myHand` en la respuesta de state/poll/start/join.
// Quien muta (start, join) debe responder con esta misma proyección: una
// respuesta "de éxito" que traiga las manos crudas de todos fuga la partida
// entera a quien apenas está entrando (o la acaba de entrar).

// Jugadores seguros: datos públicos + handSize. La mano de cada jugador viaja
// solo en `myHand` (la suya propia) en la respuesta de state/poll/start/join.
function buildSafePlayers(players) {
  return (players || []).map((p) => ({
    playerId: p.playerId,
    username: p.username,
    isCreator: p.isCreator,
    handSize: (p.hand || []).length,
    hasUnoDeclared: p.hasUnoDeclared,
    reaction: p.reaction,
  }));
}

const { getActiveColor } = require("./rules");

// gameState seguro: sin `players` (manos de todos) ni `deck` (mazo restante).
// Incluye `activeColor`: el color vigente (el de la carta superior, o el
// elegido tras un comodín) para que el cliente pinte el círculo de color sin
// deducirlo. `events` es opcional y solo se usa como respaldo para salas
// antiguas sin el campo persistido (último evento colorChosen).
function buildSafeGameState(gameState, events) {
  if (!gameState) return null;
  return {
    currentPlayerId: gameState.currentPlayerId,
    direction: gameState.direction,
    topCard: gameState.topCard,
    activeColor: getActiveColor(gameState, events),
    deckSize: gameState.deck.length,
    discardPileSize: gameState.discardPile.length,
    unoRequired: gameState.unoRequired,
    drawPenalty: gameState.drawPenalty,
    winnerId: gameState.winnerId,
  };
}

// Eventos seguros para poll: el evento cardDrawn NO debe revelar qué carta se
// robó (información oculta: solo quien roba la conoce). Se conserva el aviso
// público de "X robó una carta" con drawnCard: null. El resto de payloads es
// público por naturaleza (carta jugada -> descarte visible, color elegido,
// turno, penalidad).
function buildSafeEvents(events) {
  return (events || []).map((e) => {
    if (e && e.type === "cardDrawn" && e.payload && e.payload.drawnCard) {
      return { ...e, payload: { ...e.payload, drawnCard: null } };
    }
    return e;
  });
}

module.exports = { buildSafePlayers, buildSafeGameState, buildSafeEvents };
