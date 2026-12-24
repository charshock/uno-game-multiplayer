// Reglas del juego UNO
// Basado en UNO-EspecificacionTecnica.md de Rhea (Analista de Sistemas, Learneed)
import type { Card, CardColor, CardValue, GameState, Player, Room } from "./types";

/* -------------------------------------------------------------
   1. Baraja
------------------------------------------------------------- */

const NUMBER_VALUES: CardValue[] = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
const ACTION_VALUES: CardValue[] = ["skip", "reverse", "draw2"];
const COLORS: CardColor[] = ["red", "yellow", "green", "blue"];

export const DECK_SIZE = 108;
export const INITIAL_HAND_SIZE = 7;
export const MAX_PLAYERS = 4;
export const UNO_PENALTY_CARDS = 2;

export function generateDeck(): Card[] {
  const cards: Card[] = [];
  let id = 0;

  // 19 cartas por color: un 0, dos de cada 1-9, dos de cada acción (skip, reverse, draw2)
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

  // 4 wild y 4 wildDraw4
  for (let i = 0; i < 4; i++) {
    cards.push({ id: `c${id++}`, color: "wild", value: "wild", ownerId: null });
    cards.push({ id: `c${id++}`, color: "wild", value: "wildDraw4", ownerId: null });
  }

  return cards;
}

