// Motor de reglas puro: sin red, sin UI, azar con semilla (TDD §3).
// Toda regla del SDD §6 vive aquí y solo aquí.
//
// Fases (packs y modos): stack, swap, reverse y speed son packs de +16
// cartas; No Mercy es un modo con +16 cartas y reglas propias (7/0,
// robar hasta jugable, eliminación a 25); mentiroso es un modo sin cartas
// extra (bajar boca abajo anunciando otra carta, con ventana de reto).
// Sin packs ni modos el juego es el clásico de 112 cartas, sin cambios.

export type Color = 'red' | 'yellow' | 'green' | 'blue';
export const COLORS: Color[] = ['red', 'yellow', 'green', 'blue'];

export type CardKind =
  | 'number'
  | 'skip'
  | 'reverse'
  | 'draw2'
  | 'wild'
  | 'wild4'
  | 'swap'
  // Pack stack
  | 'stack1'
  | 'stack2'
  | 'wildStack3'
  | 'wildStackNumber'
  // Pack swap
  | 'swapOne'
  | 'passHands'
  // Pack reverse
  | 'reverseSkip'
  | 'reverseDraw2'
  | 'wildNoU'
  | 'wildPowerReverse'
  // Pack speed
  | 'speed2'
  | 'speed3'
  // Modo No Mercy
  | 'draw6'
  | 'draw10';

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
  eliminated: boolean;
}

export interface GameConfig {
  packs: { stack: boolean; swap: boolean; reverse: boolean; speed: boolean };
  modes: { liar: boolean; noMercy: boolean };
  /** Reglas de la casa de la familia de Char. */
  houseRules: {
    /**
     * true (defecto): al robar sin castigo se come hasta que salga una
     * carta jugable. false: regla oficial Mattel, robar solo 1.
     * En Sin piedad siempre es true en la práctica.
     */
    drawUntilPlayable: boolean;
  };
  handSize: number;
}

export const DEFAULT_CONFIG: GameConfig = {
  packs: { stack: false, swap: false, reverse: false, speed: false },
  modes: { liar: false, noMercy: false },
  houseRules: { drawUntilPlayable: true },
  handSize: 7,
};

/** Acepta configs viejas/incompletas y completa con los valores por defecto. */
function normalizeConfig(config?: Partial<GameConfig> | null): GameConfig {
  return {
    packs: { ...DEFAULT_CONFIG.packs, ...(config?.packs ?? {}) },
    modes: { ...DEFAULT_CONFIG.modes, ...(config?.modes ?? {}) },
    houseRules: { ...DEFAULT_CONFIG.houseRules, ...(config?.houseRules ?? {}) },
    handSize: config?.handSize ?? DEFAULT_CONFIG.handSize,
  };
}

export type Phase = 'awaitingPlay' | 'awaitingDrawPlay' | 'awaitingStack' | 'roundEnd';

/** Lo que un jugador anuncia al bajar una carta boca abajo (modo mentiroso). */
export interface AnnouncedCard {
  color: Color | null;
  kind: CardKind;
  value?: number;
}

/** Jugada boca abajo aún retable: guarda el anuncio y el efecto aplicado. */
export interface LiarPending {
  playerId: string;
  announced: AnnouncedCard;
  penaltyAdded: number;
  reversed: boolean;
  skippedId: string | null;
  /** Color vigente antes del anuncio: se restaura si la mentira se cae. */
  previousColor: Color;
  /** Castigo que ya había antes del anuncio (el mentiroso lo sigue debiendo). */
  previousPendingDraw: number;
}

/**
 * Último farol resuelto, para el historial corto en pantalla. Si nadie
 * retó, la carta real jamás se revela (`card: null`, `lied: null`): en la
 * mesa física esa carta se queda boca abajo para siempre.
 */
export interface LastLiar {
  playerId: string;
  challengerId: string | null;
  announced: AnnouncedCard;
  card: Card | null;
  lied: boolean | null;
  outcome: 'lie' | 'truth' | 'unchallenged';
}

