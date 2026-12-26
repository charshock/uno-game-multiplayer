import type { Card, CardKind, Color } from '@una/engine';

export type { CardKind };

/** Lo que un jugador anuncia al bajar una carta boca abajo (modo mentiroso). */
export interface Announcement {
  color: Color | null;
  kind: CardKind;
  value?: number;
}

export interface PacksConfig {
  stack: boolean;
  swap: boolean;
  reverse: boolean;
  speed: boolean;
}

export interface ModesConfig {
  liar: boolean;
  noMercy: boolean;
}

export interface HouseRulesConfig {
  /** Comer hasta que salga jugable (defecto) vs. oficial robar 1. */
  drawUntilPlayable: boolean;
}

export interface RoomConfig {
  packs: PacksConfig;
  modes: ModesConfig;
  houseRules: HouseRulesConfig;
}

export interface ViewPlayer {
  id: string;
  name: string;
  avatar: string;
  connected: boolean;
  /** Anfitrión efectivo (interino si el dueño está fuera). */
  isHost: boolean;
  /** Dueño de la sala: recupera el rol al regresar. */
  isOwnerHost: boolean;
  cardCount: number;
  score: number;
  /** Sin piedad: llegó a 25 cartas y quedó fuera de la ronda. */
  eliminated: boolean;
}

export type PendingKind =
  | 'draw2'
  | 'wild4'
  | 'stack'
  | 'draw6'
  | 'draw10'
  | 'reverseDraw2'
  | null;

export interface GameView {
  yourHand: Card[];
  topCard: Card;
  currentColor: Color;
  turnPlayerId: string | null;
  direction: 1 | -1;
  pendingDraw: number;
  pendingKind: PendingKind;
  phase: 'awaitingPlay' | 'awaitingDrawPlay' | 'awaitingStack' | 'roundEnd';
  drawnCardId: string | null;
  /** Cuántas cartas comió quien robó en su robo actual. */
  drawnCount: number;
  legalCardIds: string[];
  canDraw: boolean;
  canPass: boolean;
  unoWindow: { playerId: string; called: boolean } | null;
  roundWinnerId: string | null;
  lastRoundPoints: number;
  roundNumber: number;
  drawPileCount: number;
  discardPileCount: number;
  /** Epoch ms del vencimiento del turno actual; null si no hay partida en curso. */
  turnDeadlineAt: number | null;
  /** Pack velocidad: cartas extra que aún debe bajar quien está en cadena. */
  speedRemaining: number;
  /** Modo mentiroso: carta boca abajo que aún se puede retar con ¡Mentira! */
  liarPending: { playerId: string; announced: Announcement; isLastCard: boolean } | null;
  /** Último farol resuelto; sin reto la carta real nunca se revela. */
  lastLiar: {
    playerId: string;
    challengerId: string | null;
    announced: Announcement;
    card: Card | null;
    lied: boolean | null;
    outcome: 'lie' | 'truth' | 'unchallenged';
  } | null;
  /** La carta de arriba está boca abajo (su identidad real viene oculta). */
  topCardFaceDown: boolean;
}

export interface ChatMessage {
  id: string;
  playerId: string;
  name: string;
  avatar: string;
  text: string;
  at: number;
}

export interface RoomView {
  gameName: string;
  code: string;
  status: 'lobby' | 'playing' | 'roundEnd';
  hostId: string;
  ownerHostId: string | null;
  youId: string;
  config: RoomConfig;
  players: ViewPlayer[];
  game: GameView | null;
  chat: ChatMessage[];
}

export type GameEventMsg =
  | { type: 'cardPlayed'; playerId: string; card: Card; chosenColor?: Color }
  | { type: 'drewCards'; playerId: string; count: number; penalty: boolean }
  | { type: 'colorChanged'; color: Color; playerId: string }
  | { type: 'directionChanged'; direction: 1 | -1 }
  | { type: 'skipped'; playerId: string }
  | { type: 'unoCalled'; playerId: string }
  | { type: 'unoCaught'; playerId: string; targetId: string }
  | { type: 'handsSwapped'; playerId: string; targetId: string }
  | { type: 'reshuffled' }
  | { type: 'playerRemoved'; playerId: string; cardsReturned: number }
  | { type: 'roundEnded'; winnerId: string; points: number }
  | { type: 'turnChanged'; playerId: string }
  | { type: 'turnTimeout'; playerId: string }
  // Modo mentiroso
  | { type: 'liarPlayed'; playerId: string; announced: Announcement }
  | { type: 'liarRevealed'; playerId: string; challengerId: string; card: Card; lied: boolean }
  | { type: 'liarAccepted'; playerId: string; announced: Announcement }
  | { type: 'deckExhausted'; color: Color }
  // Sin piedad
  | { type: 'playerEliminated'; playerId: string }
  // Packs
  | { type: 'handsPassed'; direction: 1 | -1 }
  | { type: 'cardSwapped'; playerId: string; targetId: string }
  | { type: 'speedChain'; playerId: string; remaining: number }
  | { type: 'penaltyReturned'; playerId: string; targetId: string; amount: number };

/** Reacción rápida 😀 que vuela sobre el avatar (no va al chat). */
export interface ReactionMsg {
  id: string;
  playerId: string;
  name: string;
  avatar: string;
  emoji: string;
  at: number;
}
