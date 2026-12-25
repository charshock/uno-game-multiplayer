// Reglas del juego UNO
// Basado en UNO-EspecificacionTecnica.md de Rhea (Analista de Sistemas, Learneed)
// Convertido de rules.ts a reglas puras de JavaScript para runtime Node.js en Vercel.
//
// 2026-12-25: ELIMINADO el shared/rules.ts legacy. Convivía con este archivo
// bajo el MISMO basename y el build TS-first de Vercel (esbuild) resolvía
// require("./rules") al .ts: producción corría las reglas viejas (sin
// getActiveColor -> 500 en start/state tras 79e65cd) mientras los tests
// locales (Node resuelve .js) pasaban. Un fuzz diferencial de 1427 checks
// verificó que este archivo es conductualmente idéntico al legacy en todas
// las funciones no cambiadas. El test 16 de test-api-flow.js vigila que no
// vuelvan a aparecer pares .ts/.js con el mismo nombre.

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

// ¿El jugador tiene ALGUNA jugada legal con su mano actual? Regla clásica:
// mismo color, mismo número/símbolo, o un comodín (siempre jugable).
// activeColor es el color vigente cuando la carta superior es un comodín.
function hasPlayableCard(hand, topCard, activeColor) {
  if (!topCard) return false;
  return (hand || []).some((card) => isPlayable(card, topCard, activeColor));
}

// Color activo de la partida: el color de la carta superior si no es un
// comodín; si la superior es un comodín, el color elegido (campo persistido
// `activeColor` en gameState, o el último evento colorChosen para salas
// creadas antes de que existiera el campo). null si no se puede determinar.
function getActiveColor(gameState, events) {
  if (!gameState || !gameState.topCard) return null;
  const top = gameState.topCard;
  if (top.color && top.color !== "wild") return top.color;
  if (gameState.activeColor && gameState.activeColor !== "wild") {
    return gameState.activeColor;
  }
  const list = Array.isArray(events) ? events : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (e && e.type === "colorChosen" && e.payload && e.payload.color) {
      return e.payload.color;
    }
  }
  return null;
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
    activeColor: topCard.color,
    drewThisTurn: false,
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

// Regla de robo clásica de UNO:
// - Con penalidad +2/+4 pendiente (drawPenalty > 0) el robo es FORZOSO y
//   siempre permitido (aunque el jugador tenga cartas jugables): se roba una
//   carta por llamada y drawPenalty decrece.
// - Sin penalidad: el jugador SOLO puede robar 1 carta si NO tiene ninguna
//   jugada legal (ni color, ni número/símbolo compatible, ni comodín: un
//   comodín en mano siempre es jugable). Si puede tirar, no roba.
// - Tras un robo libre, no puede robar otra vez en el mismo turno (a menos
//   que la carta robada sea jugable y la juegue): debe pasar el turno.
function validateDrawCard(room, playerId) {
  const gameState = room.gameState;
  if (!gameState) return { valid: false, error: "No hay partida en curso" };

  if (gameState.currentPlayerId !== playerId) {
    return { valid: false, error: "No es tu turno" };
  }

  if (gameState.drawPenalty > 0) {
    return { valid: true };
  }

  if (gameState.drewThisTurn) {
    return {
      valid: false,
      error: "Ya robaste una carta este turno; jugá la carta robada si podés o pasá el turno",
    };
  }

  const player = room.players.find((p) => p.playerId === playerId);
  if (!player) return { valid: false, error: "Jugador no encontrado" };

  const activeColor = getActiveColor(gameState, room.events);
  if (hasPlayableCard(player.hand, gameState.topCard, activeColor)) {
    return {
      valid: false,
      error: "No puedes robar: tienes una carta jugable en la mano",
    };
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
      // Color vigente tras la jugada: el de la carta nueva (si era comodín,
      // ya viene con el color elegido) y el robo libre del turno termina.
      activeColor: topCard.color,
      drewThisTurn: false,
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

  // Robo libre (regla clásica): sin penalidad y sin jugada legal en la mano
  // (condición ya validada en validateDrawCard). Roba 1 carta y marca
  // drewThisTurn para evitar robos en cadena: si la carta robada no es
  // jugable, el turno se pasa con /turn.
  drawnCard = gameState.deck[0];
  if (drawnCard) {
    const newDeck = gameState.deck.slice(1);
    const newPlayer = {
      ...player,
      hand: [...player.hand, { ...drawnCard, ownerId: playerId }],
    };
    const newPlayers = [...room.players];
    newPlayers[playerIndex] = newPlayer;

    const newRoom = {
      ...room,
      players: newPlayers,
      gameState: {
        ...gameState,
        players: newPlayers,
        deck: newDeck,
        drewThisTurn: true,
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
      drewThisTurn: false,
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
      activeColor: color,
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
      // El robo libre del turno anterior no limita al siguiente jugador.
      drewThisTurn: false,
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
  hasPlayableCard,
  getActiveColor,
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