export interface GameState {
  players: PlayerState[];
  drawPile: Card[];
  discardPile: Card[];
  currentColor: Color;
  turnIndex: number;
  direction: 1 | -1;
  pendingDraw: number;
  pendingKind: 'draw2' | 'wild4' | 'stack' | 'draw6' | 'draw10' | 'reverseDraw2' | null;
  /** Valor de la última carta de castigo apilada (regla de apilado unificada). */
  lastPenaltyValue: number;
  /** Último jugador que mandó el castigo pendiente (destino de wildNoU). */
  pendingFromId: string | null;
  /** Cartas que aún debes bajar en tu cadena speed (0 = sin cadena). */
  speedRemaining: number;
  liarPending: LiarPending | null;
  /**
   * Anuncio de la carta boca abajo que ya nadie retó y sigue arriba del
   * descarte: se sigue coincidiendo contra el anuncio, no contra la carta
   * real, hasta que alguien baje otra carta encima.
   */
  faceDownTop: AnnouncedCard | null;
  /** Último farol resuelto (historial corto); ver LastLiar. */
  lastLiar: LastLiar | null;
  phase: Phase;
  drawnCardId: string | null;
  /** Cuántas cartas comió quien tiene el turno en su robo actual. */
  drawnCount: number;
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
  | {
      type: 'playCard';
      playerId: string;
      cardId: string;
      chosenColor?: Color;
      targetId?: string;
      /** swapOne: carta de tu mano que entregas a cambio. */
      giveCardId?: string;
      /** swapOne: posición a ciegas en la mano objetivo (módulo su tamaño). */
      takeIndex?: number;
    }
  | { type: 'playFaceDown'; playerId: string; cardId: string; announced: AnnouncedCard }
  | { type: 'challengeLiar'; playerId: string }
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
  | { type: 'playerRemoved'; playerId: string; cardsReturned: number }
  | { type: 'roundEnded'; winnerId: string; points: number }
  | { type: 'turnChanged'; playerId: string }
  /** El turno venció sin acción: castigo de robar 1 carta y pasa el turno. */
  | { type: 'turnTimeout'; playerId: string }
  // Modo mentiroso: liarPlayed lleva SOLO el anuncio, nunca la carta real.
  | { type: 'liarPlayed'; playerId: string; announced: AnnouncedCard }
  | { type: 'liarRevealed'; playerId: string; challengerId: string; card: Card; lied: boolean }
  /** Nadie retó: la jugada vale como anunciada y la carta sigue oculta. */
  | { type: 'liarAccepted'; playerId: string; announced: AnnouncedCard }
  /** Sin piedad: mazo agotado, el color vigente rota para destrabar. */
  | { type: 'deckExhausted'; color: Color }
  | { type: 'playerEliminated'; playerId: string }
  | { type: 'handsPassed'; direction: 1 | -1 }
  | { type: 'cardSwapped'; playerId: string; targetId: string }
  | { type: 'speedChain'; playerId: string; remaining: number }
  | { type: 'penaltyReturned'; playerId: string; targetId: string; amount: number };

export type ApplyResult = { state: GameState; events: GameEvent[] } | { error: string };

// ---------- Clasificación de cartas ----------
const WILD_KINDS: ReadonlySet<CardKind> = new Set([
  'wild',
  'wild4',
  'swap',
  'wildStack3',
  'wildStackNumber',
  'wildNoU',
  'wildPowerReverse',
  'draw6',
  'draw10',
]);

const STACK_FAMILY: ReadonlySet<CardKind> = new Set([
  'stack1',
  'stack2',
  'wildStack3',
  'wildStackNumber',
]);

function isWildKind(kind: CardKind): boolean {
  return WILD_KINDS.has(kind);
}

/**
 * Valor de castigo de una carta. wildStackNumber iguala el castigo
 * pendiente al jugarla (lo duplica); sin castigo pendiente vale 0.
 */
function penaltyValue(kind: CardKind, pendingDraw: number): number {
  switch (kind) {
    case 'draw2':
    case 'stack2':
    case 'reverseDraw2':
      return 2;
    case 'wild4':
      return 4;
    case 'stack1':
      return 1;
    case 'wildStack3':
      return 3;
    case 'wildStackNumber':
      return pendingDraw;
    case 'draw6':
      return 6;
    case 'draw10':
      return 10;
    default:
      return 0;
  }
}

function penaltyCategory(kind: CardKind): GameState['pendingKind'] {
  if (STACK_FAMILY.has(kind)) return 'stack';
  if (kind === 'draw2' || kind === 'wild4' || kind === 'draw6' || kind === 'draw10' || kind === 'reverseDraw2') {
    return kind;
  }
  return null;
}

/** lastPenaltyValue con respaldo para estados armados a mano sin ese campo. */
function effectiveLastPenalty(state: GameState): number {
  if ((state.lastPenaltyValue ?? 0) > 0) return state.lastPenaltyValue;
  switch (state.pendingKind) {
    case 'wild4':
      return 4;
    case 'draw6':
      return 6;
    case 'draw10':
      return 10;
    case 'stack':
      return 1;
    case 'draw2':
    case 'reverseDraw2':
      return 2;
    default:
      return state.pendingDraw > 0 ? 2 : 0;
  }
}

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

// ---------- Mazo (SDD §6.1: 112 cartas; cada pack/modo No Mercy +16) ----------
export function buildDeck(config: GameConfig = DEFAULT_CONFIG): Card[] {
  const cfg = normalizeConfig(config);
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

  if (cfg.packs.stack) {
    for (const color of COLORS) {
      push(color, 'stack1');
      push(color, 'stack2');
    }
    for (let i = 0; i < 4; i++) push(null, 'wildStack3');
    for (let i = 0; i < 4; i++) push(null, 'wildStackNumber');
  }
  if (cfg.packs.swap) {
    for (const color of COLORS) {
      push(color, 'swapOne');
      push(color, 'swapOne');
      push(color, 'passHands');
      push(color, 'passHands');
    }
  }
  if (cfg.packs.reverse) {
    for (const color of COLORS) {
      push(color, 'reverseSkip');
      push(color, 'reverseDraw2');
    }
    for (let i = 0; i < 4; i++) push(null, 'wildNoU');
    for (let i = 0; i < 4; i++) push(null, 'wildPowerReverse');
  }
  if (cfg.packs.speed) {
    for (const color of COLORS) {
      push(color, 'speed2');
      push(color, 'speed2');
      push(color, 'speed3');
      push(color, 'speed3');
    }
  }
  if (cfg.modes.noMercy) {
    for (const color of COLORS) {
      push(color, 'skip');
      push(color, 'reverse');
      push(color, 'draw2');
    }
    push(null, 'draw6');
    push(null, 'draw6');
    push(null, 'draw10');
    push(null, 'draw10');
  }
  return deck;
}

export function cardPoints(card: Card): number {
  if (card.kind === 'number') return card.value ?? 0;
  // Comodines de pack y draw6/draw10 valen 50; cartas de pack de color, 20.
  if (isWildKind(card.kind)) return 50;
  return 20;
}

export function topCard(state: GameState): Card {
  return state.discardPile[state.discardPile.length - 1];
}

/**
 * Carta contra la que se coincide: si hay una jugada boca abajo retable,
 * manda el anuncio (la carta real está oculta), no la carta real.
 */
function effectiveTop(state: GameState): { kind: CardKind; value?: number } {
  if (state.liarPending) return state.liarPending.announced;
  if (state.faceDownTop) return state.faceDownTop;
  const top = topCard(state);
  return top ?? { kind: 'number', value: -1 };
}

export function isPlayable(state: GameState, card: Card): boolean {
  const pending = state.pendingDraw ?? 0;
  const speed = state.speedRemaining ?? 0;
  if (pending > 0 && speed === 0) {
    // Apilado unificado: la familia stack siempre puede apilar; cualquier
    // otra carta de castigo solo si su valor >= último valor apilado.
    // Conserva el clásico: ante +4 no va +2; ante +2 va +2/+4.
    if (card.kind === 'wildNoU') return true;
    if (STACK_FAMILY.has(card.kind)) return true;
    const value = penaltyValue(card.kind, pending);
    return value > 0 && value >= effectiveLastPenalty(state);
  }
  // Sin castigo (o en cadena speed, donde cada carta extra coincide como
  // jugada normal aunque haya castigo acumulado en la cadena).
  if (card.kind === 'wildNoU') return false; // solo ante castigo pendiente
  if (isWildKind(card.kind)) return true;
  if (card.color !== null && card.color === state.currentColor) return true;
  const top = effectiveTop(state);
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
  const cfg = normalizeConfig(config);
  const state: GameState = {
    players: playerIds.map((id) => ({ id, hand: [], connected: true, calledUno: false, eliminated: false })),
    drawPile: [],
    discardPile: [],
    currentColor: 'red',
    turnIndex: 0,
    direction: 1,
    pendingDraw: 0,
    pendingKind: null,
    lastPenaltyValue: 0,
    pendingFromId: null,
    speedRemaining: 0,
    liarPending: null,
    faceDownTop: null,
    lastLiar: null,
    phase: 'awaitingPlay',
    drawnCardId: null,
    drawnCount: 0,
    unoWindow: null,
    scores: Object.fromEntries(playerIds.map((id) => [id, previousScores[id] ?? 0])),
    roundWinnerId: null,
    pendingWinnerId: null,
    lastRoundPoints: 0,
    roundNumber,
    config: cfg,
    rngState: seed >>> 0 || 1,
  };
  state.drawPile = shuffle(buildDeck(cfg), state);
  // Repartir en ronda
  for (let i = 0; i < cfg.handSize; i++) {
    for (const p of state.players) p.hand.push(state.drawPile.pop()!);
  }
  // Carta inicial (SDD §6.4): todo comodín (color null, incluidos los de
  // pack y draw6/draw10) regresa al mazo y se voltea otra.
  let initial = state.drawPile.pop()!;
  while (initial.color === null) {
    state.drawPile.unshift(initial);
    state.drawPile = shuffle(state.drawPile, state);
    initial = state.drawPile.pop()!;
  }
  state.discardPile.push(initial);
  state.currentColor = initial.color!;
  // Empieza el jugador a la izquierda del anfitrión (índice 0 = anfitrión)
  state.turnIndex = 1 % state.players.length;
  // Efecto de la carta inicial según su tipo:
  // - skip: salta al primer jugador.
  // - reverse / reverseSkip: revierte como reversa (empieza el anfitrión,
  //   sin salto extra del reverseSkip).
  // - draw2 / stack1 / stack2 / reverseDraw2 de color: dejan su castigo
  //   pendiente al primer jugador (reverseDraw2 inicial no revierte).
  // - speed2 / speed3: dejan speedRemaining = valor-1 al primer jugador,
  //   que debe bajar esa cantidad de cartas coincidiendo con la inicial.
  // - swapOne / passHands / número (incl. 7 y 0 de No Mercy): solo fijan color.
  if (initial.kind === 'skip') {
    state.turnIndex = advanceIndex(state, state.turnIndex, 1);
  } else if (initial.kind === 'reverse' || initial.kind === 'reverseSkip') {
    state.direction = -1;
    state.turnIndex = 0;
  } else if (
    initial.kind === 'draw2' ||
    initial.kind === 'stack1' ||
    initial.kind === 'stack2' ||
    initial.kind === 'reverseDraw2'
  ) {
    state.pendingDraw = penaltyValue(initial.kind, 0);
    state.pendingKind = penaltyCategory(initial.kind);
    state.lastPenaltyValue = state.pendingDraw;
    state.pendingFromId = null;
    state.phase = 'awaitingStack';
  } else if (initial.kind === 'speed2' || initial.kind === 'speed3') {
    state.speedRemaining = (initial.kind === 'speed2' ? 2 : 3) - 1;
  }
  return state;
}

/** Mueve `steps` lugares vivos en la dirección del juego (negativo = atrás). */
function moveIndex(state: GameState, from: number, steps: number, skipEmptyHands: boolean): number {
  const n = state.players.length;
  let idx = from;
  let remaining = Math.abs(steps);
  const sign = steps < 0 ? -1 : 1;
  let guard = 0;
  while (remaining > 0 && guard++ < 1000) {
    idx = (((idx + sign * state.direction) % n) + n) % n;
    if (state.players[idx].eliminated) continue;
    // Saltar a quien ya se quedó sin cartas: el ganador esperando castigo
    // y también quien se vació apilando después que él.
    if (skipEmptyHands && state.players[idx].hand.length === 0) continue;
    remaining--;
  }
  return idx;
}

function advanceIndex(state: GameState, from: number, steps: number): number {
  return moveIndex(state, from, steps, true);
}

function alivePlayers(state: GameState): PlayerState[] {
  return state.players.filter((p) => !p.eliminated);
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
  if (player.hand.length !== 1 && state.unoWindow?.playerId === player.id) {
    state.unoWindow = null;
  }
  return drawn;
}

/**
 * Eliminación No Mercy: tras cualquier robo, mano de 25+ elimina al
 * jugador y su mano se baraja de vuelta al mazo de robo.
 */
function maybeEliminate(state: GameState, player: PlayerState, events: GameEvent[]): boolean {
  if (!state.config.modes.noMercy || player.eliminated || player.hand.length < 25) return false;
  player.eliminated = true;
  player.calledUno = false;
  state.drawPile = shuffle([...state.drawPile, ...player.hand], state);
  player.hand = [];
  if (state.unoWindow?.playerId === player.id) state.unoWindow = null;
  events.push({ type: 'playerEliminated', playerId: player.id });
  return true;
}

function endRound(state: GameState, winnerId: string, events: GameEvent[]): void {
  let points = 0;
  for (const p of state.players) {
    if (p.id === winnerId || p.eliminated) continue;
    for (const c of p.hand) points += cardPoints(c);
  }
  state.scores[winnerId] = (state.scores[winnerId] ?? 0) + points;
  state.roundWinnerId = winnerId;
  state.pendingWinnerId = null;
  state.lastRoundPoints = points;
  state.phase = 'roundEnd';
  state.pendingDraw = 0;
  state.pendingKind = null;
  state.lastPenaltyValue = 0;
  state.pendingFromId = null;
  state.speedRemaining = 0;
  state.liarPending = null;
  state.faceDownTop = null;
  state.drawnCardId = null;
  state.drawnCount = 0;
  state.unoWindow = null;
  events.push({ type: 'roundEnded', winnerId, points });
}

/** Si queda un solo jugador no eliminado, gana la ronda (No Mercy). */
function maybeLastStanding(state: GameState, events: GameEvent[]): boolean {
  if (state.phase === 'roundEnd') return true;
  const alive = alivePlayers(state);
  if (alive.length === 1) {
    endRound(state, alive[0].id, events);
    return true;
  }
  return false;
}

function closeUnoWindowIfTurnAction(state: GameState, actorId: string): void {
  if (state.unoWindow && state.unoWindow.playerId !== actorId) {
    state.unoWindow = null;
  }
}

/** Recalcula la ventana de UNO según la mano actual del jugador que actuó. */
function refreshUnoWindow(state: GameState, player: PlayerState, called: boolean): void {
  if (player.hand.length === 1 && !player.eliminated) {
    state.unoWindow = { playerId: player.id, called };
  } else if (state.unoWindow?.playerId === player.id) {
    state.unoWindow = null;
  }
}

/** Todas las manos vivas pasan al siguiente en la dirección del juego. */
function passAllHands(state: GameState, events: GameEvent[]): void {
  const hands = new Map(state.players.map((p) => [p.id, p.hand]));
  state.players.forEach((p, i) => {
    if (p.eliminated) return;
    const source = state.players[moveIndex(state, i, -1, false)];
    p.hand = hands.get(source.id)!;
    p.calledUno = false;
  });
  events.push({ type: 'handsPassed', direction: state.direction });
}

function clone(state: GameState): GameState {
  return structuredClone(state);
}

/** Completa campos nuevos en estados armados a mano o de versiones viejas. */
function ensureDefaults(state: GameState): void {
  state.config = normalizeConfig(state.config);
  state.lastPenaltyValue = state.lastPenaltyValue ?? 0;
  state.pendingFromId = state.pendingFromId ?? null;
  state.speedRemaining = state.speedRemaining ?? 0;
  state.liarPending = state.liarPending ?? null;
  state.faceDownTop = state.faceDownTop ?? null;
  state.lastLiar = state.lastLiar ?? null;
  state.drawnCount = state.drawnCount ?? 0;
  if (state.liarPending) {
    // Estados de versiones anteriores sin estos campos.
    state.liarPending.previousColor = state.liarPending.previousColor ?? state.currentColor;
    state.liarPending.previousPendingDraw = state.liarPending.previousPendingDraw ?? 0;
  }
  for (const p of state.players) p.eliminated = p.eliminated ?? false;
}

// ---------- Acciones legales ----------
function addPlayCardActions(state: GameState, player: PlayerState, card: Card, actions: Action[]): void {
  const playerId = player.id;
  const targets = alivePlayers(state).filter((p) => p.id !== playerId);
  if (card.kind === 'swap') {
    for (const other of targets) {
      for (const c of COLORS) {
        actions.push({ type: 'playCard', playerId, cardId: card.id, chosenColor: c, targetId: other.id });
      }
    }
  } else if (card.kind === 'swapOne') {
    const giveCards = player.hand.filter((c) => c.id !== card.id);
    for (const other of targets) {
      if (other.hand.length === 0) continue;
      for (const give of giveCards) {
        actions.push({ type: 'playCard', playerId, cardId: card.id, targetId: other.id, giveCardId: give.id });
      }
    }
  } else if (card.kind === 'number' && card.value === 7 && state.config.modes.noMercy) {
    for (const other of targets) {
      actions.push({ type: 'playCard', playerId, cardId: card.id, targetId: other.id });
    }
  } else if (isWildKind(card.kind)) {
    for (const c of COLORS) actions.push({ type: 'playCard', playerId, cardId: card.id, chosenColor: c });
  } else {
    actions.push({ type: 'playCard', playerId, cardId: card.id });
  }
}

/** Anuncio por defecto legal para playFaceDown, o null si no hay ninguno. */
function defaultAnnouncement(state: GameState): AnnouncedCard | null {
  if (state.pendingDraw > 0) {
    // Ante castigo el anuncio debe ser apilable: comodín +4 si alcanza.
    if (4 >= effectiveLastPenalty(state)) return { color: state.currentColor, kind: 'wild4' };
    return null;
  }
  return { color: state.currentColor, kind: 'wild' };
}

export function legalActions(state: GameState, playerId: string): Action[] {
  const actions: Action[] = [];
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.eliminated || state.phase === 'roundEnd') return actions;
  const config = normalizeConfig(state.config);
  if (state.unoWindow && !state.unoWindow.called && state.unoWindow.playerId !== playerId) {
    actions.push({ type: 'catchUno', playerId, targetId: state.unoWindow.playerId });
  }
  if (player.hand.length <= 2 && !player.calledUno) {
    actions.push({ type: 'callUno', playerId });
  }
  if (state.liarPending && state.liarPending.playerId !== playerId) {
    actions.push({ type: 'challengeLiar', playerId });
  }
  const isTurn = state.players[state.turnIndex]?.id === playerId;
  if (!isTurn) return actions;
  for (const card of player.hand) {
    if (state.phase === 'awaitingDrawPlay' && card.id !== state.drawnCardId) continue;
    if (!isPlayable(state, card)) continue;
    addPlayCardActions({ ...state, config }, player, card, actions);
  }
  if (state.phase !== 'awaitingDrawPlay') actions.push({ type: 'drawCard', playerId });
  if (state.phase === 'awaitingDrawPlay') actions.push({ type: 'passAfterDraw', playerId });
  if (config.modes.liar && (state.speedRemaining ?? 0) === 0) {
    // Una playFaceDown por cada carta de la mano, para que el servidor
    // marque legalCardIds; el anuncio real lo elige el jugador.
    const announced = defaultAnnouncement(state);
    if (announced) {
      for (const card of player.hand) {
        // Tras robar, solo la carta robada puede bajar, también boca abajo.
        if (state.phase === 'awaitingDrawPlay' && card.id !== state.drawnCardId) continue;
        actions.push({ type: 'playFaceDown', playerId, cardId: card.id, announced: { ...announced } });
      }
    }
  }
  return actions;
}

