import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { UnaTransport } from './transport';
import { motion, AnimatePresence } from 'motion/react';
import type { Card, CardKind, Color } from '@una/engine';
import { GAME_NAME, GAME_TAGLINE } from './config';
import type { Announcement, ChatMessage, GameEventMsg, GameView, HouseRulesConfig, ModesConfig, PacksConfig, ReactionMsg, RoomView } from './types';

const AVATARS = ['🦊', '🐼', '🦁', '🐸', '🦄', '🐙', '🦉', '🐯', '🦖', '🐰', '🤖', '👽'];
const QUICK_EMOJIS = ['😂', '😱', '🔥', '👏', '😈', '🥳', '💀', '❤️', '🎉', '🙈'];
/** Reacciones a un toque (botón flotante 😀), espejo de la lista del servidor. */
const REACTIONS = ['😂', '😱', '😡', '👏', '🔥', '💀', '🤥', '🎉'];
const COLOR_NAMES: Record<Color, string> = { red: 'ROJO', yellow: 'AMARILLO', green: 'VERDE', blue: 'AZUL' };
const COLOR_HEX: Record<Color, string> = { red: '#e84118', yellow: '#f39c12', green: '#079992', blue: '#1e3791' };

interface Session { code: string; playerId: string; token: string; name: string; avatar: string }

/**
 * Sesiones guardadas por código de sala: salir al menú o cerrar la
 * pestaña no pierde el asiento; al volver con el link/código se manda
 * el token y se recupera el mismo lugar (y la mano). Se guarda un mapa
 * para poder crear otra sala y aún así regresar a la anterior.
 */
function loadSessions(): Record<string, Session> {
  try {
    const raw = localStorage.getItem('una-sessions');
    const parsed = raw ? JSON.parse(raw) as Record<string, Session> : {};
    const sessions: Record<string, Session> = {};
    for (const [code, session] of Object.entries(parsed)) {
      if (session && session.code && session.token) sessions[code.toUpperCase()] = session;
    }
    // Migración de la sesión única de versiones anteriores.
    const legacyRaw = localStorage.getItem('una-session');
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Session;
      if (legacy?.code && legacy?.token && !sessions[legacy.code.toUpperCase()]) {
        sessions[legacy.code.toUpperCase()] = legacy;
      }
    }
    return sessions;
  } catch {
    return {};
  }
}

function sessionFor(code: string): Session | null {
  return loadSessions()[code.trim().toUpperCase()] ?? null;
}

function saveSession(session: Session): void {
  try {
    const sessions = loadSessions();
    sessions[session.code.toUpperCase()] = session;
    localStorage.setItem('una-sessions', JSON.stringify(sessions));
    localStorage.setItem('una-session', JSON.stringify(session));
  } catch { /* almacenamiento no disponible */ }
}

function latestSession(): Session | null {
  try {
    const raw = localStorage.getItem('una-session');
    if (raw) {
      const session = JSON.parse(raw) as Session;
      if (session?.code && session?.token) return session;
    }
  } catch { /* se ignora */ }
  const sessions = Object.values(loadSessions());
  return sessions[sessions.length - 1] ?? null;
}
interface Toast { id: number; text: string }
interface FloatEmoji { id: number; emoji: string; left: number }
interface ActiveReaction { id: string; playerId: string; emoji: string }

/** Selector en pasos: objetivo → carta a entregar → color, o el farol mentiroso. */
type PickerState =
  | { mode: 'target'; card: Card; purpose: 'swapHands' | 'swapOne' | 'seven' }
  | { mode: 'give'; card: Card; targetId: string }
  | { mode: 'color'; card: Card; targetId?: string; giveCardId?: string }
  | { mode: 'liarChoice'; card: Card; canPlayNormal: boolean }
  | { mode: 'announce'; card: Card; announced: Announcement };

interface LiarReveal { playerId: string; challengerId: string; card: Card; lied: boolean }

const PACK_DEFS: { key: keyof PacksConfig; emoji: string; name: string; desc: string }[] = [
  { key: 'stack', emoji: '🧱', name: '¡Apílalo!', desc: 'Cartas STACK que devuelven el castigo a quien te lo mandó ↩️' },
  { key: 'swap', emoji: '🔀', name: '¡A intercambiar!', desc: 'Cambia una carta a ciegas o pasa todas las manos 🙌' },
  { key: 'reverse', emoji: '↩️', name: 'Reversa loca', desc: 'Reversa que salta, que roba +2 y el temido ¡NO U! 🚫' },
  { key: 'speed', emoji: '⚡', name: '¡Velocidad!', desc: 'Baja 2 o 3 cartas en cadena… o roba la diferencia 😬' },
];

const MODE_DEFS: { key: keyof ModesConfig; emoji: string; name: string; desc: string }[] = [
  { key: 'liar', emoji: '🤫', name: 'Modo mentiroso', desc: 'Baja boca abajo anunciando lo que quieras… si te cachan, robas' },
  { key: 'noMercy', emoji: '💀', name: 'Sin piedad', desc: 'Castigos +6/+10, el 7 intercambia manos, el 0 las pasa y con 25 cartas mueres' },
];

function cardSymbol(card: Card): string {
  switch (card.kind) {
    case 'number': return String(card.value);
    case 'skip': return '⊘';
    case 'reverse': return '↺';
    case 'draw2': return '+2';
    case 'wild': return '★';
    case 'wild4': return '+4';
    case 'swap': return '⇄';
    case 'stack1': return '↩+1';
    case 'stack2': return '↩+2';
    case 'wildStack3': return '↩+3';
    case 'wildStackNumber': return '↩#';
    case 'swapOne': return '⇄1';
    case 'passHands': return '🙌';
    case 'reverseSkip': return '↺⊘';
    case 'reverseDraw2': return '↺+2';
    case 'wildNoU': return '🚫';
    case 'wildPowerReverse': return '💥↺';
    case 'speed2': return '⚡×2';
    case 'speed3': return '⚡×3';
    case 'draw6': return '+6';
    case 'draw10': return '+10';
  }
}

/** Etiqueta de texto de la carta (las de pack/modo llevan la suya). */
function cardLabel(card: Card): string {
  switch (card.kind) {
    case 'stack1': return 'STACK +1';
    case 'stack2': return 'STACK +2';
    case 'wildStack3': return 'STACK +3';
    case 'wildStackNumber': return 'STACK NÚM.';
    case 'swapOne': return 'INTERCAMBIA 1';
    case 'passHands': return 'PASA MANOS';
    case 'reverseSkip': return 'REVERSA+SALTA';
    case 'reverseDraw2': return 'REVERSA +2';
    case 'wildNoU': return '¡NO U!';
    case 'wildPowerReverse': return 'POWER REVERSA';
    case 'speed2': return 'VELOCIDAD ×2';
    case 'speed3': return 'VELOCIDAD ×3';
    case 'draw6': return 'ROBA +6';
    case 'draw10': return 'ROBA +10';
    case 'swap': return 'INTERCAMBIO';
    default: return card.color ? COLOR_NAMES[card.color] : 'COMODÍN';
  }
}

/** De qué pack/modo es la carta: borde y brillo propios + insignia. */
function cardPack(card: Card): { cls: string; badge: string } | null {
  switch (card.kind) {
    case 'stack1': case 'stack2': case 'wildStack3': case 'wildStackNumber':
      return { cls: 'pack-stack', badge: '🧱' };
    case 'swap': case 'swapOne': case 'passHands':
      return { cls: 'pack-swap', badge: '🔀' };
    case 'reverseSkip': case 'reverseDraw2': case 'wildNoU': case 'wildPowerReverse':
      return { cls: 'pack-reverse', badge: '↩️' };
    case 'speed2': case 'speed3':
      return { cls: 'pack-speed', badge: '⚡' };
    case 'draw6': case 'draw10':
      return { cls: 'pack-nomercy', badge: '💀' };
    default:
      return null;
  }
}

function GameCard({ card, size = '', className = '', style, onClick }: {
  card: Card; size?: string; className?: string; style?: React.CSSProperties; onClick?: () => void;
}) {
  const colorClass = card.kind === 'draw6' || card.kind === 'draw10'
    ? 'card-nomercy-wild'
    : card.color ? `card-${card.color}` : 'card-wild';
  const symbol = cardSymbol(card);
  const label = cardLabel(card);
  const pack = cardPack(card);
  const long = [...symbol].length > 2;
  return (
    <div
      className={`game-card ${colorClass} ${pack?.cls ?? ''} ${size} ${className}`}
      style={style}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      aria-label={card.color ? `${COLOR_NAMES[card.color]} ${label}` : label}
    >
      <span className={`corner tl ${long ? 'long-corner' : ''}`}>{symbol}</span>
      {pack && <span className="pack-badge" aria-hidden>{pack.badge}</span>}
      <span className={`symbol ${long ? 'long' : ''}`}>{symbol}</span>
      <span className={`corner br ${long ? 'long-corner' : ''}`}>{symbol}</span>
      <span className={`color-tag ${label.length > 10 ? 'long-tag' : ''}`}>{label}</span>
    </div>
  );
}

/** Carta misteriosa boca abajo del modo mentiroso. */
function MysteryCard({ size = 'big' }: { size?: string }) {
  return (
    <div className={`game-card card-mystery ${size}`} aria-label="Carta boca abajo">
      <span className="corner tl">🤫</span>
      <span className="symbol mystery-q">?</span>
      <span className="corner br">🤫</span>
      <span className="color-tag">¿SERÁ VERDAD?</span>
    </div>
  );
}

function announcedLabel(a: Announcement): string {
  const color = a.color ? COLOR_NAMES[a.color] : null;
  switch (a.kind) {
    case 'number': return `${color ?? ''} ${a.value ?? '?'}`.trim();
    case 'skip': return `${color ?? ''} SALTA ⊘`.trim();
    case 'reverse': return `${color ?? ''} REVERSA ↺`.trim();
    case 'draw2': return `${color ?? ''} +2`.trim();
    case 'wild': return color ? `COMODÍN ★ ${color}` : 'COMODÍN ★';
    case 'wild4': return color ? `COMODÍN +4 ${color}` : 'COMODÍN +4';
    default: return `${color ?? ''} ${a.kind}`.trim();
  }
}

/**
 * Anuncio por defecto sensato: algo que encaja con la mesa (color vigente y
 * lo que hay arriba), para que el farol no se note a leguas.
 */
function defaultAnnouncement(game: GameView): Announcement {
  if (game.pendingDraw > 0) {
    return game.pendingKind === 'wild4' || game.pendingDraw > 2
      ? { color: game.currentColor, kind: 'wild4' }
      : { color: game.currentColor, kind: 'draw2' };
  }
  const top = game.liarPending?.announced
    ?? { color: game.topCard.color, kind: game.topCard.kind, value: game.topCard.value };
  if (top.kind === 'number') return { color: game.currentColor, kind: 'number', value: top.value ?? 5 };
  if (top.kind === 'skip' || top.kind === 'reverse' || top.kind === 'draw2') {
    return { color: game.currentColor, kind: top.kind };
  }
  return { color: game.currentColor, kind: 'number', value: 5 };
}

/** Indicador claro del sentido de juego, junto a la pila de descarte. */
function DirectionArrow({ direction }: { direction: 1 | -1 }) {
  const clockwise = direction === 1;
  return (
    <div className="direction-indicator" aria-label={clockwise ? 'Sentido del juego: a la derecha' : 'Sentido del juego: a la izquierda'}>
      <span className={`direction-arrow ${clockwise ? 'cw' : 'ccw'}`} aria-hidden>
        {clockwise ? '↻' : '↺'}
      </span>
    </div>
  );
}

