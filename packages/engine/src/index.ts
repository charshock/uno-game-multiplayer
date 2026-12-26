// Motor de reglas puro: sin red, sin UI, azar con semilla (TDD §3).
// Toda regla del SDD §6 vive aquí y solo aquí.

export type Color = 'red' | 'yellow' | 'green' | 'blue';
export const COLORS: Color[] = ['red', 'yellow', 'green', 'blue'];

export type CardKind = 'number' | 'skip' | 'reverse' | 'draw2' | 'wild' | 'wild4' | 'swap';

export interface Card {
  id: string;
  color: Color | null;
  kind: CardKind;
  value?: number;
}

export interface PlayerState {
  id: string;
  hand: Card[];
  connected: boolean;
  calledUno: boolean;
}

export interface GameConfig {
  packs: { stack: boolean; swap: boolean; reverse: boolean; speed: boolean };
  handSize: number;
}

export const DEFAULT_CONFIG: GameConfig = {
  packs: { stack: false, swap: false, reverse: false, speed: false },
  handSize: 7,
};

export type Phase = 'awaitingPlay' | 'awaitingDrawPlay' | 'awaitingStack' | 'roundEnd';

export interface GameState {
  players: PlayerState[];
  drawPile: Card[];
  discardPile: Card[];
  currentColor: Color;
  turnIndex: number;
  direction: 1 | -1;
  pendingDraw: number;
  pendingKind: 'draw2' | 'wild4' | null;
  phase: Phase;
  drawnCardId: string | null;
  unoWindow: { playerId: string; called: boolean } | null;
  scores: Record<string, number>;
  roundWinnerId: string | null;
  pendingWinnerId: string | null;
  lastRoundPoints: number;
  roundNumber: number;
  config: GameConfig;
  rngState: number;
}

export type Action =
  | { type: 'playCard'; playerId: string; cardId: string; chosenColor?: Color; targetId?: string }
  | { type: 'drawCard'; playerId: string }
  | { type: 'passAfterDraw'; playerId: string }
  | { type: 'callUno'; playerId: string }
  | { type: 'catchUno'; playerId: string; targetId: string };

export type GameEvent =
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

export type ApplyResult = { state: GameState; events: GameEvent[] } | { error: string };