// ---------- Modo mentiroso: validación del anuncio ----------
function validateAnnouncement(state: GameState, announced: AnnouncedCard): string | null {
  const allowed: CardKind[] = ['number', 'skip', 'reverse', 'draw2', 'wild', 'wild4'];
  if (!announced || !allowed.includes(announced.kind)) {
    return 'Anuncio no permitido: número, salta, reversa, +2, comodín o comodín +4';
  }
  if (!announced.color || !COLORS.includes(announced.color)) {
    return 'El anuncio necesita un color';
  }
  if (announced.kind === 'number') {
    if (
      announced.value === undefined ||
      !Number.isInteger(announced.value) ||
      announced.value < 0 ||
      announced.value > 9
    ) {
      return 'El número anunciado debe ser de 0 a 9';
    }
  } else if (announced.value !== undefined) {
    return 'Solo los números anunciados llevan valor';
  }
  if (state.pendingDraw > 0) {
    // Ante castigo, el anuncio debe ser apilable según la regla unificada.
    const value = penaltyValue(announced.kind, state.pendingDraw);
    if (value === 0 || value < effectiveLastPenalty(state)) {
      return 'Ante un castigo solo puedes anunciar una carta apilable';
    }
    return null;
  }
  if (announced.kind === 'wild' || announced.kind === 'wild4') return null;
  if (announced.color === state.currentColor) return null;
  const top = effectiveTop(state);
  if (announced.kind === 'number' && top.kind === 'number' && announced.value === top.value) return null;
  if (announced.kind !== 'number' && announced.kind === top.kind) return null;
  return 'Ese anuncio no coincide con el color, número o símbolo';
}

