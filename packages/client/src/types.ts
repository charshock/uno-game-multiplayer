import type { Card, Color } from '@una/engine';

export interface ViewPlayer {
  id: string;
  name: string;
  avatar: string;
  connected: boolean;
  isHost: boolean;
  cardCount: number;
  score: number;
}

export interface GameView {
  yourHand: Card[];
  topCard: Card;
  currentColor: Color;
  turnPlayerId: string | null;
  direction: 1 | -1;
  pendingDraw: number;
  pendingKind: 'draw2' | 'wild4' | null;
  phase: 'awaitingPlay' | 'awaitingDrawPlay' | 'awaitingStack' | 'roundEnd';
  drawnCardId: string | null;
  legalCardIds: string[];
  canDraw: boolean;
  canPass: boolean;
  unoWindow: { playerId: string; called: boolean } | null;
  roundWinnerId: string | null;
  lastRoundPoints: number;
  roundNumber: number;
  drawPileCount: number;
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
  youId: string;
  config: { packs: { stack: boolean; swap: boolean; reverse: boolean; speed: boolean } };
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
  | { type: 'playerRemoved'; playerId: string }
  | { type: 'roundEnded'; winnerId: string; points: number }
  | { type: 'turnChanged'; playerId: string };
