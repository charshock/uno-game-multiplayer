// Reglas del juego UNO
// Basado en UNO-EspecificacionTecnica.md de Rhea (Analista de Sistemas, Learneed)
// Convertido de rules.ts a reglas puras de JavaScript para runtime Node.js en Vercel.

/* -------------------------------------------------------------
   1. Baraja
------------------------------------------------------------- */

const NUMBER_VALUES = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
const ACTION_VALUES = ["skip", "reverse", "draw2"];
const COLORS = ["red", "yellow", "green", "blue"];

const DECK_SIZE = 108;
const INITIAL_HAND_SIZE = 7;
const MAX_PLAYERS = 4;
const UNO_PENALTY_CARDS = 2;

function generateDeck() {
  const cards = [];
  let id = 0;

  for (const color of COLORS) {
    cards.push({ id: `c${id++}`, color, value: "0", ownerId: null });
    for (const value of NUMBER_VALUES.slice(1)) {
      cards.push({ id: `c${id++}`, color, value, ownerId: null });
      cards.push({ id: `c${id++}`, color, value, ownerId: null });
    }
    for (const value of ACTION_VALUES) {
      cards.push({ id: `c${id++}`, color, value, ownerId: null });
      cards.push({ id: `c${id++}`, color, value, ownerId: null });
    }
  }

  for (let i = 0; i < 4; i++) {
    cards.push({ id: `c${id++}`, color: "wild", value: "wild", ownerId: null });
    cards.push({ id: `c${id++}`, color: "wild", value: "wildDraw4", ownerId: null });
  }

  return cards;
}