function announcementIsTrue(announced: AnnouncedCard, real: Card): boolean {
  if (announced.kind === 'wild') return real.kind === 'wild' || real.kind === 'swap';
  if (announced.kind === 'wild4') return real.kind === 'wild4';
  if (real.kind !== announced.kind || real.color !== announced.color) return false;
  if (announced.kind === 'number') return real.value === announced.value;
  return true;
}

/** Registra un farol que nadie retó: vale el anuncio, la carta no se revela. */
function acceptLiar(state: GameState, pending: LiarPending, events: GameEvent[]): void {
  state.lastLiar = {
    playerId: pending.playerId,
    challengerId: null,
    announced: { ...pending.announced },
    card: null,
    lied: null,
    outcome: 'unchallenged',
  };
  const event: GameEvent = {
    type: 'liarAccepted',
    playerId: pending.playerId,
    announced: { ...pending.announced },
  };
  const roundEndAt = events.findIndex((e) => e.type === 'roundEnded');
  if (roundEndAt >= 0) events.splice(roundEndAt, 0, event);
  else events.push(event);
}

// ---------- Aplicar acción ----------
export function applyAction(input: GameState, action: Action): ApplyResult {
  const oldLiar = input.liarPending ?? null;
  const result = applyActionInner(input, action);
  if ('error' in result) return result;
  const turnAction =
    action.type === 'playCard' ||
    action.type === 'playFaceDown' ||
    action.type === 'drawCard' ||
    action.type === 'passAfterDraw';
  if (oldLiar && turnAction) {
    // El mentiroso bajó su última carta sin castigo: su victoria espera el
    // reto. Si en vez de retarlo alguien completa una acción de turno, la
    // jugada vale como anunciada y la ronda termina ahí (la acción no se
    // aplica, porque la ronda ya debió acabar).
    if (input.pendingWinnerId === oldLiar.playerId && (input.pendingDraw ?? 0) === 0) {
      const state = clone(input);
      ensureDefaults(state);
      const events: GameEvent[] = [];
      state.liarPending = null;
      acceptLiar(state, oldLiar, events);
      endRound(state, oldLiar.playerId, events);
      return { state, events };
    }
    // La ventana de reto cierra cuando alguien distinto al mentiroso
    // completa una acción de turno (sin límite de tiempo: así lo pidió la
    // familia). Si el propio mentiroso baja otra carta encima, la ventana
    // también cierra (ya hay otra carta arriba); su robo/pase no la cierra.
    // Una nueva jugada boca abajo reemplaza la ventana con la suya. Al
    // cerrar sin reto, la jugada vale como anunciada y la carta real sigue
    // oculta: si sigue arriba del descarte se coincide contra el anuncio.
    const stillPending =
      result.state.liarPending?.playerId === oldLiar.playerId && action.type !== 'playFaceDown';
    const closes =
      !stillPending || action.playerId !== oldLiar.playerId || action.type === 'playCard';
    if (closes) {
      if (stillPending) result.state.liarPending = null;
      acceptLiar(result.state, oldLiar, result.events);
      if (
        action.type !== 'playCard' &&
        action.type !== 'playFaceDown' &&
        result.state.phase !== 'roundEnd'
      ) {
        // Robó o pasó: la carta boca abajo sigue arriba, oculta.
        result.state.faceDownTop = { ...oldLiar.announced };
      }
    }
  }
  return result;
}