export function shuffle<T>(array: T[]): T[] {
  const result = array.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function drawInitialTopCard(deck: Card[]): { topCard: Card; remainingDeck: Card[] } {
  let topCard = deck[0];
  let remainingDeck = deck.slice(1);

  // Si la carta inicial es wild o wildDraw4, se vuelve a barajar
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

export function isPlayable(card: Card, topCard: Card, chosenColor?: CardColor): boolean {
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

export function cardEffect(card: Card): "skip" | "reverse" | "draw2" | "draw4" | "none" | "wild" {
  switch (card.value) {
    case "skip": return "skip";
    case "reverse": return "reverse";
    case "draw2": return "draw2";
    case "wildDraw4": return "draw4";
    case "wild": return "wild";
    default: return "none";
  }
}

export function nextPlayerIndex(
  currentIndex: number,
  direction: GameDirection,
  playerCount: number,
  skipCount = 1
): number {
  const step = direction === "clockwise" ? 1 : -1;
  return ((currentIndex + step * skipCount) % playerCount + playerCount) % playerCount;
}

/* -------------------------------------------------------------
   3. Estado de partida
------------------------------------------------------------- */

export function createInitialGameState(players: Player[], deck: Card[]): GameState {
  const shuffledDeck = shuffle(deck);
  const { topCard, remainingDeck } = drawInitialTopCard(shuffledDeck);

  // Reparte 7 cartas a cada jugador
  const playersWithHand: Player[] = players.map((player, index) => ({
    ...player,
    hand: shuffledDeck.slice(index * INITIAL_HAND_SIZE, (index + 1) * INITIAL_HAND_SIZE),
    hasUnoDeclared: false,
    reaction: "none",
  }));

  // El mazo restante después de repartir y quitar la carta del descarte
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

export function getPlayerIndexById(players: Player[], playerId: string): number {
  return players.findIndex((p) => p.playerId === playerId);
}

export function hasOneCard(player: Player): boolean {
  return player.hand.length === 1;
}

export function hasNoCards(player: Player): boolean {
  return player.hand.length === 0;
}

/* -------------------------------------------------------------
   4. Validaciones de acción
------------------------------------------------------------- */

export function validatePlayCard(
  room: Room,
  playerId: string,
  cardId: string,
  chosenColor?: CardColor
): { valid: boolean; error?: string } {
  const gameState = room.gameState;
  if (!gameState) return { valid: false, error: "No hay partida en curso" };

  if (gameState.currentPlayerId !== playerId) {
    return { valid: false, error: "No es tu turno" };
  }

  const player = room.players.find((p) => p.playerId === playerId);
  if (!player) return { valid: false, error: "Jugador no encontrado" };

  const card = player.hand.find((c) => c.id === cardId);
  if (!card) return { valid: false, error: "Carta no encontrada en tu mano" };

  // Si hay penalidad de robo activa, el jugador debe robar primero
  if (gameState.drawPenalty > 0) {
    return { valid: false, error: "Debes robar las cartas de penalidad antes de jugar" };
  }

  const topCard = gameState.topCard;
  if (!isPlayable(card, topCard, chosenColor)) {
    return { valid: false, error: "Carta no jugable" };
  }

  // wild y wildDraw4 requieren color elegido
  if (card.value === "wild" || card.value === "wildDraw4") {
    if (!chosenColor || chosenColor === "wild") {
      return { valid: false, error: "Debes elegir un color" };
    }
  }

  return { valid: true };
}

export function validateDrawCard(room: Room, playerId: string): { valid: boolean; error?: string } {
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

export function validateDeclareUno(room: Room, playerId: string): { valid: boolean; error?: string } {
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

export function applyCardPlay(
  room: Room,
  playerId: string,
  cardId: string,
  chosenColor?: CardColor
): { room: Room; penaltyCards: number; unoRequired: string[] } {
  const gameState = room.gameState!;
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

  // Acumula penalidad de robo
  if (effect === "draw2") drawPenalty += 2;
  if (effect === "draw4") drawPenalty += 4;

  // Cambia dirección
  if (effect === "reverse") {
    direction = direction === "clockwise" ? "counterclockwise" : "clockwise";
  }

  // Uno requerido si se queda con 1 carta
  if (newHand.length === 1) {
    unoRequired.push(playerId);
  }

  // Elige color para wild
  let topCard: Card;
  if (card.color === "wild" && chosenColor) {
    topCard = { ...card, color: chosenColor };
  } else {
    topCard = { ...card };
  }

  const newPlayer: Player = {
    ...player,
    hand: newHand,
    hasUnoDeclared: false,
    reaction: "none",
  };

  const newPlayers = [...room.players];
  newPlayers[playerIndex] = newPlayer;

  const newRoom: Room = {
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

export function applyDrawCard(
  room: Room,
  playerId: string
): { room: Room; drawnCard: Card | null } {
  const gameState = room.gameState!;
  const playerIndex = getPlayerIndexById(room.players, playerId);
  const player = room.players[playerIndex];

  let drawPenalty = gameState.drawPenalty;
  let drawnCard: Card | null = null;

  if (drawPenalty > 0) {
    drawnCard = gameState.deck[0];
    if (drawnCard) {
      const newDeck = gameState.deck.slice(1);
      const newPlayer: Player = {
        ...player,
        hand: [...player.hand, { ...drawnCard, ownerId: playerId }],
      };
      const newPlayers = [...room.players];
      newPlayers[playerIndex] = newPlayer;

      drawPenalty--;
      const newRoom: Room = {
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

export function applyDeclareUno(room: Room, playerId: string): Room {
  const playerIndex = getPlayerIndexById(room.players, playerId);
  const newPlayers = [...room.players];
  newPlayers[playerIndex] = {
    ...newPlayers[playerIndex],
    hasUnoDeclared: true,
  };

  const gameState = room.gameState!;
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

export function applyUnoPenalty(room: Room, playerId: string): Room {
  const playerIndex = getPlayerIndexById(room.players, playerId);
  const deck = [...room.gameState!.deck];
  const drawnCards = deck.splice(0, UNO_PENALTY_CARDS);

  const newPlayers = [...room.players];
  newPlayers[playerIndex] = {
    ...newPlayers[playerIndex],
    hand: [...newPlayers[playerIndex].hand, ...drawnCards.map((c) => ({ ...c, ownerId: playerId }))],
    hasUnoDeclared: false,
  };

  const gameState = room.gameState!;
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

export function applyChooseColor(room: Room, playerId: string, color: CardColor): Room {
  const gameState = room.gameState!;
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

function nextPlayer(
  players: Player[],
  currentIndex: number,
  direction: GameDirection,
  skipCount: number
): string {
  const index = nextPlayerIndex(currentIndex, direction, players.length, skipCount);
  return players[index].playerId;
}

export function advanceTurn(room: Room): Room {
  const gameState = room.gameState!;
  const currentIndex = getPlayerIndexById(room.players, gameState.currentPlayerId);

  // Si hay UNO pendiente y el jugador no lo declaró, aplica penalidad
  if (gameState.unoRequired.includes(gameState.currentPlayerId)) {
    return applyUnoPenalty(room, gameState.currentPlayerId);
  }

  let direction = gameState.direction;
  let skipCount = 1;

  // Si hay drawPenalty acumulado, el siguiente jugador debe robar (no juega)
  // El turno avanza al siguiente pero con drawPenalty activo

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