function shuffle(array) {
  const result = array.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function drawInitialTopCard(deck) {
  let topCard = deck[0];
  let remainingDeck = deck.slice(1);

  while (topCard.value === "wild" || topCard.value === "wildDraw4") {
    remainingDeck = shuffle([...remainingDeck, topCard]);
    topCard = remainingDeck[0];
    remainingDeck = remainingDeck.slice(1);
  }

  return { topCard, remainingDeck };
}

/* -------------------------------------------------------------
   2. Reglas de jugada
------------------------------------------------------------- */

function isPlayable(card, topCard, chosenColor) {
  if (card.color === "wild") return true;
  if (topCard.color === "wild" && chosenColor) {
    return card.color === chosenColor || card.value === topCard.value || card.color === "wild";
  }
  return (
    card.color === topCard.color ||
    card.value === topCard.value ||
    card.color === "wild"
  );
}

function cardEffect(card) {
  switch (card.value) {
    case "skip": return "skip";
    case "reverse": return "reverse";
    case "draw2": return "draw2";
    case "wildDraw4": return "draw4";
    case "wild": return "wild";
    default: return "none";
  }
}

function nextPlayerIndex(currentIndex, direction, playerCount, skipCount = 1) {
  const step = direction === "clockwise" ? 1 : -1;
  return ((currentIndex + step * skipCount) % playerCount + playerCount) % playerCount;
}

/* -------------------------------------------------------------
   3. Estado de partida
------------------------------------------------------------- */

function createInitialGameState(players, deck) {
  const shuffledDeck = shuffle(deck);
  const { topCard, remainingDeck } = drawInitialTopCard(shuffledDeck);

  // Repartir desde remainingDeck (no shuffledDeck) para que la carta superior
  // del descarte no quede duplicada en la mano de un jugador.
  const playersWithHand = players.map((player, index) => ({
    ...player,
    hand: remainingDeck.slice(index * INITIAL_HAND_SIZE, (index + 1) * INITIAL_HAND_SIZE),
    hasUnoDeclared: false,
    reaction: "none",
  }));

  const finalDeck = remainingDeck.slice(players.length * INITIAL_HAND_SIZE);

  return {
    currentPlayerId: playersWithHand[0].playerId,
    direction: "clockwise",
    players: playersWithHand,
    topCard,
    deck: finalDeck,
    discardPile: [topCard],
    unoRequired: [],
    drawPenalty: 0,
    lastAction: null,
    winnerId: null,
  };
}

function getPlayerIndexById(players, playerId) {
  return players.findIndex((p) => p.playerId === playerId);
}

function hasOneCard(player) {
  return player.hand.length === 1;
}

function hasNoCards(player) {
  return player.hand.length === 0;
}

/* -------------------------------------------------------------
   4. Validaciones de acción
------------------------------------------------------------- */

function validatePlayCard(room, playerId, cardId, chosenColor) {
  const gameState = room.gameState;
  if (!gameState) return { valid: false, error: "No hay partida en curso" };

  if (gameState.currentPlayerId !== playerId) {
    return { valid: false, error: "No es tu turno" };
  }

  const player = room.players.find((p) => p.playerId === playerId);
  if (!player) return { valid: false, error: "Jugador no encontrado" };

  const card = player.hand.find((c) => c.id === cardId);
  if (!card) return { valid: false, error: "Carta no encontrada en tu mano" };

  if (gameState.drawPenalty > 0) {
    return { valid: false, error: "Debes robar las cartas de penalidad antes de jugar" };
  }

  const topCard = gameState.topCard;
  if (!isPlayable(card, topCard, chosenColor)) {
    return { valid: false, error: "Carta no jugable" };
  }

  if (card.value === "wild" || card.value === "wildDraw4") {
    if (!chosenColor || chosenColor === "wild") {
      return { valid: false, error: "Debes elegir un color" };
    }
  }

  return { valid: true };
}

function validateDrawCard(room, playerId) {
  const gameState = room.gameState;
  if (!gameState) return { valid: false, error: "No hay partida en curso" };

  if (gameState.currentPlayerId !== playerId) {
    return { valid: false, error: "No es tu turno" };
  }

  if (gameState.drawPenalty === 0) {
    return { valid: false, error: "No hay penalidad de robo activa" };
  }

  return { valid: true };
}

function validateDeclareUno(room, playerId) {
  const gameState = room.gameState;
  if (!gameState) return { valid: false, error: "No hay partida en curso" };

  const player = room.players.find((p) => p.playerId === playerId);
  if (!player) return { valid: false, error: "Jugador no encontrado" };

  if (!hasOneCard(player)) {
    return { valid: false, error: "Solo puedes declarar UNO con 1 carta" };
  }

  if (player.hasUnoDeclared) {
    return { valid: false, error: "Ya declaraste UNO" };
  }

  return { valid: true };
}

/* -------------------------------------------------------------
   5. Aplicación de efectos
------------------------------------------------------------- */

function applyCardPlay(room, playerId, cardId, chosenColor) {
  const gameState = room.gameState;
  const playerIndex = getPlayerIndexById(room.players, playerId);
  const player = room.players[playerIndex];
  const cardIndex = player.hand.findIndex((c) => c.id === cardId);
  const card = player.hand[cardIndex];

  const newHand = player.hand.filter((c) => c.id !== cardId);
  const newDiscardPile = [...gameState.discardPile, { ...card, ownerId: null }];
  const newDeck = gameState.deck;

  let drawPenalty = gameState.drawPenalty;
  let unoRequired = [...gameState.unoRequired];
  let direction = gameState.direction;

  const effect = cardEffect(card);

  if (effect === "draw2") drawPenalty += 2;
  if (effect === "draw4") drawPenalty += 4;

  if (effect === "reverse") {
    direction = direction === "clockwise" ? "counterclockwise" : "clockwise";
  }

  if (newHand.length === 1) {
    unoRequired.push(playerId);
  }

  let topCard;
  if (card.color === "wild" && chosenColor) {
    topCard = { ...card, color: chosenColor };
  } else {
    topCard = { ...card };
  }

  const newPlayer = {
    ...player,
    hand: newHand,
    hasUnoDeclared: false,
    reaction: "none",
  };

  const newPlayers = [...room.players];
  newPlayers[playerIndex] = newPlayer;

  const newRoom = {
    ...room,
    players: newPlayers,
    gameState: {
      ...gameState,
      players: newPlayers,
      currentPlayerId: nextPlayer(
        newPlayers,
        playerIndex,
        direction,
        effect === "skip" ? 2 : 1
      ),
      direction,
      topCard,
      deck: newDeck,
      discardPile: newDiscardPile,
      unoRequired,
      drawPenalty,
      lastAction: {
        playerId,
        cardId,
        timestamp: Date.now(),
        action: "play",
      },
    },
  };

  const winnerId = hasNoCards(newPlayer) ? newPlayer.playerId : null;
  if (winnerId) {
    newRoom.gameState.winnerId = winnerId;
    newRoom.status = "finished";
  }

  return { room: newRoom, penaltyCards: drawPenalty - gameState.drawPenalty, unoRequired };
}

function applyDrawCard(room, playerId) {
  const gameState = room.gameState;
  const playerIndex = getPlayerIndexById(room.players, playerId);
  const player = room.players[playerIndex];

  let drawPenalty = gameState.drawPenalty;
  let drawnCard = null;

  if (drawPenalty > 0) {
    drawnCard = gameState.deck[0];
    if (drawnCard) {
      const newDeck = gameState.deck.slice(1);
      const newPlayer = {
        ...player,
        hand: [...player.hand, { ...drawnCard, ownerId: playerId }],
      };
      const newPlayers = [...room.players];
      newPlayers[playerIndex] = newPlayer;

      drawPenalty--;
      const newRoom = {
        ...room,
        players: newPlayers,
        gameState: {
          ...gameState,
          players: newPlayers,
          deck: newDeck,
          drawPenalty,
          lastAction: {
            playerId,
            cardId: drawnCard.id,
            timestamp: Date.now(),
            action: "draw",
          },
        },
      };
      return { room: newRoom, drawnCard };
    }
  }

  return { room, drawnCard: null };
}

function applyDeclareUno(room, playerId) {
  const playerIndex = getPlayerIndexById(room.players, playerId);
  const newPlayers = [...room.players];
  newPlayers[playerIndex] = {
    ...newPlayers[playerIndex],
    hasUnoDeclared: true,
  };

  const gameState = room.gameState;
  const unoRequired = gameState.unoRequired.filter((id) => id !== playerId);

  return {
    ...room,
    players: newPlayers,
    gameState: {
      ...gameState,
      players: newPlayers,
      unoRequired,
      lastAction: {
        playerId,
        cardId: "",
        timestamp: Date.now(),
        action: "uno",
      },
    },
  };
}

function applyUnoPenalty(room, playerId) {
  const playerIndex = getPlayerIndexById(room.players, playerId);
  const deck = [...room.gameState.deck];
  const drawnCards = deck.splice(0, UNO_PENALTY_CARDS);

  const newPlayers = [...room.players];
  newPlayers[playerIndex] = {
    ...newPlayers[playerIndex],
    hand: [...newPlayers[playerIndex].hand, ...drawnCards.map((c) => ({ ...c, ownerId: playerId }))],
    hasUnoDeclared: false,
  };

  const gameState = room.gameState;
  const unoRequired = gameState.unoRequired.filter((id) => id !== playerId);

  return {
    ...room,
    players: newPlayers,
    gameState: {
      ...gameState,
      players: newPlayers,
      deck,
      unoRequired,
      drawPenalty: 0,
      lastAction: {
        playerId,
        cardId: "",
        timestamp: Date.now(),
        action: "penalty",
      },
    },
  };
}

function applyChooseColor(room, playerId, color) {
  const gameState = room.gameState;
  const topCard = { ...gameState.topCard, color };

  return {
    ...room,
    gameState: {
      ...gameState,
      topCard,
      lastAction: {
        playerId,
        cardId: gameState.topCard.id,
        timestamp: Date.now(),
        action: "play",
      },
    },
  };
}

/* -------------------------------------------------------------
   6. Turno siguiente
------------------------------------------------------------- */

function nextPlayer(players, currentIndex, direction, skipCount) {
  const index = nextPlayerIndex(currentIndex, direction, players.length, skipCount);
  return players[index].playerId;
}

function advanceTurn(room) {
  const gameState = room.gameState;
  const currentIndex = getPlayerIndexById(room.players, gameState.currentPlayerId);

  if (gameState.unoRequired.includes(gameState.currentPlayerId)) {
    return applyUnoPenalty(room, gameState.currentPlayerId);
  }

  let direction = gameState.direction;
  let skipCount = 1;

  const nextId = nextPlayer(room.players, currentIndex, direction, skipCount);

  return {
    ...room,
    gameState: {
      ...gameState,
      currentPlayerId: nextId,
      lastAction: {
        playerId: gameState.currentPlayerId,
        cardId: "",
        timestamp: Date.now(),
        action: "play",
      },
    },
  };
}

/* -------------------------------------------------------------
   7. Exportaciones CommonJS (los handlers de api/ usan require())
------------------------------------------------------------- */

module.exports = {
  DECK_SIZE,
  INITIAL_HAND_SIZE,
  MAX_PLAYERS,
  UNO_PENALTY_CARDS,
  generateDeck,
  shuffle,
  drawInitialTopCard,
  isPlayable,
  cardEffect,
  nextPlayerIndex,
  createInitialGameState,
  getPlayerIndexById,
  hasOneCard,
  hasNoCards,
  validatePlayCard,
  validateDrawCard,
  validateDeclareUno,
  applyCardPlay,
  applyDrawCard,
  applyDeclareUno,
  applyUnoPenalty,
  applyChooseColor,
  advanceTurn,
};