function applyActionInner(input: GameState, action: Action): ApplyResult {
  const state = clone(input);
  ensureDefaults(state);
  const events: GameEvent[] = [];
  const player = state.players.find((p) => p.id === action.playerId);
  if (!player) return { error: 'Jugador no encontrado' };
  if (player.eliminated) return { error: 'Estás eliminado de esta ronda' };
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
    if (maybeEliminate(state, target, events)) maybeLastStanding(state, events);
    return { state, events };
  }

  // --- Retar al mentiroso ---
  if (action.type === 'challengeLiar') {
    const pending = state.liarPending;
    if (!pending) return { error: 'No hay jugada boca abajo que retar' };
    if (pending.playerId === player.id) return { error: 'No te puedes retar a ti mismo' };
    const liar = state.players.find((p) => p.id === pending.playerId);
    if (!liar) return { error: 'El jugador retado ya no está' };
    const real = topCard(state);
    const lied = !announcementIsTrue(pending.announced, real);
    events.push({ type: 'liarRevealed', playerId: liar.id, challengerId: player.id, card: real, lied });
    state.liarPending = null;
    state.faceDownTop = null;
    state.lastLiar = {
      playerId: liar.id,
      challengerId: player.id,
      announced: { ...pending.announced },
      card: { ...real },
      lied,
      outcome: lied ? 'lie' : 'truth',
    };
    if (!lied) {
      // Decía verdad: el acusador roba 4 y el efecto anunciado se queda.
      const n = drawCards(state, player, 4, events);
      events.push({ type: 'drewCards', playerId: player.id, count: n, penalty: true });
      maybeEliminate(state, player, events);
      if (state.pendingWinnerId === liar.id && state.pendingDraw === 0) {
        endRound(state, liar.id, events);
      } else {
        maybeLastStanding(state, events);
      }
      return { state, events };
    }
    // Mintió: roba 4 y se cancela el efecto anunciado.
    const n = drawCards(state, liar, 4, events);
    events.push({ type: 'drewCards', playerId: liar.id, count: n, penalty: true });
    const liarEliminated = maybeEliminate(state, liar, events);
    if (pending.penaltyAdded > 0) {
      state.pendingDraw -= pending.penaltyAdded;
      if (state.pendingDraw <= 0) {
        state.pendingDraw = 0;
        state.pendingKind = null;
        state.lastPenaltyValue = 0;
        state.pendingFromId = null;
      } else {
        // Queda castigo anterior: se aproxima su último valor con el menor
        // entre el anunciado y lo que queda, y el mentiroso queda como
        // remitente (a él regresaría un wildNoU).
        state.lastPenaltyValue = Math.min(state.lastPenaltyValue, state.pendingDraw);
        state.pendingKind =
          state.lastPenaltyValue === 4
            ? 'wild4'
            : state.lastPenaltyValue === 6
              ? 'draw6'
              : state.lastPenaltyValue === 10
                ? 'draw10'
                : state.lastPenaltyValue === 2
                  ? 'draw2'
                  : 'stack';
        state.pendingFromId = liar.id;
      }
    }
    if (pending.reversed) {
      state.direction = (state.direction * -1) as 1 | -1;
      events.push({ type: 'directionChanged', direction: state.direction });
    }
    // La mesa queda como la carta real: su color si tiene; si era comodín,
    // el color anunciado se cancela y vuelve el de antes del farol.
    state.currentColor = real.color ?? pending.previousColor;
    if (state.pendingWinnerId === liar.id) state.pendingWinnerId = null;
    state.speedRemaining = 0;
    if (liarEliminated && maybeLastStanding(state, events)) return { state, events };
    const liarIndex = state.players.findIndex((p) => p.id === liar.id);
    state.phase = state.pendingDraw > 0 ? 'awaitingStack' : 'awaitingPlay';
    state.drawnCardId = null;
    if (state.pendingDraw > 0 && !liarEliminated) {
      // Quedaba castigo de antes del farol: el mentiroso no se lo salta,
      // lo enfrenta él (apila o roba), no el siguiente.
      state.turnIndex = liarIndex;
    } else {
      // El turno pasa al siguiente del mentiroso en la dirección
      // resultante: al que le tocaba, al saltado o al de la reversa.
      state.turnIndex = advanceIndex(state, liarIndex, 1);
    }
    events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
    return { state, events };
  }

  // Acciones de turno
  const isTurn = state.players[state.turnIndex]?.id === action.playerId;
  if (!isTurn) return { error: 'No es tu turno' };
  closeUnoWindowIfTurnAction(state, action.playerId);

  // --- Robar ---
  if (action.type === 'drawCard') {
    if (state.phase === 'awaitingDrawPlay') return { error: 'Ya robaste; baja la carta o pasa' };
    // Cadena speed fallida: robas las cartas que te faltaban y termina tu
    // turno; el castigo acumulado en la cadena pasa al siguiente.
    if (state.speedRemaining > 0) {
      const count = state.speedRemaining;
      state.speedRemaining = 0;
      const n = drawCards(state, player, count, events);
      events.push({ type: 'drewCards', playerId: player.id, count: n, penalty: true });
      const eliminated = maybeEliminate(state, player, events);
      if (eliminated && maybeLastStanding(state, events)) return { state, events };
      state.phase = state.pendingDraw > 0 ? 'awaitingStack' : 'awaitingPlay';
      state.drawnCardId = null;
      state.turnIndex = advanceIndex(state, state.turnIndex, 1);
      events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
      return { state, events };
    }
    if (state.pendingDraw > 0) {
      const count = state.pendingDraw;
      state.pendingDraw = 0;
      state.pendingKind = null;
      state.lastPenaltyValue = 0;
      state.pendingFromId = null;
      const n = drawCards(state, player, count, events);
      events.push({ type: 'drewCards', playerId: player.id, count: n, penalty: true });
      const eliminated = maybeEliminate(state, player, events);
      if (state.pendingWinnerId && state.pendingWinnerId !== player.id) {
        // Aunque quien robó se elimine, se cuentan los puntos igual.
        endRound(state, state.pendingWinnerId, events);
        return { state, events };
      }
      if (state.pendingWinnerId === player.id) {
        // Tu propio castigo regresó a ti (wildNoU): ya tienes cartas, no ganas.
        state.pendingWinnerId = null;
      }
      if (eliminated && maybeLastStanding(state, events)) return { state, events };
      state.phase = 'awaitingPlay';
      state.drawnCardId = null;
      state.turnIndex = advanceIndex(state, state.turnIndex, 1);
      events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
      return { state, events };
    }
    // Robo sin castigo. Regla de la casa (defecto) y Sin piedad: comer
    // hasta que salga una jugable; las no jugables se quedan en tu mano y
    // la última, la jugable, puedes bajarla o quedártela y pasar. Con la
    // regla apagada se juega oficial Mattel: robar solo 1.
    const drawUntilPlayable =
      state.config.modes.noMercy || state.config.houseRules.drawUntilPlayable;
    let total = 0;
    let playable: Card | null = null;
    while (true) {
      const n = drawCards(state, player, 1, events);
      if (n === 0) break;
      total += n;
      // En Sin piedad, llegar a 25 elimina aunque esa carta fuera jugable.
      if (state.config.modes.noMercy && player.hand.length >= 25) break;
      const drawn = player.hand[player.hand.length - 1];
      if (isPlayable(state, drawn)) {
        playable = drawn;
        break;
      }
      if (!drawUntilPlayable) break;
    }
    state.drawnCount = total;
    events.push({ type: 'drewCards', playerId: player.id, count: total, penalty: false });
    const eliminated = maybeEliminate(state, player, events);
    if (eliminated) {
      if (maybeLastStanding(state, events)) return { state, events };
      state.phase = 'awaitingPlay';
      state.drawnCardId = null;
      state.drawnCount = 0;
      state.turnIndex = advanceIndex(state, state.turnIndex, 1);
      events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
      return { state, events };
    }
    if (playable) {
      state.phase = 'awaitingDrawPlay';
      state.drawnCardId = playable.id;
    } else {
      if (total === 0 && drawUntilPlayable) {
        // Mazo agotado y todo está en manos: sin esto nadie podría bajar
        // nunca y la ronda se trabaría. El color vigente rota al
        // siguiente cada vez que alguien se queda sin poder robar.
        const next = COLORS[(COLORS.indexOf(state.currentColor) + 1) % COLORS.length];
        state.currentColor = next;
        events.push({ type: 'deckExhausted', color: next });
      }
      state.phase = 'awaitingPlay';
      state.drawnCardId = null;
      // drawnCount se conserva para que la mesa muestre cuánto comió;
      // se reinicia en el siguiente robo o al bajar carta.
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
    state.drawnCount = 0;
    state.turnIndex = advanceIndex(state, state.turnIndex, 1);
    events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
    return { state, events };
  }

  // --- Bajar boca abajo (modo mentiroso) ---
  if (action.type === 'playFaceDown') {
    if (!state.config.modes.liar) return { error: 'El modo mentiroso no está activo' };
    if (state.speedRemaining > 0) return { error: 'En cadena speed no puedes bajar boca abajo' };
    if (state.phase === 'awaitingDrawPlay' && action.cardId !== state.drawnCardId) {
      return { error: 'Solo puedes bajar la carta que acabas de robar' };
    }
    const idx = player.hand.findIndex((c) => c.id === action.cardId);
    if (idx === -1) return { error: 'Esa carta no está en tu mano' };
    const problem = validateAnnouncement(state, action.announced);
    if (problem) return { error: problem };
    const announced: AnnouncedCard = { ...action.announced };
    const previousColor = state.currentColor;
    const previousPendingDraw = state.pendingDraw;
    const [real] = player.hand.splice(idx, 1);
    state.discardPile.push(real);
    state.drawnCardId = null;
    state.drawnCount = 0;
    state.faceDownTop = null;
    state.currentColor = announced.color!;
    events.push({ type: 'liarPlayed', playerId: player.id, announced: { ...announced } });
    if (announced.kind === 'wild' || announced.kind === 'wild4') {
      events.push({ type: 'colorChanged', color: state.currentColor, playerId: player.id });
    }
    refreshUnoWindow(state, player, player.calledUno);
    const pending: LiarPending = {
      playerId: player.id,
      announced,
      penaltyAdded: 0,
      reversed: false,
      skippedId: null,
      previousColor,
      previousPendingDraw,
    };
    const emptied = player.hand.length === 0;
    // El efecto anunciado se aplica de inmediato. Nota: anunciar 7 o 0 en
    // No Mercy no intercambia ni pasa manos (no hay objetivo en el anuncio).
    if (announced.kind === 'draw2' || announced.kind === 'wild4') {
      pending.penaltyAdded = announced.kind === 'draw2' ? 2 : 4;
      state.pendingDraw += pending.penaltyAdded;
      state.pendingKind = announced.kind;
      state.lastPenaltyValue = pending.penaltyAdded;
      state.pendingFromId = player.id;
      state.phase = 'awaitingStack';
      state.turnIndex = advanceIndex(state, state.turnIndex, 1);
    } else if (announced.kind === 'skip') {
      const skippedIdx = advanceIndex(state, state.turnIndex, 1);
      pending.skippedId = state.players[skippedIdx].id;
      events.push({ type: 'skipped', playerId: pending.skippedId });
      state.phase = 'awaitingPlay';
      state.turnIndex = advanceIndex(state, state.turnIndex, 2);
    } else if (announced.kind === 'reverse') {
      state.direction = (state.direction * -1) as 1 | -1;
      pending.reversed = true;
      events.push({ type: 'directionChanged', direction: state.direction });
      state.phase = 'awaitingPlay';
      state.turnIndex =
        alivePlayers(state).length === 2 ? state.turnIndex : advanceIndex(state, state.turnIndex, 1);
    } else {
      state.phase = 'awaitingPlay';
      state.turnIndex = advanceIndex(state, state.turnIndex, 1);
    }
    if (emptied) {
      // La victoria espera a que pase la ventana de reto (o a que roben
      // el castigo anunciado, si lo hay).
      state.pendingWinnerId = player.id;
      state.unoWindow = null;
    }
    state.liarPending = pending;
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
          state.pendingDraw > 0 && state.speedRemaining === 0
            ? 'Ante un castigo solo puedes apilar una carta de castigo que alcance, usar NoU o robar'
            : 'Esa carta no coincide con el color, número o símbolo',
      };
    }
    const wild = isWildKind(card.kind);
    if (wild && !action.chosenColor) return { error: 'Elige un color' };
    const needsTarget =
      card.kind === 'swap' ||
      card.kind === 'swapOne' ||
      (card.kind === 'number' && card.value === 7 && state.config.modes.noMercy);
    let target: PlayerState | undefined;
    if (needsTarget) {
      target = state.players.find((p) => p.id === action.targetId);
      if (!target || target.id === player.id || target.eliminated) {
        return { error: 'Elige un jugador objetivo' };
      }
    }
    let giveCard: Card | undefined;
    if (card.kind === 'swapOne') {
      if (target!.hand.length === 0) return { error: 'Ese jugador no tiene cartas' };
      giveCard = player.hand.find((c) => c.id === action.giveCardId);
      if (!giveCard || giveCard.id === card.id) {
        return { error: 'Elige otra carta de tu mano para entregar' };
      }
    }

    const pendingBefore = state.pendingDraw;
    const speedBefore = state.speedRemaining;
    player.hand.splice(idx, 1);
    state.discardPile.push(card);
    state.drawnCardId = null;
    state.drawnCount = 0;
    state.faceDownTop = null;
    events.push({ type: 'cardPlayed', playerId: player.id, card, chosenColor: action.chosenColor });
    if (wild) {
      state.currentColor = action.chosenColor!;
      events.push({ type: 'colorChanged', color: state.currentColor, playerId: player.id });
    } else if (card.color) {
      state.currentColor = card.color;
    }
    refreshUnoWindow(state, player, player.calledUno);

    // Cadena speed: bajar una speed suma su valor-1 extra; cualquier otra
    // carta de la cadena descuenta 1. Si quedan cartas por bajar, el turno
    // se queda contigo y los efectos de avance/salto esperan a completarla
    // (la dirección sí cambia de inmediato).
    let speedRemaining = speedBefore;
    if (card.kind === 'speed2' || card.kind === 'speed3') {
      const value = card.kind === 'speed2' ? 2 : 3;
      speedRemaining = (speedBefore > 0 ? speedBefore - 1 : 0) + (value - 1);
    } else if (speedBefore > 0) {
      speedRemaining = speedBefore - 1;
    }
    state.speedRemaining = speedRemaining;
    if (speedBefore > 0 || card.kind === 'speed2' || card.kind === 'speed3') {
      events.push({ type: 'speedChain', playerId: player.id, remaining: speedRemaining });
    }
    const chainContinues = speedRemaining > 0 && player.hand.length > 0;

    const emptied = player.hand.length === 0;
    let advanceSteps = 1;
    let specialTurnIndex: number | null = null;
    let stayTurn = chainContinues;

    // Efectos por tipo de carta. Los intercambios/pases de manos y el
    // wildPowerReverse se aplican de inmediato aunque la cadena continúe.
    if (card.kind === 'swap' || (card.kind === 'number' && card.value === 7 && state.config.modes.noMercy)) {
      // Intercambiar manos (carta base) y el 7 de No Mercy.
      [player.hand, target!.hand] = [target!.hand, player.hand];
      player.calledUno = false;
      target!.calledUno = false;
      state.unoWindow = player.hand.length === 1 ? { playerId: player.id, called: false } : null;
      events.push({ type: 'handsSwapped', playerId: player.id, targetId: target!.id });
      if (target!.hand.length === 0) {
        endRound(state, target!.id, events);
        return { state, events };
      }
      if (player.hand.length === 0) {
        endRound(state, player.id, events);
        return { state, events };
      }
    } else if (card.kind === 'swapOne') {
      // Intercambio simultáneo de una carta: entregas la elegida y tomas
      // una a ciegas de la mano objetivo.
      const giveIdx = player.hand.findIndex((c) => c.id === giveCard!.id);
      const [given] = player.hand.splice(giveIdx, 1);
      const rawTake = action.takeIndex ?? 0;
      const takeIdx =
        ((Math.floor(rawTake) % target!.hand.length) + target!.hand.length) % target!.hand.length;
      const [taken] = target!.hand.splice(takeIdx, 1);
      target!.hand.push(given);
      player.hand.push(taken);
      target!.calledUno = false;
      refreshUnoWindow(state, player, player.calledUno);
      events.push({ type: 'cardSwapped', playerId: player.id, targetId: target!.id });
    } else if (card.kind === 'passHands' || (card.kind === 'number' && card.value === 0 && state.config.modes.noMercy)) {
      passAllHands(state, events);
      state.unoWindow = player.hand.length === 1 ? { playerId: player.id, called: false } : null;
      // Quien quede con la mano vacía tras el pase gana la ronda (como en
      // el intercambio de manos: bajar tu última carta pasa la mano vacía
      // al siguiente y esa persona se queda sin cartas).
      const emptyHanded = alivePlayers(state).find((p) => p.hand.length === 0);
      if (emptyHanded) {
        endRound(state, emptyHanded.id, events);
        return { state, events };
      }
    } else if (card.kind === 'wildNoU') {
      // El castigo regresa a quien lo mandó, intacto; el turno vuelve a
      // esa persona y tú quedas como remitente. Sin remitente (castigo de
      // la carta inicial) regresa al jugador anterior en la dirección.
      const amount = state.pendingDraw;
      const fromId = state.pendingFromId;
      const targetIndex =
        fromId && state.players.some((p) => p.id === fromId && !p.eliminated)
          ? state.players.findIndex((p) => p.id === fromId)
          : moveIndex(state, state.turnIndex, -1, false);
      const returnedTo = state.players[targetIndex];
      state.pendingFromId = player.id;
      specialTurnIndex = targetIndex;
      events.push({ type: 'penaltyReturned', playerId: player.id, targetId: returnedTo.id, amount });
      if (emptied) {
        state.pendingWinnerId = player.id;
        state.unoWindow = null;
        if (alivePlayers(state).every((p) => p.hand.length === 0)) {
          endRound(state, player.id, events);
          return { state, events };
        }
      }
    } else if (card.kind === 'wildPowerReverse') {
      state.direction = (state.direction * -1) as 1 | -1;
      events.push({ type: 'directionChanged', direction: state.direction });
      // Todos los demás roban 1, en orden de la nueva dirección.
      const others: PlayerState[] = [];
      let cursor = state.turnIndex;
      for (let i = 0; i < alivePlayers(state).length - 1; i++) {
        cursor = moveIndex(state, cursor, 1, false);
        others.push(state.players[cursor]);
      }
      for (const other of others) {
        if (other.eliminated) continue;
        const n = drawCards(state, other, 1, events);
        events.push({ type: 'drewCards', playerId: other.id, count: n, penalty: true });
        maybeEliminate(state, other, events);
      }
      if (emptied || maybeLastStanding(state, events)) {
        if (state.phase !== 'roundEnd') endRound(state, player.id, events);
        return { state, events };
      }
      if (alivePlayers(state).length === 2) advanceSteps = 0; // juegas de nuevo
    } else if (penaltyValue(card.kind, pendingBefore) > 0 || STACK_FAMILY.has(card.kind)) {
      // Cartas de castigo (incl. familia stack y reverseDraw2).
      const value = penaltyValue(card.kind, pendingBefore);
      if (card.kind === 'reverseDraw2') {
        state.direction = (state.direction * -1) as 1 | -1;
        events.push({ type: 'directionChanged', direction: state.direction });
        // Con 2 jugadores el turno vuelve a ti y enfrentas tu propio +2,
        // salvo que te hayas quedado sin cartas: ahí el castigo va al otro.
        if (alivePlayers(state).length === 2 && !emptied) advanceSteps = 0;
      }
      if (value > 0) {
        state.pendingDraw += value;
        state.pendingKind = penaltyCategory(card.kind);
        state.lastPenaltyValue = value;
        state.pendingFromId = player.id;
      } else {
        // wildStackNumber sin castigo pendiente: iguala 0, solo cambia color.
        state.pendingKind = null;
        state.lastPenaltyValue = 0;
        state.pendingFromId = null;
      }
    } else if (card.kind === 'skip') {
      if (!chainContinues) {
        const skippedIdx = advanceIndex(state, state.turnIndex, 1);
        events.push({ type: 'skipped', playerId: state.players[skippedIdx].id });
        advanceSteps = 2;
      }
    } else if (card.kind === 'reverseSkip') {
      state.direction = (state.direction * -1) as 1 | -1;
      events.push({ type: 'directionChanged', direction: state.direction });
      if (!chainContinues) {
        const skippedIdx = advanceIndex(state, state.turnIndex, 1);
        events.push({ type: 'skipped', playerId: state.players[skippedIdx].id });
        advanceSteps = 2; // con 2 jugadores, avanzar 2 es jugar de nuevo
      }
    } else if (card.kind === 'reverse') {
      state.direction = (state.direction * -1) as 1 | -1;
      events.push({ type: 'directionChanged', direction: state.direction });
      if (alivePlayers(state).length === 2) advanceSteps = 0; // actúa como Salta
    }

    // Quedarse sin cartas: con castigo pendiente el siguiente roba (o
    // apila) y luego se cuentan puntos; sin castigo, fin de ronda.
    if (player.hand.length === 0 && card.kind !== 'wildNoU') {
      state.speedRemaining = 0;
      if (state.pendingDraw > 0 && alivePlayers(state).every((p) => p.hand.length === 0)) {
        // Todos se vaciaron apilando: no queda quién robe el castigo.
        endRound(state, player.id, events);
        return { state, events };
      }
      if (state.pendingDraw > 0) {
        state.pendingWinnerId = player.id;
        state.unoWindow = null;
        state.phase = 'awaitingStack';
        state.turnIndex =
          specialTurnIndex ?? advanceIndex(state, state.turnIndex, Math.max(advanceSteps, 1));
        events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
        return { state, events };
      }
      endRound(state, player.id, events);
      return { state, events };
    }

    if (stayTurn) {
      // La cadena sigue: el turno no avanza aunque haya castigo acumulado.
      state.phase = 'awaitingPlay';
    } else {
      state.speedRemaining = 0;
      state.phase = state.pendingDraw > 0 ? 'awaitingStack' : 'awaitingPlay';
      state.turnIndex =
        specialTurnIndex ??
        (advanceSteps === 0 ? state.turnIndex : advanceIndex(state, state.turnIndex, advanceSteps));
    }
    events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
    return { state, events };
  }

  return { error: 'Acción desconocida' };
}

