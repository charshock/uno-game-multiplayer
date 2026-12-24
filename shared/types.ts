// Tipos de datos del juego UNO multijugador
// Basado en UNO-EspecificacionTecnica.md de Rhea (Analista de Sistemas, Learneed)

export type CardColor = "red" | "yellow" | "green" | "blue" | "wild";
export type CardValue =
  | "0"
  | "1"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "skip"
  | "reverse"
  | "draw2"
  | "wild"
  | "wildDraw4";

export interface Card {
  id: string;
  color: CardColor;
  value: CardValue;
  ownerId: string | null; // jugador que la tiene, null si está en mazo o descarte
}

export type GameDirection = "clockwise" | "counterclockwise";

export type RoomStatus = "waiting" | "playing" | "finished";

export type ReactionType = "laugh" | "none";

export interface Player {
  playerId: string;
  username: string;
  isCreator: boolean;
  hand: Card[];
  hasUnoDeclared: boolean;
  reaction: ReactionType;
  joinedAt: number; // timestamp de unión a la sala
  sessionId?: string; // ID de sesión del jugador para validación de autenticación
}

export interface Room {
  roomId: string; // código de 6 caracteres alfanuméricos mayúsculas
  creatorId: string;
  name: string | null;
  players: Player[];
  status: RoomStatus;
  createdAt: number; // timestamp
  expiresAt: number; // timestamp de expiración de la sala (inactividad)
  gameState: GameState | null;
  rateLimit?: { roomCreationAttempts: number; resetAt: number }; // control de rate limiting por sala
}

export interface GameState {
  currentPlayerId: string;
  direction: GameDirection;
  players: Player[]; // jugadores con sus manos de cartas
  topCard: Card;
  deck: Card[];
  discardPile: Card[];
  unoRequired: string[]; // IDs de jugadores que deben declarar UNO
  drawPenalty: number; // cartas por robar por efecto acumulado
  lastAction: {
    playerId: string;
    cardId: string;
    timestamp: number;
    action: "play" | "draw" | "uno" | "penalty";
  } | null;
  winnerId: string | null;
}

export type RoomAction =
  | { type: "createRoom"; roomId: string; creatorId: string; username: string }
  | { type: "joinRoom"; roomId: string; playerId: string; username: string }
  | { type: "startGame"; roomId: string; creatorId: string }
  | { type: "playCard"; roomId: string; playerId: string; cardId: string }
  | { type: "drawCard"; roomId: string; playerId: string }
  | { type: "declareUno"; roomId: string; playerId: string }
  | { type: "unoPenalty"; roomId: string; playerId: string }
  | { type: "chooseColor"; roomId: string; playerId: string; color: CardColor }
  | { type: "reaction"; roomId: string; playerId: string; reaction: ReactionType };

export interface RoomEvent {
  type: "roomCreated" | "playerJoined" | "gameStarted" | "cardPlayed" | "cardDrawn" | "unoDeclared" | "unoPenalty" | "colorChosen" | "turnAdvanced" | "gameFinished" | "reaction";
  roomId: string;
  playerId?: string;
  timestamp: number;
  payload: unknown;
}

export interface ValidationError {
  code: string;
  message: string;
  field?: string;
}