// ---------- RNG determinista (mulberry32) ----------
function nextRandom(state: GameState): number {
  let t = (state.rngState = (state.rngState + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function shuffle<T>(arr: T[], state: GameState): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(state) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- Mazo (SDD §6.1: 112 cartas) ----------
export function buildDeck(): Card[] {
  const deck: Card[] = [];
  let n = 0;
  const push = (color: Color | null, kind: CardKind, value?: number) =>
    deck.push({ id: `c${n++}`, color, kind, value });
  for (const color of COLORS) {
    push(color, 'number', 0);
    for (let v = 1; v <= 9; v++) {
      push(color, 'number', v);
      push(color, 'number', v);
    }
    for (let i = 0; i < 2; i++) {
      push(color, 'skip');
      push(color, 'reverse');
      push(color, 'draw2');
    }
  }
  // Mazo moderno de 112: 4 comodines + 3 personalizables (como comodín),
  // 4 comodín +4 y 1 de intercambiar manos.
  for (let i = 0; i < 7; i++) push(null, 'wild');
  for (let i = 0; i < 4; i++) push(null, 'wild4');
  push(null, 'swap');
  return deck;
}

export function cardPoints(card: Card): number {
  if (card.kind === 'number') return card.value ?? 0;
  if (card.kind === 'wild' || card.kind === 'wild4' || card.kind === 'swap') return 50;
  return 20;
}

export function topCard(state: GameState): Card {
  return state.discardPile[state.discardPile.length - 1];
}

export function isPlayable(state: GameState, card: Card): boolean {
  if (state.pendingDraw > 0) {
    if (state.pendingKind === 'wild4') return card.kind === 'wild4';
    return card.kind === 'draw2' || card.kind === 'wild4';
  }
  if (card.kind === 'wild' || card.kind === 'wild4' || card.kind === 'swap') return true;
  if (card.color === state.currentColor) return true;
  const top = topCard(state);
  if (card.kind === 'number' && top.kind === 'number') return card.value === top.value;
  if (card.kind !== 'number' && card.kind === top.kind) return true;
  return false;
}

// ---------- Creación de partida ----------
export function createGame(
  playerIds: string[],
  seed: number,
  config: GameConfig = DEFAULT_CONFIG,
  previousScores: Record<string, number> = {},
  roundNumber = 1,
): GameState {
  if (playerIds.length < 2 || playerIds.length > 10) {
    throw new Error('Se necesitan de 2 a 10 jugadores');
  }
  const state: GameState = {
    players: playerIds.map((id) => ({ id, hand: [], connected: true, calledUno: false })),
    drawPile: [],
    discardPile: [],
    currentColor: 'red',
    turnIndex: 0,
    direction: 1,
    pendingDraw: 0,
    pendingKind: null,
    phase: 'awaitingPlay',
    drawnCardId: null,
    unoWindow: null,
    scores: Object.fromEntries(playerIds.map((id) => [id, previousScores[id] ?? 0])),
    roundWinnerId: null,
    pendingWinnerId: null,
    lastRoundPoints: 0,
    roundNumber,
    config,
    rngState: seed >>> 0 || 1,
  };
  state.drawPile = shuffle(buildDeck(), state);
  // Repartir en ronda
  for (let i = 0; i < config.handSize; i++) {
    for (const p of state.players) p.hand.push(state.drawPile.pop()!);
  }
  // Carta inicial (SDD §6.4): comodines regresan al mazo
  let initial = state.drawPile.pop()!;
  while (initial.kind === 'wild' || initial.kind === 'wild4' || initial.kind === 'swap') {
    state.drawPile.unshift(initial);
    state.drawPile = shuffle(state.drawPile, state);
    initial = state.drawPile.pop()!;
  }
  state.discardPile.push(initial);
  state.currentColor = initial.color!;
  // Empieza el jugador a la izquierda del anfitrión (índice 0 = anfitrión)
  state.turnIndex = 1 % state.players.length;
  if (initial.kind === 'skip') {
    state.turnIndex = advanceIndex(state, state.turnIndex, 1);
  } else if (initial.kind === 'reverse') {
    state.direction = -1;
    state.turnIndex = 0;
  } else if (initial.kind === 'draw2') {
    state.pendingDraw = 2;
    state.pendingKind = 'draw2';
    state.phase = 'awaitingStack';
  }
  return state;
}

function advanceIndex(state: GameState, from: number, steps: number): number {
  const n = state.players.length;
  let idx = from;
  let remaining = steps;
  let guard = 0;
  while (remaining > 0 && guard++ < 100) {
    idx = (((idx + state.direction) % n) + n) % n;
    // Saltar a quien ya se quedó sin cartas (ganador esperando castigo)
    if (state.players[idx].hand.length === 0 && state.pendingWinnerId === state.players[idx].id) {
      continue;
    }
    remaining--;
  }
  return idx;
}

function drawCards(state: GameState, player: PlayerState, count: number, events: GameEvent[]): number {
  let drawn = 0;
  for (let i = 0; i < count; i++) {
    if (state.drawPile.length === 0) {
      if (state.discardPile.length <= 1) break;
      const top = state.discardPile.pop()!;
      state.drawPile = shuffle(state.discardPile, state);
      state.discardPile = [top];
      events.push({ type: 'reshuffled' });
    }
    player.hand.push(state.drawPile.pop()!);
    drawn++;
  }
  if (player.hand.length > 1) player.calledUno = false;
  return drawn;
}

function endRound(state: GameState, winnerId: string, events: GameEvent[]): void {
  let points = 0;
  for (const p of state.players) {
    if (p.id === winnerId) continue;
    for (const c of p.hand) points += cardPoints(c);
  }
  state.scores[winnerId] = (state.scores[winnerId] ?? 0) + points;
  state.roundWinnerId = winnerId;
  state.pendingWinnerId = null;
  state.lastRoundPoints = points;
  state.phase = 'roundEnd';
  state.pendingDraw = 0;
  state.pendingKind = null;
  state.unoWindow = null;
  events.push({ type: 'roundEnded', winnerId, points });
}

function closeUnoWindowIfTurnAction(state: GameState, actorId: string): void {
  if (state.unoWindow && state.unoWindow.playerId !== actorId) {
    state.unoWindow = null;
  }
}

function clone(state: GameState): GameState {
  return structuredClone(state);
}

// ---------- Acciones legales ----------
export function legalActions(state: GameState, playerId: string): Action[] {
  const actions: Action[] = [];
  const player = state.players.find((p) => p.id === playerId);
  if (!player || state.phase === 'roundEnd') return actions;
  if (state.unoWindow && !state.unoWindow.called && state.unoWindow.playerId !== playerId) {
    actions.push({ type: 'catchUno', playerId, targetId: state.unoWindow.playerId });
  }
  if (player.hand.length <= 2 && !player.calledUno) {
    actions.push({ type: 'callUno', playerId });
  }
  const isTurn = state.players[state.turnIndex]?.id === playerId;
  if (!isTurn) return actions;
  for (const card of player.hand) {
    if (state.phase === 'awaitingDrawPlay' && card.id !== state.drawnCardId) continue;
    if (!isPlayable(state, card)) continue;
    if (card.kind === 'swap') {
      for (const other of state.players) {
        if (other.id === playerId) continue;
        for (const c of COLORS)
          actions.push({ type: 'playCard', playerId, cardId: card.id, chosenColor: c, targetId: other.id });
      }
    } else if (card.kind === 'wild' || card.kind === 'wild4') {
      for (const c of COLORS) actions.push({ type: 'playCard', playerId, cardId: card.id, chosenColor: c });
    } else {
      actions.push({ type: 'playCard', playerId, cardId: card.id });
    }
  }
  if (state.phase !== 'awaitingDrawPlay') actions.push({ type: 'drawCard', playerId });
  if (state.phase === 'awaitingDrawPlay') actions.push({ type: 'passAfterDraw', playerId });
  return actions;
}

// ---------- Aplicar acción ----------
export function applyAction(input: GameState, action: Action): ApplyResult {
  const state = clone(input);
  const events: GameEvent[] = [];
  const player = state.players.find((p) => p.id === action.playerId);
  if (!player) return { error: 'Jugador no encontrado' };
  if (state.phase === 'roundEnd' && action.type !== 'callUno') {
    return { error: 'La ronda ya terminó' };
  }

  // --- Gritar UNO ---
  if (action.type === 'callUno') {
    if (player.hand.length > 2) return { error: 'Todavía no puedes gritar ¡Una!' };
    player.calledUno = true;
    if (state.unoWindow?.playerId === player.id) state.unoWindow.called = true;
    events.push({ type: 'unoCalled', playerId: player.id });
    return { state, events };
  }

  // --- Cacharlo ---
  if (action.type === 'catchUno') {
    const w = state.unoWindow;
    if (!w || w.playerId !== action.targetId) return { error: 'No hay nadie a quien cachar' };
    if (w.called) return { error: 'Ya gritó ¡Una!' };
    if (action.playerId === action.targetId) return { error: 'No te puedes cachar a ti mismo' };
    const target = state.players.find((p) => p.id === action.targetId)!;
    state.unoWindow = null;
    target.calledUno = false;
    const n = drawCards(state, target, 2, events);
    events.push({ type: 'unoCaught', playerId: action.playerId, targetId: action.targetId });
    events.push({ type: 'drewCards', playerId: target.id, count: n, penalty: true });
    return { state, events };
  }

  // Acciones de turno
  const isTurn = state.players[state.turnIndex]?.id === action.playerId;
  if (!isTurn) return { error: 'No es tu turno' };
  closeUnoWindowIfTurnAction(state, action.playerId);

  // --- Robar ---
  if (action.type === 'drawCard') {
    if (state.phase === 'awaitingDrawPlay') return { error: 'Ya robaste; baja la carta o pasa' };
    if (state.pendingDraw > 0) {
      const count = state.pendingDraw;
      state.pendingDraw = 0;
      state.pendingKind = null;
      const n = drawCards(state, player, count, events);
      events.push({ type: 'drewCards', playerId: player.id, count: n, penalty: true });
      if (state.pendingWinnerId) {
        endRound(state, state.pendingWinnerId, events);
        return { state, events };
      }
      state.phase = 'awaitingPlay';
      state.turnIndex = advanceIndex(state, state.turnIndex, 1);
      events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
      return { state, events };
    }
    const before = player.hand.length;
    const n = drawCards(state, player, 1, events);
    events.push({ type: 'drewCards', playerId: player.id, count: n, penalty: false });
    const drawn = n > 0 ? player.hand[player.hand.length - 1] : null;
    if (drawn && player.hand.length === before + 1 && isPlayable(state, drawn)) {
      state.phase = 'awaitingDrawPlay';
      state.drawnCardId = drawn.id;
    } else {
      state.phase = 'awaitingPlay';
      state.drawnCardId = null;
      state.turnIndex = advanceIndex(state, state.turnIndex, 1);
      events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
    }
    return { state, events };
  }

  // --- Pasar tras robar ---
  if (action.type === 'passAfterDraw') {
    if (state.phase !== 'awaitingDrawPlay') return { error: 'No puedes pasar ahora' };
    state.phase = 'awaitingPlay';
    state.drawnCardId = null;
    state.turnIndex = advanceIndex(state, state.turnIndex, 1);
    events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
    return { state, events };
  }

  // --- Bajar carta ---
  if (action.type === 'playCard') {
    const idx = player.hand.findIndex((c) => c.id === action.cardId);
    if (idx === -1) return { error: 'Esa carta no está en tu mano' };
    const card = player.hand[idx];
    if (state.phase === 'awaitingDrawPlay' && card.id !== state.drawnCardId) {
      return { error: 'Solo puedes bajar la carta que acabas de robar' };
    }
    if (!isPlayable(state, card)) {
      return {
        error:
          state.pendingDraw > 0
            ? state.pendingKind === 'wild4'
              ? 'Ante un +4 solo puedes apilar otro +4 o robar'
              : 'Ante un +2 solo puedes apilar +2 o +4, o robar'
            : 'Esa carta no coincide con el color, número o símbolo',
      };
    }
    const isWild = card.kind === 'wild' || card.kind === 'wild4' || card.kind === 'swap';
    if (isWild && !action.chosenColor) return { error: 'Elige un color' };
    if (card.kind === 'swap' && (!action.targetId || action.targetId === player.id ||
        !state.players.some((p) => p.id === action.targetId))) {
      return { error: 'Elige con quién intercambiar manos' };
    }

    player.hand.splice(idx, 1);
    state.discardPile.push(card);
    state.drawnCardId = null;
    events.push({ type: 'cardPlayed', playerId: player.id, card, chosenColor: action.chosenColor });
    if (isWild) {
      state.currentColor = action.chosenColor!;
      events.push({ type: 'colorChanged', color: state.currentColor, playerId: player.id });
    } else if (card.color) {
      state.currentColor = card.color;
    }

    // Ventana de UNO
    if (player.hand.length === 1) {
      state.unoWindow = { playerId: player.id, called: player.calledUno };
    } else if (player.hand.length !== 1) {
      if (state.unoWindow?.playerId === player.id) state.unoWindow = null;
    }

    if (card.kind === 'swap') {
      const target = state.players.find((p) => p.id === action.targetId)!;
      [player.hand, target.hand] = [target.hand, player.hand];
      player.calledUno = false;
      target.calledUno = false;
      state.unoWindow = player.hand.length === 1 ? { playerId: player.id, called: false } : null;
      events.push({ type: 'handsSwapped', playerId: player.id, targetId: target.id });
      if (target.hand.length === 0) { endRound(state, target.id, events); return { state, events }; }
      if (player.hand.length === 0) { endRound(state, player.id, events); return { state, events }; }
      state.phase = 'awaitingPlay';
      state.turnIndex = advanceIndex(state, state.turnIndex, 1);
      events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
      return { state, events };
    }

    const emptied = player.hand.length === 0;

    // Efectos
    if (card.kind === 'draw2' || card.kind === 'wild4') {
      state.pendingDraw += card.kind === 'draw2' ? 2 : 4;
      state.pendingKind = card.kind;
      if (emptied) {
        // Termina con castigo: el siguiente roba (o apila) y luego puntos
        state.pendingWinnerId = player.id;
        state.unoWindow = null;
      }
      state.phase = 'awaitingStack';
      state.turnIndex = advanceIndex(state, state.turnIndex, 1);
    } else if (emptied) {
      endRound(state, player.id, events);
      return { state, events };
    } else if (card.kind === 'skip') {
      const skippedIdx = advanceIndex(state, state.turnIndex, 1);
      events.push({ type: 'skipped', playerId: state.players[skippedIdx].id });
      state.phase = 'awaitingPlay';
      state.turnIndex = advanceIndex(state, state.turnIndex, 2);
    } else if (card.kind === 'reverse') {
      state.direction = (state.direction * -1) as 1 | -1;
      events.push({ type: 'directionChanged', direction: state.direction });
      state.phase = 'awaitingPlay';
      state.turnIndex =
        state.players.length === 2
          ? state.turnIndex // con 2 jugadores actúa como Salta
          : advanceIndex(state, state.turnIndex, 1);
    } else {
      state.phase = 'awaitingPlay';
      state.turnIndex = advanceIndex(state, state.turnIndex, 1);
    }
    events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
    return { state, events };
  }

  return { error: 'Acción desconocida' };
}

// ---------- Retirar jugador (expulsión, SDD §6.5) ----------
export function removePlayer(input: GameState, playerId: string): ApplyResult {
  const state = clone(input);
  const events: GameEvent[] = [];
  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx === -1) return { error: 'Jugador no encontrado' };
  const wasTurn = state.turnIndex === idx;
  state.players.splice(idx, 1);
  delete state.scores[playerId];
  if (state.unoWindow?.playerId === playerId) state.unoWindow = null;
  if (state.pendingWinnerId === playerId) state.pendingWinnerId = null;
  events.push({ type: 'playerRemoved', playerId });
  if (state.players.length < 2) {
    if (state.players.length === 1 && state.phase !== 'roundEnd') {
      endRound(state, state.players[0].id, events);
    } else {
      state.phase = 'roundEnd';
    }
    return { state, events };
  }
  if (idx < state.turnIndex) state.turnIndex--;
  if (state.turnIndex >= state.players.length) state.turnIndex = 0;
  if (wasTurn) {
    // El siguiente jugador ocupó el índice; si quedó castigo pendiente lo enfrenta
    state.phase = state.pendingDraw > 0 ? 'awaitingStack' : 'awaitingPlay';
    state.drawnCardId = null;
    events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
  }
  return { state, events };
}

export function setConnected(state: GameState, playerId: string, connected: boolean): GameState {
  const next = clone(state);
  const p = next.players.find((x) => x.id === playerId);
  if (p) p.connected = connected;
  return next;
}
