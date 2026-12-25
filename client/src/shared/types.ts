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
  handSize?: number; // tamaño de mano (servidor no envía hand para remotos)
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
  topCard: Card;
  deckSize: number; // tamaño del mazo (servidor no envía deck completo)
  discardPileSize: number; // tamaño del descarte (servidor no envía cartas)
  deck?: Card[]; // solo en simulación local (CPU); servidor no lo envía
  discardPile?: Card[]; // solo en simulación local (CPU); servidor no lo envía
  unoRequired: string[]; // IDs de jugadores que deben declarar UNO
  drawPenalty: number; // cartas por robar por efecto acumulado
  lastAction: {
    playerId: string;
    cardId: string;
    timestamp: number;
    action: "play" | "draw" | "uno" | "penalty";
  } | null;
  winnerId: string | null;
  activeColor?: CardColor; // color activo elegido (tras comodín o color de topCard)
  drewThisTurn?: boolean; // si el jugador ya robó libremente este turno
  hasPlayableCard?: boolean; // si el jugador tiene al menos una carta jugable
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