// ---------- Retirar jugador (expulsión por el anfitrión) ----------
// Sacar a alguien (desconectado que traba la partida o conectado que ya
// no va a seguir) nunca pierde cartas: su mano regresa al mazo de robo
// y se rebaraja. Si era su turno, el turno avanza al siguiente vivo en
// la dirección del juego; el castigo pendiente lo enfrenta ese
// siguiente. Si quedan menos de 2 vivos, la ronda termina con ganador.
export function removePlayer(input: GameState, playerId: string): ApplyResult {
  const state = clone(input);
  ensureDefaults(state);
  const events: GameEvent[] = [];
  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx === -1) return { error: 'Jugador no encontrado' };
  const removed = state.players[idx];
  const wasTurn = state.turnIndex === idx;
  const turnPlayerId = state.players[state.turnIndex]?.id;
  // Siguiente vivo con cartas en la dirección del juego, calculado antes
  // de retirar: con dirección -1 el siguiente es el de atrás, no el que
  // ocupa el índice tras el splice.
  let nextTurnId: string | null = null;
  if (wasTurn) {
    const n = state.players.length;
    for (let step = 1; step <= n; step++) {
      const cand = state.players[(((idx + step * state.direction) % n) + n) % n];
      if (cand.id !== playerId && !cand.eliminated && cand.hand.length > 0) {
        nextTurnId = cand.id;
        break;
      }
    }
  }
  // Sus cartas regresan al mazo y se rebaraja todo junto.
  const cardsReturned = removed.hand.length;
  if (cardsReturned > 0) {
    state.drawPile = shuffle([...state.drawPile, ...removed.hand], state);
    removed.hand = [];
  }
  state.players.splice(idx, 1);
  delete state.scores[playerId];
  if (state.unoWindow?.playerId === playerId) state.unoWindow = null;
  if (state.pendingWinnerId === playerId) state.pendingWinnerId = null;
  if (state.pendingFromId === playerId) state.pendingFromId = null;
  if (state.liarPending?.playerId === playerId) {
    // Expulsado a media ventana: ya no hay a quién retar, el anuncio vale
    // y la carta sigue oculta arriba del descarte.
    acceptLiar(state, state.liarPending, events);
    state.faceDownTop = { ...state.liarPending.announced };
    state.liarPending = null;
  }
  events.push({ type: 'playerRemoved', playerId, cardsReturned });
  const alive = alivePlayers(state);
  if (alive.length < 2) {
    if (alive.length === 1 && state.phase !== 'roundEnd') {
      endRound(state, alive[0].id, events);
    } else {
      state.phase = 'roundEnd';
    }
    return { state, events };
  }
  if (state.phase === 'roundEnd') return { state, events };
  if (wasTurn) {
    // El turno avanza al siguiente vivo; si quedó castigo pendiente lo
    // enfrenta él. La cadena speed y el robo del retirado se cancelan.
    const nextIdx = state.players.findIndex((p) => p.id === nextTurnId);
    state.turnIndex = nextIdx === -1 ? 0 : nextIdx;
    state.phase = state.pendingDraw > 0 ? 'awaitingStack' : 'awaitingPlay';
    state.drawnCardId = null;
    state.drawnCount = 0;
    state.speedRemaining = 0;
  } else {
    // El turno se queda con quien lo tenía (su índice pudo moverse).
    const keepIdx = state.players.findIndex((p) => p.id === turnPlayerId);
    if (keepIdx !== -1) state.turnIndex = keepIdx;
  }
  // El turno nunca debe quedar en un eliminado ni en una mano vacía
  // (p. ej. el ganador esperando castigo quedó solo con eliminados).
  const turnPlayer = state.players[state.turnIndex];
  if (turnPlayer.eliminated || turnPlayer.hand.length === 0) {
    let cursor = state.turnIndex;
    for (let i = 0; i < state.players.length; i++) {
      const p = state.players[cursor];
      if (!p.eliminated && p.hand.length > 0) break;
      cursor = (((cursor + state.direction) % state.players.length) + state.players.length) % state.players.length;
    }
    state.turnIndex = cursor;
  }
  if (wasTurn) {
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

// ---------- Vencimiento del turno (timer de la sala) ----------

/**
 * El jugador con el turno dejó vencer su tiempo: castigo de robar 1 carta
 * (si el mazo se agota, se baraja el descarte como en cualquier robo) y el
 * turno pasa al siguiente sin que el jugador elija nada. El castigo
 * pendiente (pendingDraw) NO se resuelve aquí: le sigue tocando al
 * siguiente jugador. Con 2 jugadores (o turno de uno solo) el mismo
 * comportamiento: roba 1 y le pasa al otro.
 *
 * La ventana de reto del modo mentiroso se cierra igual que con una acción
 * de turno normal: si vence el de alguien distinto al mentiroso, su farol
 * queda aceptado y la carta sigue oculta; si vence el del propio
 * mentiroso, la ventana queda abierta (como si hubiera robado o pasado). Y
 * si el mentiroso ya había ganado (bajó su última carta sin castigo), la
 * ronda termina con su victoria: el vencimiento no se aplica, como
 * cualquier otra acción de turno.
 */
export function applyTurnTimeout(input: GameState, playerId: string): ApplyResult {
  const oldLiar = input.liarPending ?? null;
  if (oldLiar && input.pendingWinnerId === oldLiar.playerId && (input.pendingDraw ?? 0) === 0) {
    const state = clone(input);
    ensureDefaults(state);
    const events: GameEvent[] = [];
    state.liarPending = null;
    acceptLiar(state, oldLiar, events);
    endRound(state, oldLiar.playerId, events);
    return { state, events };
  }
  const state = clone(input);
  ensureDefaults(state);
  const events: GameEvent[] = [];
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return { error: 'Jugador no encontrado' };
  if (player.eliminated) return { error: 'Estás eliminado de esta ronda' };
  if (state.phase === 'roundEnd') return { error: 'La ronda ya terminó' };
  if (state.players[state.turnIndex]?.id !== playerId) return { error: 'No es su turno' };
  closeUnoWindowIfTurnAction(state, playerId);
  // Castigo: roba exactamente 1 carta, jugable o no.
  const n = drawCards(state, player, 1, events);
  events.push({ type: 'drewCards', playerId, count: n, penalty: true });
  const eliminated = maybeEliminate(state, player, events);
  if (eliminated && maybeLastStanding(state, events)) return { state, events };
  // La cadena speed del vencido se cancela y el turno pasa al siguiente.
  state.speedRemaining = 0;
  state.drawnCardId = null;
  state.drawnCount = 0;
  state.turnIndex = advanceIndex(state, state.turnIndex, 1);
  events.push({ type: 'turnTimeout', playerId });
  events.push({ type: 'turnChanged', playerId: state.players[state.turnIndex].id });
  if (oldLiar && playerId !== oldLiar.playerId && state.liarPending?.playerId === oldLiar.playerId) {
    // Vence el turno de otro: la ventana de reto cierra y el anuncio vale.
    state.liarPending = null;
    acceptLiar(state, oldLiar, events);
    // La carta boca abajo sigue arriba, oculta: se coincide contra el anuncio.
    state.faceDownTop = { ...oldLiar.announced };
  }
  return { state, events };
}