/** Medidor de peligro Sin piedad: verde tranquilo, amarillo ojo, rojo a morir. */
function DangerMeter({ count }: { count: number }) {
  const pct = Math.min(100, (count / 25) * 100);
  const level = count >= 20 ? 'red' : count >= 15 ? 'yellow' : 'green';
  return (
    <span className="danger-meter" role="img" aria-label={`${count} de 25 cartas`}>
      <span className={`danger-fill ${level}`} style={{ width: `${pct}%` }} />
      <span className="danger-label">{count}/25</span>
    </span>
  );
}

/**
 * ¿El anuncio encaja con la mesa? Espejo amable de la validación del
 * servidor, para marcar en el selector lo que no se puede anunciar.
 */
function announcementLegal(game: GameView, a: Announcement): boolean {
  if (!a.color) return false;
  if (game.pendingDraw > 0) {
    const last = game.pendingKind === 'wild4' ? 4 : game.pendingKind === 'stack' ? 1 : 2;
    const value = a.kind === 'draw2' ? 2 : a.kind === 'wild4' ? 4 : 0;
    return value > 0 && value >= last;
  }
  if (a.kind === 'wild' || a.kind === 'wild4') return true;
  if (a.color === game.currentColor) return true;
  const topKind: CardKind = game.liarPending?.announced.kind ?? game.topCard.kind;
  const topValue = game.liarPending?.announced.value ?? game.topCard.value;
  if (a.kind === 'number' && topKind === 'number') return a.value === topValue;
  return a.kind === topKind && a.kind !== 'number';
}

const MODE_HELP: Record<keyof ModesConfig | 'house', { title: string; lines: string[] }> = {
  liar: {
    title: '🤫 Modo mentiroso',
    lines: [
      'En tu turno toca cualquier carta y elige bajarla boca abajo anunciando qué es: número, salta, reversa, +2, comodín o comodín +4.',
      'El anuncio tiene que encajar con la mesa (color vigente, mismo número o símbolo, o comodín). La carta real puede ser otra cosa… 🤥',
      'El efecto anunciado se aplica de inmediato, como si fuera esa carta.',
      'Cualquiera menos quien bajó puede gritar ¡MENTIRA! hasta que el siguiente complete su jugada. Sin reloj: la ventana cierra al jugar, robar o pasar.',
      'Si mintió: roba 4, el efecto se cancela y la mesa queda como la carta real. Si decía verdad: el acusador roba 4.',
      'Si nadie reta, la jugada vale como anunciada y la carta nunca se revela.',
      '¿Tu última carta boca abajo? Tu victoria espera: si nadie reta antes de que el siguiente juegue, ganas la ronda.',
      'Ante un castigo solo puedes anunciar +2 o comodín +4 que alcance a apilar.',
      'Al robar sin castigo rige la regla de la casa: comes hasta que salga jugable (o solo 1 si el anfitrión la apagó); tras comer, solo la última carta puede bajar, también boca abajo.',
    ],
  },
  house: {
    title: '🏠 Reglas de la casa',
    lines: [
      '🍽️ Comer hasta que salga jugable (como en casa): si no tienes carta que encaje, tocas el mazo y sigues comiendo hasta que salga una del color vigente o que coincida por número/símbolo (los comodines siempre encajan).',
      'Las cartas que comiste se quedan en tu mano. La última, la jugable, puedes bajarla en ese momento o quedártela y pasar.',
      'Si el anfitrión apaga el interruptor en el lobby, se juega con la regla oficial: robar solo 1 carta, bajarla si sirve y si no, pasa el turno.',
      'En Sin piedad siempre se come hasta que salga jugable, con el interruptor como esté.',
      'Ante un castigo (+2, +4, +6, +10…) no se come hasta jugable: apilas si puedes o robas todo el acumulado.',
      'Salir al menú o cerrar la pestaña no te saca de la sala: tu asiento y tu mano quedan guardados y regresas con el mismo link o código.',
    ],
  },
  noMercy: {
    title: '💀 Sin piedad',
    lines: [
      'Castigos comodín +6 y +10: se apilan solo con igual o mayor (+10 solo con +10). Quien no apila roba todo el acumulado.',
      'El 7 intercambia tu mano completa con quien elijas. El 0 pasa todas las manos en la dirección del juego.',
      'Al robar sin castigo, sigues robando hasta que salga una carta jugable; las demás se quedan en tu mano.',
      'Con 25 cartas en mano quedas eliminado 💀 y tu mano vuelve al mazo. El medidor te avisa: verde, amarillo y rojo.',
      'Gana quien se quede sin cartas o el último en pie. Ojo: si tu última carta es un 7 o un 0, la mano vacía pasa a otro… ¡y gana esa persona!',
      'Si el mazo se agota, el color vigente rota solo para que la ronda no se trabe.',
    ],
  },
};

/**
 * ¿Se puede bajar normal (de cara)? legalCardIds ya dice qué tocar; en modo
 * mentiroso incluye también el farol, así que aquí se distingue la bajada
 * honesta por color/tipo/valor o por respuesta a un castigo.
 */
function isNormallyPlayable(card: Card, game: GameView): boolean {
  if (game.phase === 'awaitingDrawPlay' && card.id !== game.drawnCardId) return false;
  if (card.kind === 'wildNoU') return game.pendingDraw > 0; // solo ante castigo
  if (game.pendingDraw > 0) {
    switch (game.pendingKind) {
      case 'wild4': return card.kind === 'wild4' || card.kind.startsWith('wildStack');
      case 'draw6': return card.kind === 'draw6' || card.kind === 'draw10';
      case 'draw10': return card.kind === 'draw10';
      case 'stack':
        return card.kind.startsWith('stack') || card.kind.startsWith('wildStack')
          || card.kind === 'draw2' || card.kind === 'wild4';
      case 'reverseDraw2':
        return card.kind === 'reverseDraw2' || card.kind === 'draw2' || card.kind === 'wild4';
      default: // draw2
        return card.kind === 'draw2' || card.kind === 'wild4'
          || card.kind.startsWith('stack') || card.kind.startsWith('wildStack')
          || card.kind === 'reverseDraw2';
    }
  }
  if (!card.color) return true; // comodines y cartas especiales sin color
  if (card.color === game.currentColor) return true;
  const topKind: CardKind = game.liarPending?.announced.kind ?? game.topCard.kind;
  const topValue = game.liarPending?.announced.value ?? game.topCard.value;
  if (card.kind === 'number' && topKind === 'number') return card.value === topValue;
  return card.kind === topKind && card.kind !== 'number';
}

function Logo({ big = false }: { big?: boolean }) {
  const letters = GAME_NAME.split('');
  const colors = ['#ff4757', '#ffa502', '#ffd32a', '#2ed573', '#1e90ff', '#e056fd'];
  return (
    <div className={`font-black tracking-tight ${big ? 'text-7xl sm:text-8xl' : 'text-3xl'}`} aria-label={GAME_NAME}>
      {letters.map((l, i) => (
        <span key={i} className="logo-letter" style={{ color: colors[i % colors.length], animationDelay: `${i * 0.12}s` }}>
          {l}
        </span>
      ))}
    </div>
  );
}

// Soniditos con WebAudio, sin archivos
function useSounds(enabled: boolean) {
  const ctxRef = useRef<AudioContext | null>(null);
  return useCallback((kind: 'pop' | 'draw' | 'penalty' | 'uno' | 'win' | 'chat'
    | 'shh' | 'lie' | 'truth' | 'eliminated' | 'swap' | 'speed' | 'return'
    | 'danger' | 'flip' | 'passHands' | 'accepted') => {
    if (!enabled) return;
    try {
      ctxRef.current ??= new AudioContext();
      const ctx = ctxRef.current;
      if (ctx.state === 'suspended') void ctx.resume();
      const notes: Record<string, number[]> = {
        pop: [520, 780], draw: [330], penalty: [220, 185, 147],
        uno: [659, 880, 1318], win: [523, 659, 784, 1046, 1318], chat: [880],
        shh: [1568, 1175], lie: [740, 587, 466, 370], truth: [523, 659, 784],
        eliminated: [392, 330, 262, 196], swap: [440, 660, 440],
        speed: [784, 988, 1175, 1568], return: [988, 740, 1175],
        danger: [196, 196, 147], flip: [880, 1320], passHands: [587, 740, 880, 740],
        accepted: [659, 587],
      };
      const step = kind === 'speed' ? 0.055 : 0.09;
      notes[kind].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = kind === 'penalty' || kind === 'lie' || kind === 'eliminated' || kind === 'danger' ? 'sawtooth' : 'triangle';
        osc.frequency.value = freq;
        const t = ctx.currentTime + i * step;
        gain.gain.setValueAtTime(0.12, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t); osc.stop(t + 0.24);
      });
    } catch { /* sin sonido, sin problema */ }
  }, [enabled]);
}

export default function App() {
  const socketRef = useRef<UnaTransport | null>(null);
  const [view, setView] = useState<RoomView | null>(null);
  const [name, setName] = useState(() => localStorage.getItem('una-name') ?? '');
  const [avatar, setAvatar] = useState(() => localStorage.getItem('una-avatar') ?? AVATARS[0]);
  const [joinCode, setJoinCode] = useState(() => {
    const m = location.pathname.match(/\/sala\/([A-Za-z0-9]+)/);
    return m ? m[1].toUpperCase() : '';
  });
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [floats, setFloats] = useState<FloatEmoji[]>([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [reactionsOpen, setReactionsOpen] = useState(false);
  const [reactions, setReactions] = useState<ActiveReaction[]>([]);
  const [chatText, setChatText] = useState('');
  const [unread, setUnread] = useState(0);
  const [soundOn, setSoundOn] = useState(true);
  const [picker, setPicker] = useState<PickerState | null>(null);
  const [unoBanner, setUnoBanner] = useState<string | null>(null);
  const [liarReveal, setLiarReveal] = useState<LiarReveal | null>(null);
  const liarRevealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [helpMode, setHelpMode] = useState<keyof ModesConfig | 'house' | null>(null);
  const [eliminatedBanner, setEliminatedBanner] = useState<string | null>(null);
  const [passBanner, setPassBanner] = useState<string | null>(null);
  const [flashKey, setFlashKey] = useState(0);
  const [savedSession, setSavedSession] = useState<Session | null>(() => latestSession());
  const [turnTick, setTurnTick] = useState(0);
  const turnTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const playSound = useSounds(soundOn);
  const viewRef = useRef<RoomView | null>(null);
  viewRef.current = view;

  const toast = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3400);
  }, []);

  const spawnFloat = useCallback((emoji: string) => {
    const id = Date.now() + Math.random();
    setFloats((f) => [...f.slice(-8), { id, emoji, left: 8 + Math.random() * 84 }]);
    setTimeout(() => setFloats((f) => f.filter((x) => x.id !== id)), 2500);
  }, []);

  const playerName = useCallback((id: string) => {
    return viewRef.current?.players.find((p) => p.id === id)?.name ?? 'Alguien';
  }, []);

  useEffect(() => {
    const socket = new UnaTransport();
    socketRef.current = socket;
    socket.on('room:view', (v: RoomView) => setView(v));
    socket.on('chat:message', (msg: ChatMessage) => {
      setView((prev) => (prev ? { ...prev, chat: [...prev.chat.slice(-59), msg] } : prev));
      const trimmed = msg.text.trim();
      if ([...trimmed].length <= 2 && /\p{Extended_Pictographic}/u.test(trimmed)) spawnFloat(trimmed);
      if (!chatOpenRef.current && msg.playerId !== viewRef.current?.youId) {
        setUnread((u) => u + 1);
        playSoundRef.current('chat');
      }
    });
    socket.on('game:events', (events: GameEventMsg[]) => {
      for (const ev of events) {
        if (ev.type === 'cardPlayed') {
          playSoundRef.current(
            ev.card.kind === 'draw6' || ev.card.kind === 'draw10' ? 'danger' : 'pop',
          );
          if (ev.card.kind === 'draw6' || ev.card.kind === 'draw10') spawnFloat('💀');
        }
        if (ev.type === 'drewCards') {
          playSoundRef.current(ev.penalty ? 'penalty' : 'draw');
          if (!ev.penalty && ev.count > 1) {
            toast(`🍽️ ${playerName(ev.playerId)} comió ${ev.count} cartas hasta que salió una jugable`);
          }
        }
        if (ev.type === 'colorChanged') setFlashKey((k) => k + 1);
        if (ev.type === 'unoCalled') {
          playSoundRef.current('uno');
          setUnoBanner(`¡${GAME_NAME.replace(/[¡!]/g, '')}, ${playerName(ev.playerId)}!`);
          setTimeout(() => setUnoBanner(null), 1600);
        }
        if (ev.type === 'unoCaught') toast(`😱 ¡${playerName(ev.playerId)} cachó a ${playerName(ev.targetId)}! Roba 2`);
        if (ev.type === 'handsSwapped') {
          playSoundRef.current('swap');
          toast(`⇄ ¡${playerName(ev.playerId)} intercambió manos con ${playerName(ev.targetId)}!`);
        }
        if (ev.type === 'skipped') toast(`⊘ ${playerName(ev.playerId)} pierde su turno`);
        if (ev.type === 'directionChanged') {
          toast('↺ ¡Cambia la dirección!');
          void setTurnTick((t) => t + 1);
        }
        if (ev.type === 'reshuffled') toast('🔀 Se acabó el mazo: rebarajando el descarte');
        if (ev.type === 'turnTimeout') {
          playSoundRef.current('penalty');
          toast(`⏱️ Se pasó de tiempo: ${playerName(ev.playerId)} robó 1 carta`);
        }
        if (ev.type === 'roundEnded') playSoundRef.current('win');
        if (ev.type === 'playerRemoved') {
          playSoundRef.current('draw');
          toast(`🚪 ${playerName(ev.playerId)} salió de la partida: sus ${ev.cardsReturned} carta${ev.cardsReturned === 1 ? '' : 's'} volvieron al mazo 🃏`);
        }
        // Modo mentiroso 🤫
        if (ev.type === 'liarPlayed') {
          playSoundRef.current('shh');
          spawnFloat('🤫');
          toast(`🤫 ${playerName(ev.playerId)} bajó boca abajo… dice que es ${announcedLabel(ev.announced)}`);
        }
        if (ev.type === 'liarRevealed') {
          playSoundRef.current('flip');
          setTimeout(() => playSoundRef.current(ev.lied ? 'lie' : 'truth'), 220);
          spawnFloat(ev.lied ? '😱' : '😇');
          setLiarReveal({ playerId: ev.playerId, challengerId: ev.challengerId, card: ev.card, lied: ev.lied });
          if (liarRevealTimer.current) clearTimeout(liarRevealTimer.current);
          liarRevealTimer.current = setTimeout(() => setLiarReveal(null), 3800);
          toast(ev.lied
            ? `😱 ¡MENTIRA! ${playerName(ev.playerId)} había bajado otra cosa: roba 4`
            : `😇 ¡Era verdad! ${playerName(ev.challengerId)} retó y roba 4`);
        }
        if (ev.type === 'liarAccepted') {
          playSoundRef.current('accepted');
          toast(`🤫 Nadie retó a ${playerName(ev.playerId)}: vale su ${announcedLabel(ev.announced)}`);
        }
        if (ev.type === 'deckExhausted') {
          playSoundRef.current('danger');
          toast(`🃏 ¡Mazo agotado! El color rota a ${COLOR_NAMES[ev.color]}`);
        }
        // Sin piedad 💀
        if (ev.type === 'playerEliminated') {
          playSoundRef.current('eliminated');
          spawnFloat('💀');
          setEliminatedBanner(playerName(ev.playerId));
          setTimeout(() => setEliminatedBanner(null), 3000);
          toast(`💀 ¡${playerName(ev.playerId)} llegó a 25 cartas y quedó eliminado!`);
        }
        // Packs
        if (ev.type === 'handsPassed') {
          playSoundRef.current('passHands');
          spawnFloat('🙌');
          setPassBanner(ev.direction === 1 ? '➡️' : '⬅️');
          setTimeout(() => setPassBanner(null), 1800);
          toast(`🙌 ¡Todas las manos pasan ${ev.direction === 1 ? 'a la derecha ➡️' : 'a la izquierda ⬅️'}!`);
        }
        if (ev.type === 'cardSwapped') {
          playSoundRef.current('swap');
          toast(`🔀 ${playerName(ev.playerId)} cambió una carta a ciegas con ${playerName(ev.targetId)}`);
        }
        if (ev.type === 'speedChain') {
          playSoundRef.current('speed');
          if (ev.remaining > 0) toast(`⚡ ¡Cadena de velocidad! A ${playerName(ev.playerId)} le faltan ${ev.remaining}`);
          else toast(`⚡ ¡${playerName(ev.playerId)} completó la cadena!`);
        }
        if (ev.type === 'penaltyReturned') {
          playSoundRef.current('return');
          spawnFloat('↩️');
          toast(`↩️ ¡${playerName(ev.playerId)} le devolvió el castigo a ${playerName(ev.targetId)}! +${ev.amount}`);
        }
      }
    });
    socket.on('room:reaction', (r: ReactionMsg) => {
      playSoundRef.current('chat');
      setReactions((prev) => [...prev.filter((x) => x.playerId !== r.playerId).slice(-9),
        { id: r.id, playerId: r.playerId, emoji: r.emoji }]);
      setTimeout(() => setReactions((prev) => prev.filter((x) => x.id !== r.id)), 2400);
    });
    socket.on('room:kicked', (payload: { error: string }) => {
      // La sesión se conserva en el mapa: si intenta volver con el
      // código, el servidor rechaza su token expulsado.
      if (viewRef.current) setJoinCode(viewRef.current.code);
      setSavedSession(null);
      setView(null);
      history.replaceState(null, '', '/');
      toast(payload.error);
    });
    socket.on('error', (payload: { error: string }) => toast(payload.error));

    // Reconexión automática si venimos de un link con sesión guardada
    let cancelled = false;
    const pathCode = location.pathname.match(/\/sala\/([A-Za-z0-9]+)/)?.[1]?.toUpperCase();
    const session = pathCode ? sessionFor(pathCode) : null;
    if (pathCode && session) {
      void socket.emitAck('room:join', { code: pathCode, name: session.name, avatar: session.avatar, token: session.token })
        .then((res) => {
          if (!cancelled && !res.ok) toast(res.error ?? 'No se pudo volver a la sala');
        });
    }
    return () => { cancelled = true; socket.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chatOpenRef = useRef(false);
  chatOpenRef.current = chatOpen;
  const playSoundRef = useRef(playSound);
  playSoundRef.current = playSound;

  useEffect(() => {
    if (chatOpen) {
      setUnread(0);
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatOpen, view?.chat.length]);

  const emitAck = useCallback((event: string, payload: unknown): Promise<{ ok: boolean; error?: string; code?: string; playerId?: string; token?: string }> => {
    if (!socketRef.current) {
      return Promise.resolve({ ok: false, error: 'Sin conexión con el servidor. Inténtalo otra vez.' });
    }
    return socketRef.current.emitAck(event, payload);
  }, []);

  async function enterRoom(mode: 'create' | 'join', codeOverride?: string) {
    const cleanName = name.trim();
    if (!cleanName) { toast('Escribe tu nombre primero 😊'); return; }
    const code = (codeOverride ?? joinCode).trim().toUpperCase();
    if (mode === 'join' && code.length < 4) { toast('Escribe el código de la sala'); return; }
    setBusy(true);
    localStorage.setItem('una-name', cleanName);
    localStorage.setItem('una-avatar', avatar);
    // Si ya teníamos asiento en esa sala, el token lo recupera (misma
    // mano y, si éramos el anfitrión, el rol de vuelta).
    const saved = mode === 'join' ? sessionFor(code) : null;
    const res = mode === 'create'
      ? await emitAck('room:create', { name: cleanName, avatar })
      : await emitAck('room:join', {
          code, name: cleanName, avatar,
          ...(saved ? { token: saved.token } : {}),
        });
    setBusy(false);
    if (!res.ok || !res.code || !res.playerId || !res.token) {
      toast(res.error ?? 'Algo salió mal, inténtalo otra vez');
      return;
    }
    const session: Session = { code: res.code, playerId: res.playerId, token: res.token, name: cleanName, avatar };
    saveSession(session);
    setSavedSession(session);
    history.replaceState(null, '', `/sala/${res.code}`);
  }

  /** Volver al menú inicial sin perder el asiento en la sala. */
  async function goHome() {
    if (!view) return;
    if (view.status === 'playing'
      && !confirm('¿Volver al menú inicial? Tu asiento y tu mano quedan guardados: regresas con el mismo link o código.')) {
      return;
    }
    const code = view.code;
    const session = sessionFor(code);
    const res = await emitAck('room:leave', {});
    if (!res.ok) {
      toast(res.error ?? 'No se pudo salir de la sala');
      return;
    }
    setPicker(null);
    setChatOpen(false);
    setReactionsOpen(false);
    setView(null);
    setJoinCode(code);
    if (session) setSavedSession(session);
    history.replaceState(null, '', '/');
    toast(`🏠 Saliste al menú. Tu asiento en la sala ${code} queda guardado`);
  }

  async function act(payload: Record<string, unknown>) {
    const res = await emitAck('game:action', payload);
    if (!res.ok) toast(res.error ?? 'Jugada no válida');
    return res.ok;
  }

  /** Solo el anfitrión en el lobby; mentiroso y Sin piedad se excluyen. */
  async function configure(patch: { packs?: PacksConfig; modes?: ModesConfig; houseRules?: HouseRulesConfig }) {
    const res = await emitAck('room:configure', patch);
    if (!res.ok) toast(res.error ?? 'No se pudo cambiar la configuración');
  }

  function togglePack(key: keyof PacksConfig) {
    if (!view || !isHost) return;
    void configure({ packs: { ...view.config.packs, [key]: !view.config.packs[key] } });
  }

  function toggleDrawRule() {
    if (!view || !isHost || modes.noMercy) return;
    void configure({
      houseRules: { drawUntilPlayable: !houseRules.drawUntilPlayable },
    });
  }

  function toggleMode(key: keyof ModesConfig) {
    if (!view || !isHost) return;
    const modes = view.config.modes ?? { liar: false, noMercy: false };
    const next = !modes[key];
    // Excluyentes: al encender uno se apaga el otro.
    void configure({ modes: { liar: false, noMercy: false, [key]: next } });
  }

  /** Bajar de cara: abre el paso que la carta necesite (objetivo/entrega/color). */
  function startPlay(card: Card) {
    if (card.kind === 'swap') {
      setPicker({ mode: 'target', card, purpose: 'swapHands' });
    } else if (card.kind === 'swapOne') {
      setPicker({ mode: 'target', card, purpose: 'swapOne' });
    } else if (view?.config.modes?.noMercy && card.kind === 'number' && card.value === 7) {
      setPicker({ mode: 'target', card, purpose: 'seven' });
    } else if (!card.color) {
      // Comodín, +4, STACK comodín, ¡NO U!, POWER REVERSA, +6/+10 sin color…
      setPicker({ mode: 'color', card });
    } else {
      void act({ type: 'playCard', cardId: card.id });
    }
  }

  function onCardTap(card: Card) {
    const game = view?.game;
    if (!game || view?.status !== 'playing' || !game.legalCardIds.includes(card.id)) return;
    // Modo mentiroso: en tu turno cualquier carta puede ir boca abajo 🤫
    // (en plena cadena de velocidad se baja de cara, sin faroles).
    if (view.config.modes?.liar && myTurn && !(game.speedRemaining > 0)) {
      setPicker({ mode: 'liarChoice', card, canPlayNormal: isNormallyPlayable(card, game) });
      return;
    }
    startPlay(card);
  }

  async function pickTarget(targetId: string) {
    if (!picker || picker.mode !== 'target') return;
    const { card, purpose } = picker;
    if (purpose === 'swapHands') {
      setPicker({ mode: 'color', card, targetId });
    } else if (purpose === 'swapOne') {
      setPicker({ mode: 'give', card, targetId });
    } else {
      // El 7 de Sin piedad: directo, con objetivo.
      const ok = await act({ type: 'playCard', cardId: card.id, targetId });
      if (ok) setPicker(null);
    }
  }

  async function pickGive(giveCard: Card) {
    if (!picker || picker.mode !== 'give') return;
    const { card, targetId } = picker;
    if (!card.color) {
      setPicker({ mode: 'color', card, targetId, giveCardId: giveCard.id });
      return;
    }
    // La carta que tomas es a ciegas: índice al azar de su mano 🎲
    const target = view?.players.find((p) => p.id === targetId);
    const takeIndex = target && target.cardCount > 0
      ? Math.floor(Math.random() * target.cardCount)
      : 0;
    const ok = await act({
      type: 'playCard', cardId: card.id, targetId, giveCardId: giveCard.id, takeIndex,
    });
    if (ok) setPicker(null);
  }

  async function pickColor(color: Color) {
    if (!picker || picker.mode !== 'color') return;
    const target = picker.targetId
      ? view?.players.find((p) => p.id === picker.targetId)
      : undefined;
    const ok = await act({
      type: 'playCard', cardId: picker.card.id, chosenColor: color,
      ...(picker.targetId ? { targetId: picker.targetId } : {}),
      ...(picker.giveCardId ? {
        giveCardId: picker.giveCardId,
        takeIndex: target && target.cardCount > 0
          ? Math.floor(Math.random() * target.cardCount)
          : 0,
      } : {}),
    });
    if (ok) setPicker(null);
  }

  async function playFaceDown() {
    if (!picker || picker.mode !== 'announce') return;
    const { card, announced } = picker;
    const ok = await act({
      type: 'playFaceDown',
      cardId: card.id,
      announced: {
        color: announced.color,
        kind: announced.kind,
        ...(announced.kind === 'number' ? { value: announced.value ?? 0 } : {}),
      },
    });
    if (ok) setPicker(null);
  }

  async function shareLink() {
    if (!view) return;
    const url = `${location.origin}/sala/${view.code}`;
    try {
      if (navigator.share) await navigator.share({ title: GAME_NAME, text: `¡Ven a jugar ${GAME_NAME} conmigo!`, url });
      else { await navigator.clipboard.writeText(url); toast('🔗 Link copiado, mándalo por WhatsApp'); }
    } catch { /* el usuario canceló */ }
  }

  async function sendChat(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    setChatText('');
    const res = await emitAck('chat:send', { text: trimmed });
    if (!res.ok) toast(res.error ?? 'No se pudo enviar');
  }

  async function sendReaction(emoji: string) {
    setReactionsOpen(false);
    const res = await emitAck('reaction:send', { emoji });
    if (!res.ok) toast(res.error ?? 'No se pudo reaccionar');
  }

  /** Sacar a un jugador (desconectado que traba o conectado), con confirmación. */
  function kickPlayer(p: { id: string; name: string; connected: boolean; cardCount: number }) {
    const inGame = view?.status === 'playing';
    const text = inGame
      ? p.connected
        ? `¿Sacar a ${p.name} de la partida? Sus ${p.cardCount} cartas regresan al mazo y ya no podrá volver a esta ronda.`
        : `¿Sacar a ${p.name}? Está desconectado: sus ${p.cardCount} cartas regresan al mazo y la partida sigue sin él.`
      : `¿Sacar a ${p.name} de la sala?`;
    if (!confirm(text)) return;
    void emitAck('host:kick', { targetId: p.id })
      .then((r) => { if (!r.ok) toast(r.error ?? 'No se pudo sacar'); });
  }

  const reactionFor = (playerId: string) => reactions.find((r) => r.playerId === playerId);

  const me = view?.players.find((p) => p.id === view.youId);
  const isHost = view?.hostId === view?.youId;
  const game = view?.game;
  /** Reinicia el reloj del turno cada vez que el servidor manda una nueva fecha límite (nuevo turno o acción del jugador). */
  useEffect(() => {
    const deadline = game?.turnDeadlineAt ?? null;
    const remaining = deadline ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) : 0;
    if (deadline && remaining > 0) {
      if (turnTimerRef.current === null) {
        turnTimerRef.current = setInterval(() => setTurnTick((t) => t + 1), 1000);
      }
    } else {
      if (turnTimerRef.current !== null) {
        clearInterval(turnTimerRef.current);
        turnTimerRef.current = null;
      }
    }
    return () => {
      if (turnTimerRef.current !== null) {
        clearInterval(turnTimerRef.current);
        turnTimerRef.current = null;
      }
    };
  }, [game?.turnDeadlineAt]);
  const myTurn = game?.turnPlayerId === view?.youId && view?.status === 'playing';
  const opponents = useMemo(() => {
    if (!view) return [];
    const idx = view.players.findIndex((p) => p.id === view.youId);
    return [...view.players.slice(idx + 1), ...view.players.slice(0, idx)];
  }, [view]);

  const packs: PacksConfig = view?.config.packs ?? { stack: false, swap: false, reverse: false, speed: false };
  const modes: ModesConfig = view?.config.modes ?? { liar: false, noMercy: false };
  const houseRules: HouseRulesConfig = view?.config.houseRules ?? { drawUntilPlayable: true };
  const drawUntilPlayable = modes.noMercy || houseRules.drawUntilPlayable;
  const activeChips = [
    ...PACK_DEFS.filter((d) => packs[d.key]).map((d) => ({ emoji: d.emoji, name: d.name, cls: `chip-${d.key}` })),
    ...MODE_DEFS.filter((d) => modes[d.key]).map((d) => ({ emoji: d.emoji, name: d.name, cls: `chip-${d.key}` })),
    ...(drawUntilPlayable && !modes.noMercy
      ? [{ emoji: '🍽️', name: 'Comer hasta jugable', cls: 'chip-classic' }]
      : []),
  ];
  const speedRemaining = game?.speedRemaining ?? 0;
  const liarPending = game?.liarPending ?? null;
  const topFaceDown = game?.topCardFaceDown ?? false;
  const canChallenge = view?.status === 'playing' && !!liarPending
    && liarPending.playerId !== view.youId && !me?.eliminated;
  const turnPlayer = view?.players.find((p) => p.id === game?.turnPlayerId);
  const turnPlayerName = turnPlayer?.name ?? '…';
  const turnDeadlineAt = game?.turnDeadlineAt ?? null;
  const turnRemaining = turnDeadlineAt ? Math.max(0, Math.ceil((turnDeadlineAt - Date.now()) / 1000)) : 0;
  const turnIsWarning = turnRemaining > 0 && turnRemaining <= 7;
  const waitingOffline = view?.status === 'playing' && turnPlayer && !turnPlayer.connected
    && !turnPlayer.eliminated ? turnPlayer : null;

  const confetti = useMemo(
    () => Array.from({ length: 70 }, (_, i) => ({
      left: (i * 37) % 100,
      delay: (i % 14) * 0.22,
      duration: 2.6 + (i % 7) * 0.45,
      color: ['#ff4757', '#ffa502', '#ffd32a', '#2ed573', '#1e90ff', '#e056fd'][i % 6],
      rotate: (i * 53) % 360,
    })),
    [],
  );

  // ---------------- Pantalla de inicio ----------------
  if (!view) {
    return (
      <div className="confetti-bg min-h-full flex flex-col items-center justify-center px-4 py-10 relative">
        <div className="flex -space-x-6 mb-2" aria-hidden>
          {(['red', 'yellow', 'green', 'blue'] as Color[]).map((c, i) => (
            <div key={c} className="deal-in" style={{ animationDelay: `${i * 0.14}s`, transform: `rotate(${-14 + i * 9}deg)` }}>
              <GameCard card={{ id: c, color: c, kind: 'number', value: i + 1 }} size="small" />
            </div>
          ))}
        </div>
        <Logo big />
        <p className="mt-1 text-lg font-bold text-white/85">{GAME_TAGLINE} 🎆</p>

        <div className="panel mt-8 w-full max-w-md p-6 space-y-5 relative z-10">
          <div>
            <label className="font-black text-sm tracking-wide text-white/80">TU NOMBRE</label>
            <input className="input mt-1" value={name} maxLength={20}
              onChange={(e) => setName(e.target.value)} placeholder="Ej. Char" />
          </div>
          <div>
            <label className="font-black text-sm tracking-wide text-white/80">TU AVATAR</label>
            <div className="mt-2 flex flex-wrap gap-2 justify-center">
              {AVATARS.map((a) => (
                <button key={a} className={`avatar-pick ${avatar === a ? 'selected' : ''}`}
                  onClick={() => setAvatar(a)} aria-label={`Avatar ${a}`}>{a}</button>
              ))}
            </div>
          </div>
          {savedSession && (
            <button className="btn-ghost w-full text-lg !border-amber-300/70" disabled={busy}
              onClick={() => void enterRoom('join', savedSession.code)}>
              ↩️ Volver a tu sala {savedSession.code}
              <span className="block text-xs font-bold text-white/65">
                Tu asiento{savedSession.name ? ` de ${savedSession.name}` : ''} sigue guardado
              </span>
            </button>
          )}
          <button className="btn-gold w-full text-xl" disabled={busy} onClick={() => void enterRoom('create')}>
            🎉 Crear sala nueva
          </button>
          <div className="flex items-center gap-3 text-white/50 font-black text-sm">
            <span className="flex-1 h-px bg-white/20" /> O ENTRA CON CÓDIGO <span className="flex-1 h-px bg-white/20" />
          </div>
          <div className="flex gap-2">
            <input className="input text-center tracking-[.3em] uppercase" value={joinCode} maxLength={6}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())} placeholder="ABC123" />
            <button className="btn-ghost whitespace-nowrap" disabled={busy} onClick={() => void enterRoom('join')}>
              Entrar →
            </button>
          </div>
          <p className="text-center text-sm text-white/60 font-semibold">
            Sin registro, sin instalar nada. De 2 a 10 jugadores.
          </p>
        </div>
        <Toasts toasts={toasts} />
      </div>
    );
  }

  // ---------------- Sala / mesa ----------------
  const winner = view.players.find((p) => p.id === game?.roundWinnerId);
  const unoTarget = game?.unoWindow && !game.unoWindow.called && game.unoWindow.playerId !== view.youId
    ? game.unoWindow.playerId : null;
  const showUnoBtn = view.status === 'playing' && game &&
    ((game.unoWindow?.playerId === view.youId && !game.unoWindow.called) ||
      (myTurn && game.yourHand.length === 2));

  return (
    <div className={`confetti-bg flex flex-col relative overflow-hidden ${game ? 'h-[100dvh]' : 'min-h-full'}`}>
      {/* Encabezado */}
      <header className="relative z-20 flex items-center gap-1.5 sm:gap-2 px-3 sm:px-5 py-3">
        <div className="hidden min-[430px]:block"><Logo /></div>
        <button onClick={() => void shareLink()}
          className="bg-white/10 border border-white/25 rounded-full px-2.5 sm:px-3 py-1.5 font-black tracking-widest hover:bg-white/20 transition whitespace-nowrap text-sm sm:text-base">
          <span className="hidden sm:inline">Sala </span>{view.code} 🔗
        </button>
        {game && (
          <span className="hidden sm:inline bg-white/10 border border-white/20 rounded-full px-3 py-1.5 font-bold text-sm">
            Ronda {game.roundNumber} · {game.direction === 1 ? '➡️' : '⬅️'}
          </span>
        )}
        <div className="ml-auto flex gap-2">
          <button className="btn-ghost !px-2.5 sm:!px-3 !py-2 whitespace-nowrap" onClick={() => void goHome()}
            aria-label="Volver al menú inicial" title="Volver al menú inicial (tu asiento queda guardado)">
            🏠 Menú
          </button>
          <button className="btn-ghost !px-3 !py-2"
            onClick={() => setHelpMode(modes.liar ? 'liar' : modes.noMercy ? 'noMercy' : 'house')}
            aria-label="Reglas del juego">
            ❓
          </button>
          <button className="btn-ghost !px-3 !py-2" onClick={() => setSoundOn((s) => !s)} aria-label="Sonido">
            {soundOn ? '🔊' : '🔇'}
          </button>
          <button className="btn-ghost !px-3 !py-2 relative" onClick={() => setChatOpen((o) => !o)} aria-label="Chat">
            💬
            {unread > 0 && (
              <span className="absolute -top-1.5 -right-1.5 bg-red-500 text-white text-xs font-black rounded-full w-5 h-5 grid place-items-center animate-bounce">
                {unread}
              </span>
            )}
          </button>
        </div>
      </header>

      {view.status === 'lobby' ? (
        <main className="relative z-10 flex-1 flex flex-col items-center px-4 pb-10">
          <h2 className="text-3xl font-black mt-2">🎈 Sala de espera</h2>
          <p className="text-white/75 font-semibold mt-1 text-center">
            Manda el link a tu familia y que entren con su nombre.
          </p>
          <div className="mt-4 flex flex-col sm:flex-row items-center gap-3 max-w-full">
            <span className="text-4xl sm:text-5xl font-black tracking-[.18em] bg-black/40 border-2 border-dashed border-amber-300 rounded-3xl px-5 py-3 max-w-full">
              {view.code}
            </span>
            <button className="btn-gold" onClick={() => void shareLink()}>Compartir 🔗</button>
          </div>

          <div className="mt-7 flex flex-wrap justify-center gap-3 max-w-2xl">
            <AnimatePresence>
              {view.players.map((p) => (
                <motion.div key={p.id} layout initial={{ scale: 0, rotate: -10 }} animate={{ scale: 1, rotate: 0 }}
                  exit={{ scale: 0 }} transition={{ type: 'spring', stiffness: 320, damping: 18 }}
                  className="panel !rounded-3xl px-4 py-3 flex flex-col items-center min-w-[104px] relative">
                  {reactionFor(p.id) && (
                    <span key={reactionFor(p.id)!.id} className="reaction-bubble" aria-hidden>
                      {reactionFor(p.id)!.emoji}
                    </span>
                  )}
                  <span className="player-avatar">{p.avatar}</span>
                  <span className="font-black mt-1 max-w-[110px] truncate">{p.name}</span>
                  <span className="text-xs font-bold text-white/65">
                    {p.isOwnerHost && p.connected
                      ? '👑 Anfitrión'
                      : p.isOwnerHost
                        ? '👑 Anfitrión (fuera, su asiento sigue)'
                        : p.isHost
                          ? '👑 Anfitrión interino'
                          : p.connected ? 'Listo ✅' : 'Desconectado 💤'}
                  </span>
                  {isHost && p.id !== view.youId && !p.isOwnerHost && (
                    <button className="absolute top-1.5 right-2 text-white/60 hover:text-red-300 font-black"
                      title={`Sacar a ${p.name}`}
                      aria-label={`Sacar a ${p.name} de la sala`}
                      onClick={() => kickPlayer(p)}>
                      ✕
                    </button>
                  )}
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
          <p className="mt-4 font-bold text-white/70">{view.players.length}/10 jugadores</p>

          <div className="panel mt-5 px-4 sm:px-5 py-4 w-full max-w-xl">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="font-black text-lg">🃏 Packs de cartas nuevas</p>
              <span className="ml-auto text-xs font-black text-white/60">
                {isHost ? '👑 Tú decides, toca para encender' : '👑 Solo el anfitrión los cambia'}
              </span>
            </div>
            <div className="mt-3 grid sm:grid-cols-2 gap-2">
              {PACK_DEFS.map((d) => (
                <button key={d.key} type="button" role="switch" aria-checked={packs[d.key]}
                  disabled={!isHost}
                  onClick={() => togglePack(d.key)}
                  className={`config-option ${packs[d.key] ? 'on' : ''} ${isHost ? '' : 'locked'}`}>
                  <span className="text-3xl flex-none" aria-hidden>{d.emoji}</span>
                  <span className="text-left min-w-0">
                    <span className="block font-black leading-tight">{d.name}</span>
                    <span className="block text-xs font-semibold text-white/65 leading-snug">{d.desc}</span>
                  </span>
                  <span className={`switch ${packs[d.key] ? 'on' : ''}`} aria-hidden><span className="knob" /></span>
                </button>
              ))}
            </div>

            <p className="font-black text-lg mt-5">🎭 Modos de juego</p>
            <p className="text-xs font-bold text-white/60">
              Mentiroso o Sin piedad: uno u otro, ¡los dos a la vez no se puede! 🚫
            </p>
            <div className="mt-2 grid sm:grid-cols-2 gap-2">
              {MODE_DEFS.map((d) => {
                const otherOn = d.key === 'liar' ? modes.noMercy : modes.liar;
                return (
                  <button key={d.key} type="button" role="switch" aria-checked={modes[d.key]}
                    disabled={!isHost}
                    onClick={() => toggleMode(d.key)}
                    className={`config-option ${modes[d.key] ? 'on' : ''} ${otherOn ? 'exclusive-off' : ''} ${isHost ? '' : 'locked'}`}>
                    <span className="text-3xl flex-none" aria-hidden>{d.emoji}</span>
                    <span className="text-left min-w-0">
                      <span className="block font-black leading-tight">{d.name}</span>
                      <span className="block text-xs font-semibold text-white/65 leading-snug">{d.desc}</span>
                      {otherOn && (
                        <span className="inline-block mt-1 text-[10px] font-black bg-white/15 rounded-full px-2 py-0.5">
                          {isHost ? 'Toca para cambiar a este' : 'Apagado por el otro modo'}
                        </span>
                      )}
                    </span>
                    <span className={`switch ${modes[d.key] ? 'on' : ''}`} aria-hidden><span className="knob" /></span>
                  </button>
                );
              })}
            </div>
            <p className="font-black text-lg mt-5">🏠 Reglas de la casa</p>
            <button type="button" role="switch" aria-checked={drawUntilPlayable}
              disabled={!isHost || modes.noMercy}
              onClick={toggleDrawRule}
              className={`config-option w-full mt-2 ${drawUntilPlayable ? 'on' : ''} ${isHost && !modes.noMercy ? '' : 'locked'}`}>
              <span className="text-3xl flex-none" aria-hidden>🍽️</span>
              <span className="text-left min-w-0">
                <span className="block font-black leading-tight">Comer hasta que salga jugable</span>
                <span className="block text-xs font-semibold text-white/65 leading-snug">
                  {modes.noMercy
                    ? 'En Sin piedad siempre se come hasta que salga jugable 💀'
                    : drawUntilPlayable
                      ? 'Como en casa: sigues comiendo hasta que salga una que encaje; la última la bajas o te la quedas'
                      : 'Regla oficial: robas solo 1 carta; si no sirve, pasa tu turno'}
                </span>
              </span>
              <span className={`switch ${drawUntilPlayable ? 'on' : ''}`} aria-hidden><span className="knob" /></span>
            </button>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <button type="button" className="btn-ghost !py-2 !px-4 text-sm"
                onClick={() => setHelpMode('house')}>
                🏠 ¿Cómo se roba?
              </button>
              <button type="button" className="btn-ghost !py-2 !px-4 text-sm"
                onClick={() => setHelpMode('liar')}>
                🤫 ¿Cómo se juega Mentiroso?
              </button>
              <button type="button" className="btn-ghost !py-2 !px-4 text-sm"
                onClick={() => setHelpMode('noMercy')}>
                💀 ¿Cómo se juega Sin piedad?
              </button>
            </div>
            <p className="text-xs text-white/55 mt-3 font-semibold text-center">
              {activeChips.length === 0
                ? '🏠 Clásico de siempre: apilar +2 y +4, y robar solo 1 (regla oficial).'
                : `🎉 Esta partida va con: ${activeChips.map((c) => `${c.emoji} ${c.name}`).join(' · ')}`}
            </p>
          </div>

          {isHost ? (
            <button className="btn-gold text-2xl mt-7" disabled={view.players.length < 2}
              onClick={() => void emitAck('game:start', {}).then((r) => { if (!r.ok) toast(r.error ?? 'No se pudo iniciar'); })}>
              🚀 ¡A jugar!
            </button>
          ) : (
            <p className="mt-7 text-lg font-black animate-pulse">Esperando a que el anfitrión inicie… 🎲</p>
          )}
          {view.players.length < 2 && <p className="text-white/60 font-semibold mt-2">Falta al menos 1 jugador más</p>}
        </main>
      ) : game && (
        <main className="relative z-10 flex-1 min-h-0 flex flex-col px-2 sm:px-4 pb-3 max-w-6xl w-full mx-auto">
          {/* Packs y modos activos */}
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar pt-1 px-1 justify-start sm:justify-center">
            {activeChips.length === 0 ? (
              <span className="config-chip chip-classic">🃏 Clásico</span>
            ) : activeChips.map((c) => (
              <span key={c.name} className={`config-chip ${c.cls}`}>{c.emoji} {c.name}</span>
            ))}
            <span className="config-chip chip-classic">Ronda {game.roundNumber} · {game.direction === 1 ? '➡️' : '⬅️'}</span>
          </div>
          {/* Rivales */}
          <div className="flex gap-2 overflow-x-auto no-scrollbar py-2 px-1 justify-start sm:justify-center">
            {opponents.map((p) => (
              <div key={p.id} className={`player-chip ${game.turnPlayerId === p.id && !p.eliminated ? 'turn' : ''} ${p.connected ? '' : 'offline'} ${p.eliminated ? 'eliminated' : ''} ${modes.noMercy && !p.eliminated && p.cardCount >= 20 ? 'danger' : ''}`}>
                {reactionFor(p.id) && (
                  <span key={reactionFor(p.id)!.id} className="reaction-bubble" aria-hidden>
                    {reactionFor(p.id)!.emoji}
                  </span>
                )}
                <span className="player-avatar">{p.eliminated ? '💀' : p.avatar}</span>
                <span className={`player-name font-black text-sm max-w-[84px] truncate ${p.eliminated ? 'line-through' : ''}`}>
                  {p.isHost ? '👑 ' : ''}{p.name}
                </span>
                {p.eliminated ? (
                  <span className="card-count !bg-red-950 !border-red-400">💀 eliminado</span>
                ) : (
                  <span className={`card-count ${modes.noMercy && p.cardCount >= 20 ? 'danger-count' : ''}`}>🃏 {p.cardCount}</span>
                )}
                {modes.noMercy && !p.eliminated && <DangerMeter count={p.cardCount} />}
                {modes.noMercy && !p.eliminated && p.cardCount >= 20 && (
                  <span className="text-[11px] font-black text-red-300 animate-pulse">
                    ⚠️ ¡a {Math.max(25 - p.cardCount, 0)} de morir!
                  </span>
                )}
                <span className="text-[11px] font-bold text-amber-200">{p.score} pts</span>
                {!p.connected && !p.eliminated && <span className="text-[11px] font-bold">💤 desconectado</span>}
                {game.unoWindow?.playerId === p.id && (
                  <span className="absolute -top-2 -right-1 bg-red-500 border-2 border-white rounded-full px-2 py-0.5 text-xs font-black rotate-6 animate-bounce">
                    {game.unoWindow.called ? '¡UNA!' : '¿UNA?'}
                  </span>
                )}
                {isHost && !p.isOwnerHost && view.status === 'playing' && !p.eliminated && (
                  <button type="button" className="kick-btn"
                    aria-label={`Sacar a ${p.name} de la partida`}
                    title={p.connected
                      ? `Sacar a ${p.name}: sus cartas regresan al mazo`
                      : `${p.name} está desconectado: sácalo y la partida sigue`}
                    onClick={() => kickPlayer(p)}>
                    🚪 Sacar
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Mesa */}
          <div className="flex-1 min-h-0 flex flex-col justify-center overflow-y-auto no-scrollbar">
          <div key={flashKey} className={`table-felt ${flashKey ? 'color-flash' : ''} relative mx-auto w-full max-w-3xl px-4 py-6 sm:py-9 flex flex-col items-center gap-3`}>
            <div className="flex items-end gap-5 sm:gap-9">
              <button
                className="relative group"
                disabled={!game.canDraw}
                onClick={() => void act({ type: 'drawCard' })}
                aria-label={drawUntilPlayable ? 'Comer hasta que salga jugable' : 'Robar una carta'}
                title={speedRemaining > 0
                  ? `Robar la diferencia: ${speedRemaining}`
                  : game.pendingDraw > 0
                    ? `Robar ${game.pendingDraw}`
                    : drawUntilPlayable
                      ? 'Comer hasta que salga una jugable 🍽️'
                      : 'Robar una carta (regla oficial)'}
              >
                <div className={`game-card card-back big ${game.canDraw ? 'ring-4 ring-amber-300 animate-pulse' : ''} ${speedRemaining > 0 && myTurn ? 'speed-draw' : ''} group-hover:-translate-y-1.5 transition-transform`}>
                  <span className="symbol">{speedRemaining > 0 && myTurn ? '⚡' : '1'}</span>
                </div>
                <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 bg-black/70 border border-white/40 rounded-full px-2.5 py-0.5 text-xs font-black whitespace-nowrap">
                  {speedRemaining > 0 && myTurn
                    ? `⚡ roba ${speedRemaining} y sal de la cadena`
                    : `${game.drawPileCount} en el mazo`}
                </span>
              </button>

              <div className="relative">
                <div key={`${game.topCard.id}-${topFaceDown ? 'down' : 'up'}-${liarPending?.playerId ?? ''}`} className="card-slam">
                  {topFaceDown ? <MysteryCard size="big" /> : <GameCard card={game.topCard} size="big" />}
                </div>
                {topFaceDown && liarPending ? (
                  <span className="announced-pill"
                    style={liarPending.announced.color
                      ? { background: COLOR_HEX[liarPending.announced.color] }
                      : undefined}>
                    🤫 Dice que es {announcedLabel(liarPending.announced)}
                  </span>
                ) : (
                  <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full px-3 py-0.5 text-xs font-black border-2 border-white whitespace-nowrap"
                    style={{ background: COLOR_HEX[game.currentColor] }}>
                    {COLOR_NAMES[game.currentColor]}
                  </span>
                )}
              </div>
              <DirectionArrow direction={game.direction} />
            </div>

            <div className="min-h-12 flex flex-col items-center justify-center gap-2 pt-2">
              {waitingOffline && (
                <div className="waiting-offline" role="status">
                  💤 Esperando a {waitingOffline.name}… está desconectado y es su turno.
                  {isHost
                    ? ' Tú eres el anfitrión: toca 🚪 Sacar en su tarjeta y la partida sigue (sus cartas vuelven al mazo).'
                    : ' El anfitrión puede sacarlo para seguir jugando.'}
                </div>
              )}
              {game.pendingDraw > 0 && view.status === 'playing' && (
                <div className={`pending-badge ${game.pendingDraw >= 10 ? 'huge' : ''}`}
                  style={{ transform: `scale(${1 + Math.min(game.pendingDraw, 20) * 0.02})` }}>
                  {game.pendingDraw >= 10 ? '💀💀' : '💥'} Castigo acumulado: +{game.pendingDraw}
                </div>
              )}
              {speedRemaining > 0 && view.status === 'playing' && (
                <div className="speed-badge">
                  {myTurn
                    ? `⚡ ¡Cadena de velocidad! Te faltan ${speedRemaining} carta${speedRemaining === 1 ? '' : 's'}… o toca el mazo y roba la diferencia`
                    : `⚡ ${turnPlayerName} está en cadena: le faltan ${speedRemaining} carta${speedRemaining === 1 ? '' : 's'}`}
                </div>
              )}
              {liarPending && view.status === 'playing' && (
                <div className="text-center">
                  <p className="font-black text-base sm:text-lg drop-shadow">
                    {liarPending.playerId === view.youId
                      ? '🤫 Tu farol está en la mesa… que nadie rete 🙈'
                      : `🤫 ${playerName(liarPending.playerId)} dice que bajó ${announcedLabel(liarPending.announced)}… ¿le crees?`}
                  </p>
                  <p className="challenge-window">
                    ⏳ Ventana de reto abierta: cualquiera menos {playerName(liarPending.playerId)} puede
                    gritar ¡MENTIRA! hasta que {turnPlayerName} complete su jugada
                    {liarPending.isLastCard
                      ? game.pendingDraw > 0
                        ? ' · ¡es su última carta: si nadie reta, se cobra el castigo y gana!'
                        : ' · ¡es su última carta: si nadie reta, gana la ronda!'
                      : ''}
                  </p>
                </div>
              )}
              {!liarPending && game.lastLiar && modes.liar && view.status === 'playing' && (
                <p className="last-liar">
                  {game.lastLiar.outcome === 'unchallenged'
                    ? `🤫 Último farol: ${playerName(game.lastLiar.playerId)} anunció ${announcedLabel(game.lastLiar.announced)} y nadie retó`
                    : game.lastLiar.outcome === 'lie'
                      ? `😱 Último farol: ${playerName(game.lastLiar.playerId)} mintió y ${playerName(game.lastLiar.challengerId ?? '')} lo cachó`
                      : `😇 Último farol: ${playerName(game.lastLiar.playerId)} decía la verdad`}
                </p>
              )}
              {game.pendingDraw === 0 && speedRemaining === 0 && !liarPending && (
                <>
                  <p className="font-black text-lg drop-shadow text-center">
                    {view.status === 'roundEnd'
                      ? '🏁 Ronda terminada'
                      : me?.eliminated
                        ? '💀 Quedaste eliminado… a echar porras'
                        : myTurn
                          ? game.phase === 'awaitingDrawPlay'
                            ? game.drawnCount > 1
                              ? `🍽️ Comiste ${game.drawnCount} cartas: baja la última o quédatela`
                              : '👆 Baja la que robaste o quédatela'
                          : '⭐ ¡Es tu turno!'
                        : `Turno de ${turnPlayerName}`}
                  </p>
                  {turnDeadlineAt && turnRemaining > 0 && (
                    <div className={`turn-timer ${myTurn ? 'turn-timer-own' : ''} ${turnIsWarning ? 'turn-timer-warn' : ''}`} role="timer" aria-label={`Tiempo restante del turno: ${turnRemaining} segundos`}>
                      <span className="turn-timer-icon">⏱️</span>
                      <span className="turn-timer-value">{turnRemaining}s</span>
                      {turnIsWarning && <span className="turn-timer-warn-text">¡Te queda poco tiempo!</span>}
                    </div>
                  )}
                  {turnDeadlineAt && turnRemaining === 0 && view.status === 'playing' && !liarPending && (
                    <div className="turn-timer turn-timer-own turn-timer-warn" role="timer" aria-label="Turno vencido">
                      <span className="turn-timer-icon">⏱️</span>
                      <span className="turn-timer-value">0s</span>
                      <span className="turn-timer-warn-text">Se pasó el tiempo del turno</span>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Acciones rápidas */}
          <div className="flex flex-wrap items-center justify-center gap-3 mt-3 min-h-[58px]">
            {canChallenge && liarPending && (
              <button className="liar-btn" onClick={() => void act({ type: 'challengeLiar' })}>
                🤥 ¡MENTIRA, {playerName(liarPending.playerId)}!
              </button>
            )}
            {unoTarget && (
              <button className="uno-btn !text-lg" onClick={() => void act({ type: 'catchUno', targetId: unoTarget })}>
                😱 ¡Te caché, {view.players.find((p) => p.id === unoTarget)?.name}!
              </button>
            )}
            {showUnoBtn && (
              <button className="uno-btn" onClick={() => void act({ type: 'callUno' })}>
                {GAME_NAME.toUpperCase()}
              </button>
            )}
            {myTurn && game.canPass && (
              <button className="btn-ghost" onClick={() => void act({ type: 'passAfterDraw' })}>
                Quedármela y pasar ⏭️
              </button>
            )}
            {myTurn && speedRemaining > 0 && (
              <span className="font-bold text-amber-200">
                ⚡ Baja {speedRemaining} carta{speedRemaining === 1 ? '' : 's'} más en cadena, rapidito
              </span>
            )}
            {myTurn && speedRemaining === 0 && game.canDraw && game.pendingDraw === 0 && (
              <span className="font-bold text-white/75">
                {modes.liar
                  ? drawUntilPlayable
                    ? '🤫 Toca cualquier carta, o come del mazo hasta que salga jugable 🍽️'
                    : '🤫 Toca cualquier carta: bájala normal o boca abajo anunciando lo que quieras'
                  : modes.noMercy
                    ? '💀 Baja una brillante o roba… y roba hasta que salga jugable'
                    : drawUntilPlayable
                      ? 'Toca una carta brillante o come del mazo hasta que salga jugable 🍽️'
                      : 'Toca una carta brillante o roba 1 del mazo 👆'}
              </span>
            )}
            {myTurn && game.pendingDraw > 0 && (
              <span className="font-bold text-white/85">
                {game.pendingKind === 'stack'
                  ? '🧱 Devuélvelo con una carta STACK o apila más…'
                  : game.pendingKind === 'draw10'
                    ? '💀 Solo un +10 te salva…'
                    : game.pendingKind === 'draw6'
                      ? '💀 Apila un +6 o un +10…'
                      : game.pendingKind === 'reverseDraw2'
                        ? '↩️ Apila una REVERSA +2, un +2 o un +4…'
                        : `Apila un ${game.pendingKind === 'wild4' ? '+4' : '+2 o +4'}…`}
                {' '}o roba {game.pendingDraw} 😬
              </span>
            )}
          </div>

          </div>
          {/* Mi mano */}
          <div className="mt-auto">
            <div className="flex items-center justify-center gap-2 font-black flex-wrap">
              <span className="relative inline-grid place-items-center">
                {me && reactionFor(me.id) && (
                  <span key={reactionFor(me.id)!.id} className="reaction-bubble" aria-hidden>
                    {reactionFor(me.id)!.emoji}
                  </span>
                )}
                <span className="player-avatar !w-10 !h-10 !text-xl">{me?.eliminated ? '💀' : me?.avatar}</span>
              </span>
              <span className={me?.eliminated ? 'line-through' : ''}>{me?.name} (tú)</span>
              <span className={`card-count ${modes.noMercy && !me?.eliminated && game.yourHand.length >= 20 ? 'danger-count' : ''}`}>
                🃏 {game.yourHand.length}
              </span>
              <span className="text-amber-200 text-sm">{me?.score} pts</span>
              {me?.eliminated && <span className="text-red-300 text-sm">💀 eliminado de esta ronda</span>}
              {modes.noMercy && !me?.eliminated && <DangerMeter count={game.yourHand.length} />}
              {modes.noMercy && !me?.eliminated && game.yourHand.length >= 20 && (
                <span className="text-red-300 text-sm animate-pulse">
                  ⚠️ ¡Con 25 cartas mueres! Te faltan {Math.max(25 - game.yourHand.length, 0)}
                </span>
              )}
            </div>
            {(() => {
              const handCount = game.yourHand.length;
              // Solape adaptable: con pocas cartas, el clásico de siempre
              // (26 px); con muchas, se apreta hasta 54 px para que la mano
              // quepa en pantalla. Sin contenedor que recorte el glow ni
              // flechas: la fila conserva el aspecto de siempre.
              const maxW = 900;
              let overlap = 26;
              if (handCount > 1) {
                const gap = Math.min(58, Math.max(30, (maxW - 84) / (handCount - 1)));
                overlap = 84 - gap;
              }
              return (
                // Centrado seguro: el hijo w-max crece con la fila, así al
                // desbordar se scrollea desde el inicio (con justify-center
                // directo, las primeras cartas quedan fuera de alcance).
                <div className="overflow-x-auto no-scrollbar">
                <div
                  className="hand-row flex w-max min-w-full justify-center px-6 pt-9 pb-3"
                  style={{ '--hand-overlap': `-${overlap}px` } as React.CSSProperties}
                >
                  <AnimatePresence initial={false}>
                    {game.yourHand.map((card, i) => {
                      const playable = game.legalCardIds.includes(card.id) && view.status === 'playing';
                      return (
                        <motion.div key={card.id} layout
                          initial={{ y: -60, opacity: 0, rotate: -12 }}
                          animate={{ y: 0, opacity: 1, rotate: 0 }}
                          exit={{ y: -90, opacity: 0, scale: 1.25, rotate: 10 }}
                          transition={{ type: 'spring', stiffness: 380, damping: 24, delay: Math.min(i * 0.03, 0.3) }}
                          className="flex-none"
                          style={{
                            zIndex: playable ? 3 : 1,
                            // El solape va en el contenedor: en la carta lo
                            // anulaba la regla :first-child (margen computado 0).
                            marginLeft: i === 0 ? 0 : 'calc(var(--hand-overlap, -26px) * var(--hand-scale, 1))',
                          }}>
                          <GameCard card={card}
                            className={`hand-card ${playable ? 'playable' : myTurn ? 'dim' : ''}`}
                            onClick={() => onCardTap(card)} />
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
                </div>
              );
            })()}
          </div>
        </main>
      )}

      {/* Banner ¡UNA! */}
      <AnimatePresence>
        {unoBanner && (
          <motion.div className="fixed inset-0 z-40 grid place-items-center pointer-events-none"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="uno-banner text-center px-4">{unoBanner}</div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Revelación del mentiroso 🤫 */}
      <AnimatePresence>
        {liarReveal && (
          <motion.div className="fixed inset-0 z-40 grid place-items-center pointer-events-none px-4"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div className={`liar-reveal ${liarReveal.lied ? 'lied' : 'truth'}`}
              initial={{ scale: 0.5, rotate: -8, y: 40 }} animate={{ scale: 1, rotate: -2, y: 0 }}
              transition={{ type: 'spring', stiffness: 300, damping: 17 }}>
              <div className="text-4xl sm:text-5xl font-black drop-shadow">
                {liarReveal.lied ? '😱 ¡ERA MENTIRA!' : '😇 ¡ERA VERDAD!'}
              </div>
              <div className="mt-3 flex items-center justify-center gap-4">
                <div className="card-flip">
                  <div className="card-flip-inner">
                    <div className="card-flip-face card-flip-back">
                      <MysteryCard size="small" />
                    </div>
                    <div className="card-flip-face card-flip-front">
                      <GameCard card={liarReveal.card} size="small" />
                    </div>
                  </div>
                </div>
                <p className="font-black text-left max-w-[220px]">
                  {liarReveal.lied
                    ? `${playerName(liarReveal.challengerId)} cachó a ${playerName(liarReveal.playerId)} 🤥 Roba 4 y su efecto se cancela`
                    : `${playerName(liarReveal.playerId)} decía la verdad; ${playerName(liarReveal.challengerId)} paga el reto y roba 4 😬`}
                </p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Despedida del eliminado 💀 */}
      <AnimatePresence>
        {eliminatedBanner && (
          <motion.div className="fixed inset-0 z-40 grid place-items-center pointer-events-none px-4"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div className="eliminated-banner"
              initial={{ scale: 0.4, rotate: 8, y: -50 }} animate={{ scale: 1, rotate: -2, y: 0 }}
              transition={{ type: 'spring', stiffness: 260, damping: 16 }}>
              <div className="text-6xl">💀</div>
              <div className="text-3xl sm:text-4xl font-black mt-1">¡{eliminatedBanner} eliminado!</div>
              <p className="font-bold text-white/85 mt-1">25 cartas… su mano vuelve al mazo 🃏</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Paso de manos 🙌 */}
      <AnimatePresence>
        {passBanner && (
          <motion.div className="fixed inset-0 z-40 grid place-items-center pointer-events-none px-4"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="pass-banner">🙌 ¡Pasan las manos {passBanner}!</div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Ayuda de reglas del modo ❓ */}
      <AnimatePresence>
        {helpMode && (
          <motion.div className="fixed inset-0 z-[70] grid place-items-center bg-black/65 px-4 py-4"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={() => setHelpMode(null)}>
            <motion.div className="panel p-6 w-full max-w-md max-h-[92dvh] overflow-y-auto no-scrollbar"
              onClick={(e) => e.stopPropagation()}
              initial={{ scale: 0.75, rotate: -2 }} animate={{ scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 20 }}>
              <h3 className="text-3xl font-black text-center">{MODE_HELP[helpMode].title}</h3>
              <ul className="mt-4 space-y-2.5 text-left">
                {MODE_HELP[helpMode].lines.map((line) => (
                  <li key={line} className="font-semibold text-white/90 leading-snug flex gap-2">
                    <span aria-hidden>•</span><span>{line}</span>
                  </li>
                ))}
              </ul>
              <button className="btn-gold w-full mt-5" onClick={() => setHelpMode(null)}>
                ¡Entendido, a jugar! 🎉
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Emojis flotantes */}
      <div className="fixed inset-x-0 bottom-24 z-40 pointer-events-none">
        {floats.map((f) => (
          <span key={f.id} className="float-emoji" style={{ left: `${f.left}%` }}>{f.emoji}</span>
        ))}
      </div>

      {/* Fin de ronda */}
      <AnimatePresence>
        {view.status === 'roundEnd' && game && (
          <motion.div className="fixed inset-0 z-50 grid place-items-center bg-black/55 backdrop-blur-[2px] px-4 overflow-hidden"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {confetti.map((c, i) => (
              <span key={i} className="confetti-piece" style={{
                left: `${c.left}%`, background: c.color,
                animationDelay: `${c.delay}s`, animationDuration: `${c.duration}s`,
                transform: `rotate(${c.rotate}deg)`,
              }} />
            ))}
            <motion.div className="panel p-7 w-full max-w-md text-center relative"
              initial={{ scale: 0.6, y: 60, rotate: -4 }} animate={{ scale: 1, y: 0, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 260, damping: 18 }}>
              <div className="text-7xl animate-bounce">🏆</div>
              <h2 className="text-3xl font-black mt-1">
                {winner?.id === view.youId ? '¡Ganaste la ronda! 🎉' : `¡${winner?.name} gana la ronda!`}
              </h2>
              <p className="font-bold text-amber-200 mt-1">+{game.lastRoundPoints} puntos</p>
              <div className="mt-5 space-y-1.5 text-left">
                {[...view.players].sort((a, b) => b.score - a.score).map((p, i) => (
                  <div key={p.id} className={`flex items-center gap-2 rounded-2xl px-3 py-2 font-black ${p.id === winner?.id ? 'bg-amber-400/25 border border-amber-300' : 'bg-white/5'}`}>
                    <span>{['🥇', '🥈', '🥉'][i] ?? `${i + 1}.`}</span>
                    <span>{p.eliminated ? '💀' : p.avatar}</span>
                    <span className="truncate">{p.name}{p.id === view.youId ? ' (tú)' : ''}{p.eliminated ? ' · eliminado' : ''}</span>
                    <span className="ml-auto">{p.score} pts</span>
                  </div>
                ))}
              </div>
              {isHost ? (
                <div className="mt-6 flex flex-col gap-2">
                  <button className="btn-gold text-xl"
                    onClick={() => void emitAck('game:rematch', {}).then((r) => { if (!r.ok) toast(r.error ?? 'No se pudo'); })}>
                    🔁 ¡Revancha!
                  </button>
                  <button className="btn-ghost"
                    onClick={() => void emitAck('room:backToLobby', {}).then((r) => { if (!r.ok) toast(r.error ?? 'No se pudo'); })}>
                    Volver al lobby
                  </button>
                </div>
              ) : (
                <p className="mt-6 font-black animate-pulse">Esperando la revancha del anfitrión… 🔁</p>
              )}
              <button className="btn-ghost w-full mt-3" onClick={() => void goHome()}>
                🏠 Volver al menú inicial
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Selector en pasos: objetivo / entrega / color / farol mentiroso */}
      <AnimatePresence>
        {picker && (
          <motion.div className="fixed inset-0 z-50 grid place-items-center bg-black/60 px-4 py-4"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={() => setPicker(null)}>
            <motion.div className="panel p-5 sm:p-6 w-full max-w-md max-h-[92dvh] overflow-y-auto no-scrollbar"
              onClick={(e) => e.stopPropagation()}
              initial={{ scale: 0.7, rotate: -3 }} animate={{ scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 20 }}>
              {picker.mode === 'target' && (
                <>
                  <h3 className="text-2xl font-black text-center">
                    {picker.purpose === 'swapHands' && '⇄ ¿Con quién intercambias manos?'}
                    {picker.purpose === 'swapOne' && '🔀 ¿A quién le cambias una carta?'}
                    {picker.purpose === 'seven' && '7️⃣ ¿Con quién intercambias manos?'}
                  </h3>
                  <p className="text-center font-semibold text-white/70 mt-1">
                    {picker.purpose === 'swapOne'
                      ? 'Entregas una carta tuya y tomas una suya a ciegas 🎲'
                      : picker.purpose === 'seven'
                        ? '💀 Regla Sin piedad: el 7 cambia tu mano por la suya'
                        : 'Toda tu mano por toda la suya, ¡sin mirar! 🙈'}
                  </p>
                  <div className="mt-4 space-y-2">
                    {opponents.filter((p) => !p.eliminated).map((p) => (
                      <button key={p.id} className="btn-ghost w-full flex items-center gap-3 !rounded-2xl"
                        onClick={() => void pickTarget(p.id)}>
                        <span className="text-2xl">{p.avatar}</span>
                        <span className="font-black truncate">{p.name}</span>
                        {picker.purpose === 'seven' && <DangerMeter count={p.cardCount} />}
                        <span className={`ml-auto card-count ${modes.noMercy && p.cardCount >= 20 ? 'danger-count' : ''}`}>
                          🃏 {p.cardCount}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}

              {picker.mode === 'give' && (
                <>
                  <h3 className="text-2xl font-black text-center">
                    🎁 ¿Qué carta le entregas a {playerName(picker.targetId)}?
                  </h3>
                  <p className="text-center font-semibold text-white/70 mt-1">
                    A cambio tomas una de su mano a ciegas 🎲 ¡Que sea buena!
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    {(game?.yourHand ?? []).filter((c) => c.id !== picker.card.id).map((c) => (
                      <button key={c.id} type="button" className="give-card"
                        aria-label={`Entregar ${cardLabel(c)}`}
                        onClick={() => void pickGive(c)}>
                        <GameCard card={c} size="small" />
                      </button>
                    ))}
                    {(game?.yourHand ?? []).length <= 1 && (
                      <p className="font-bold text-white/75 text-center">
                        Es tu última carta… ¡bájala y gana! 🏆
                      </p>
                    )}
                  </div>
                </>
              )}

              {picker.mode === 'color' && (
                <>
                  <div className="flex justify-center mb-2">
                    <GameCard card={picker.card} size="small" />
                  </div>
                  <h3 className="text-2xl font-black text-center">🎨 Elige el color</h3>
                  <p className="text-center font-semibold text-white/70">{cardLabel(picker.card)}</p>
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    {(['red', 'yellow', 'green', 'blue'] as Color[]).map((c) => (
                      <button key={c} className="color-choice" style={{ background: COLOR_HEX[c] }}
                        onClick={() => void pickColor(c)}>
                        {COLOR_NAMES[c]}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {picker.mode === 'liarChoice' && (
                <>
                  <div className="flex justify-center mb-2">
                    <GameCard card={picker.card} />
                  </div>
                  <h3 className="text-2xl font-black text-center">🤫 ¿Cómo la bajas?</h3>
                  <div className="mt-4 space-y-2.5">
                    <button className="btn-gold w-full text-lg" disabled={!picker.canPlayNormal}
                      onClick={() => startPlay(picker.card)}>
                      ⬆️ Bajar normal, de cara
                    </button>
                    {!picker.canPlayNormal && (
                      <p className="text-center text-sm font-bold text-white/65">
                        De cara no encaja con la mesa… pero boca abajo, ¿quién sabe? 😏
                      </p>
                    )}
                    <button className="liar-btn w-full"
                      onClick={() => game && setPicker({
                        mode: 'announce', card: picker.card, announced: defaultAnnouncement(game),
                      })}>
                      🤫 Boca abajo, anunciando…
                    </button>
                    <p className="text-center text-sm font-semibold text-white/65">
                      Anuncias qué es (sea verdad o no). Si alguien grita ¡MENTIRA! y acertó, robas tú.
                    </p>
                  </div>
                </>
              )}

              {picker.mode === 'announce' && (
                <>
                  <div className="flex items-center justify-center gap-4">
                    <MysteryCard size="small" />
                    <div className="text-left">
                      <h3 className="text-2xl font-black">🤫 Vas a decir:</h3>
                      <p className="announced-preview"
                        style={picker.announced.color
                          ? { background: COLOR_HEX[picker.announced.color] }
                          : undefined}>
                        {announcedLabel(picker.announced)}
                      </p>
                    </div>
                  </div>

                  <p className="font-black mt-5 mb-2">¿Qué anuncias que es?</p>
                  <div className="grid grid-cols-3 gap-2">
                    {([
                      { kind: 'number', label: 'Número #' },
                      { kind: 'skip', label: 'Salta ⊘' },
                      { kind: 'reverse', label: 'Reversa ↺' },
                      { kind: 'draw2', label: 'Roba +2' },
                      { kind: 'wild', label: 'Comodín ★' },
                      { kind: 'wild4', label: 'Comodín +4' },
                    ] as { kind: CardKind; label: string }[]).map((opt) => (
                      <button key={opt.kind} type="button"
                        className={`announce-option ${picker.announced.kind === opt.kind ? 'selected' : ''} ${
                          game && !announcementLegal(game, {
                            kind: opt.kind,
                            color: picker.announced.color ?? game.currentColor,
                            value: opt.kind === 'number' ? picker.announced.value ?? 5 : undefined,
                          }) ? 'illegal' : ''
                        }`}
                        onClick={() => setPicker({
                          ...picker,
                          announced: {
                            kind: opt.kind,
                            color: picker.announced.color ?? game?.currentColor ?? 'red',
                            value: opt.kind === 'number' ? picker.announced.value ?? 5 : undefined,
                          },
                        })}>
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {(
                    <>
                      <p className="font-black mt-4 mb-2">
                        {picker.announced.kind === 'wild' || picker.announced.kind === 'wild4'
                          ? '🎨 ¿Qué color queda?'
                          : '¿De qué color?'}
                      </p>
                      <div className="grid grid-cols-4 gap-2">
                        {(['red', 'yellow', 'green', 'blue'] as Color[]).map((c) => (
                          <button key={c} type="button"
                            className={`announce-color ${picker.announced.color === c ? 'selected' : ''} ${
                              game && !announcementLegal(game, { ...picker.announced, color: c })
                                ? 'illegal' : ''
                            }`}
                            style={{ background: COLOR_HEX[c] }}
                            onClick={() => setPicker({
                              ...picker, announced: { ...picker.announced, color: c },
                            })}>
                            {COLOR_NAMES[c]}
                          </button>
                        ))}
                      </div>
                    </>
                  )}

                  {picker.announced.kind === 'number' && (
                    <>
                      <p className="font-black mt-4 mb-2">¿Qué número?</p>
                      <div className="grid grid-cols-5 gap-2">
                        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((v) => (
                          <button key={v} type="button"
                            className={`announce-option !text-xl ${picker.announced.value === v ? 'selected' : ''}`}
                            onClick={() => setPicker({
                              ...picker, announced: { ...picker.announced, value: v },
                            })}>
                            {v}
                          </button>
                        ))}
                      </div>
                    </>
                  )}

                  <p className="text-center text-xs font-semibold text-white/60 mt-4">
                    {game && game.pendingDraw > 0
                      ? `💥 Hay castigo +${game.pendingDraw}: solo puedes anunciar +2 o comodín +4 que alcance a apilar.`
                      : 'El anuncio tiene que encajar con la mesa: color vigente, mismo tipo o número que la de arriba, o comodín. 🤫'}
                  </p>
                  {game && !announcementLegal(game, picker.announced) && (
                    <p className="text-center text-sm font-black text-red-300 mt-2">
                      ⚠️ Ese anuncio no encaja con la mesa, elige otro
                    </p>
                  )}
                  <button className="liar-btn w-full mt-3"
                    disabled={!game || !announcementLegal(game, picker.announced)}
                    onClick={() => void playFaceDown()}>
                    🤫 Bajar boca abajo: «es {announcedLabel(picker.announced)}»
                  </button>
                  <button className="btn-ghost w-full mt-2.5"
                    onClick={() => game && setPicker({
                      mode: 'liarChoice', card: picker.card,
                      canPlayNormal: isNormallyPlayable(picker.card, game),
                    })}>
                    ← Mejor de otra forma
                  </button>
                </>
              )}

              <button className="btn-ghost w-full mt-4" onClick={() => setPicker(null)}>Cancelar</button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Reacciones a un toque 😀: flota sobre la mesa sin quitarle espacio */}
      <div className={`reaction-fab-wrap ${view.status === 'lobby' ? 'in-lobby' : ''}`}>
        <AnimatePresence>
          {reactionsOpen && (
            <>
              <motion.button type="button" aria-label="Cerrar reacciones"
                className="fixed inset-0 z-40 cursor-default bg-transparent"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                onClick={() => setReactionsOpen(false)} />
              <motion.div className="reaction-picker" role="menu" aria-label="Reacciones rápidas"
                initial={{ opacity: 0, scale: 0.6, y: 16, rotate: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0, rotate: 0 }}
                exit={{ opacity: 0, scale: 0.6, y: 16, rotate: 4 }}
                transition={{ type: 'spring', stiffness: 420, damping: 24 }}>
                {REACTIONS.map((e, i) => (
                  <motion.button key={e} type="button" className="reaction-option"
                    aria-label={`Reaccionar con ${e}`}
                    initial={{ scale: 0, y: 14 }} animate={{ scale: 1, y: 0 }}
                    transition={{ delay: i * 0.03, type: 'spring', stiffness: 500, damping: 20 }}
                    onClick={() => void sendReaction(e)}>
                    {e}
                  </motion.button>
                ))}
              </motion.div>
            </>
          )}
        </AnimatePresence>
        <button type="button" className={`reaction-fab ${reactionsOpen ? 'open' : ''}`}
          aria-label={reactionsOpen ? 'Cerrar reacciones' : 'Reaccionar con un emoji'}
          aria-expanded={reactionsOpen}
          onClick={() => setReactionsOpen((o) => !o)}>
          {reactionsOpen ? '✕' : '😀'}
        </button>
      </div>

      {/* Chat */}
      <AnimatePresence>
        {chatOpen && (
          <motion.aside className="fixed z-50 right-0 top-0 h-full w-[86vw] max-w-sm bg-[#11173a]/97 backdrop-blur border-l border-white/20 flex flex-col shadow-2xl"
            initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 300, damping: 30 }}>
            <div className="flex items-center px-4 py-3 border-b border-white/15">
              <h3 className="font-black text-lg">💬 Chat de la sala</h3>
              <button className="ml-auto btn-ghost !px-3 !py-1.5" onClick={() => setChatOpen(false)}>✕</button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
              {view.chat.length === 0 && (
                <p className="text-white/55 font-semibold text-center mt-8">Saluda a la familia 👋</p>
              )}
              {view.chat.map((m) => (
                <div key={m.id} className={m.playerId === view.youId ? 'flex' : ''}>
                  <div className={`chat-bubble ${m.playerId === view.youId ? 'mine' : ''}`}>
                    {m.playerId !== view.youId && (
                      <div className="text-xs font-black text-amber-200">{m.avatar} {m.name}</div>
                    )}
                    <div className="font-semibold">{m.text}</div>
                  </div>
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>
            <div className="px-3 pb-2 flex gap-1.5 flex-wrap justify-center">
              {QUICK_EMOJIS.map((e) => (
                <button key={e} className="text-2xl hover:scale-125 transition-transform"
                  onClick={() => void sendChat(e)} aria-label={`Enviar ${e}`}>{e}</button>
              ))}
            </div>
            <form className="p-3 flex gap-2 border-t border-white/15"
              onSubmit={(e) => { e.preventDefault(); void sendChat(chatText); }}>
              <input className="input !py-2.5" value={chatText} maxLength={200}
                onChange={(e) => setChatText(e.target.value)} placeholder="Escribe algo…" />
              <button className="btn-gold !px-4 !py-2.5" type="submit">➤</button>
            </form>
          </motion.aside>
        )}
      </AnimatePresence>

      <Toasts toasts={toasts} />
    </div>
  );
}

function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] flex flex-col items-center gap-2 px-4 w-full max-w-md pointer-events-none">
      {toasts.map((t) => <div key={t.id} className="toast text-center">{t.text}</div>)}
    </div>
  );
}
