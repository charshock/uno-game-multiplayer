import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { motion, AnimatePresence } from 'motion/react';
import type { Card, Color } from '@una/engine';
import { GAME_NAME, GAME_TAGLINE } from './config';
import type { ChatMessage, GameEventMsg, RoomView } from './types';

const AVATARS = ['🦊', '🐼', '🦁', '🐸', '🦄', '🐙', '🦉', '🐯', '🦖', '🐰', '🤖', '👽'];
const QUICK_EMOJIS = ['😂', '😱', '🔥', '👏', '😈', '🥳', '💀', '❤️', '🎉', '🙈'];
const COLOR_NAMES: Record<Color, string> = { red: 'ROJO', yellow: 'AMARILLO', green: 'VERDE', blue: 'AZUL' };
const COLOR_HEX: Record<Color, string> = { red: '#e84118', yellow: '#f39c12', green: '#079992', blue: '#1e3791' };

interface Session { code: string; playerId: string; token: string; name: string; avatar: string }
interface Toast { id: number; text: string }
interface FloatEmoji { id: number; emoji: string; left: number }

function cardSymbol(card: Card): string {
  switch (card.kind) {
    case 'number': return String(card.value);
    case 'skip': return '⊘';
    case 'reverse': return '↺';
    case 'draw2': return '+2';
    case 'wild': return '★';
    case 'wild4': return '+4';
    case 'swap': return '⇄';
  }
}

function GameCard({ card, size = '', className = '', style, onClick }: {
  card: Card; size?: string; className?: string; style?: React.CSSProperties; onClick?: () => void;
}) {
  const colorClass = card.color ? `card-${card.color}` : 'card-wild';
  const symbol = cardSymbol(card);
  return (
    <div
      className={`game-card ${colorClass} ${size} ${className}`}
      style={style}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      aria-label={card.color ? `${COLOR_NAMES[card.color]} ${symbol}` : `Comodín ${symbol}`}
    >
      <span className="corner tl">{symbol}</span>
      <span className="symbol">{symbol}</span>
      <span className="corner br">{symbol}</span>
      {card.color && <span className="color-tag">{COLOR_NAMES[card.color]}</span>}
      {!card.color && <span className="color-tag">{card.kind === 'swap' ? 'INTERCAMBIO' : 'COMODÍN'}</span>}
    </div>
  );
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
  return useCallback((kind: 'pop' | 'draw' | 'penalty' | 'uno' | 'win' | 'chat') => {
    if (!enabled) return;
    try {
      ctxRef.current ??= new AudioContext();
      const ctx = ctxRef.current;
      if (ctx.state === 'suspended') void ctx.resume();
      const notes: Record<string, number[]> = {
        pop: [520, 780], draw: [330], penalty: [220, 185, 147],
        uno: [659, 880, 1318], win: [523, 659, 784, 1046, 1318], chat: [880],
      };
      notes[kind].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = kind === 'penalty' ? 'sawtooth' : 'triangle';
        osc.frequency.value = freq;
        const t = ctx.currentTime + i * 0.09;
        gain.gain.setValueAtTime(0.12, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t); osc.stop(t + 0.24);
      });
    } catch { /* sin sonido, sin problema */ }
  }, [enabled]);
}

export default function App() {
  const socketRef = useRef<Socket | null>(null);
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
  const [chatText, setChatText] = useState('');
  const [unread, setUnread] = useState(0);
  const [soundOn, setSoundOn] = useState(true);
  const [picker, setPicker] = useState<{ card: Card; targetId?: string } | null>(null);
  const [unoBanner, setUnoBanner] = useState<string | null>(null);
  const [flashKey, setFlashKey] = useState(0);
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
    const socket = io({ transports: ['websocket', 'polling'] });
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
        if (ev.type === 'cardPlayed') playSoundRef.current('pop');
        if (ev.type === 'drewCards') playSoundRef.current(ev.penalty ? 'penalty' : 'draw');
        if (ev.type === 'colorChanged') setFlashKey((k) => k + 1);
        if (ev.type === 'unoCalled') {
          playSoundRef.current('uno');
          setUnoBanner(`¡${GAME_NAME.replace(/[¡!]/g, '')}, ${playerName(ev.playerId)}!`);
          setTimeout(() => setUnoBanner(null), 1600);
        }
        if (ev.type === 'unoCaught') toast(`😱 ¡${playerName(ev.playerId)} cachó a ${playerName(ev.targetId)}! Roba 2`);
        if (ev.type === 'handsSwapped') toast(`⇄ ¡${playerName(ev.playerId)} intercambió manos con ${playerName(ev.targetId)}!`);
        if (ev.type === 'skipped') toast(`⊘ ${playerName(ev.playerId)} pierde su turno`);
        if (ev.type === 'directionChanged') toast('↺ ¡Cambia la dirección!');
        if (ev.type === 'reshuffled') toast('🔀 Se acabó el mazo: rebarajando el descarte');
        if (ev.type === 'roundEnded') playSoundRef.current('win');
      }
    });
    socket.on('room:kicked', (payload: { error: string }) => {
      localStorage.removeItem('una-session');
      setView(null);
      history.replaceState(null, '', '/');
      toast(payload.error);
    });
    socket.on('error', (payload: { error: string }) => toast(payload.error));

    // Reconexión automática si venimos de un link con sesión guardada
    const raw = localStorage.getItem('una-session');
    const pathCode = location.pathname.match(/\/sala\/([A-Za-z0-9]+)/)?.[1]?.toUpperCase();
    if (raw && pathCode) {
      try {
        const session = JSON.parse(raw) as Session;
        if (session.code === pathCode) {
          socket.emit('room:join', { code: pathCode, name: session.name, avatar: session.avatar, token: session.token },
            (res: { ok: boolean; error?: string }) => {
              if (!res.ok) toast(res.error ?? 'No se pudo volver a la sala');
            });
        }
      } catch { /* sesión corrupta, se ignora */ }
    }
    return () => { socket.disconnect(); };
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
    return new Promise((resolve) => {
      socketRef.current?.emit(event, payload, resolve);
    });
  }, []);

  async function enterRoom(mode: 'create' | 'join') {
    const cleanName = name.trim();
    if (!cleanName) { toast('Escribe tu nombre primero 😊'); return; }
    if (mode === 'join' && joinCode.trim().length < 4) { toast('Escribe el código de la sala'); return; }
    setBusy(true);
    localStorage.setItem('una-name', cleanName);
    localStorage.setItem('una-avatar', avatar);
    const res = mode === 'create'
      ? await emitAck('room:create', { name: cleanName, avatar })
      : await emitAck('room:join', { code: joinCode.trim().toUpperCase(), name: cleanName, avatar });
    setBusy(false);
    if (!res.ok || !res.code || !res.playerId || !res.token) {
      toast(res.error ?? 'Algo salió mal, inténtalo otra vez');
      return;
    }
    const session: Session = { code: res.code, playerId: res.playerId, token: res.token, name: cleanName, avatar };
    localStorage.setItem('una-session', JSON.stringify(session));
    history.replaceState(null, '', `/sala/${res.code}`);
  }

  async function act(payload: Record<string, unknown>) {
    const res = await emitAck('game:action', payload);
    if (!res.ok) toast(res.error ?? 'Jugada no válida');
    return res.ok;
  }

  function onCardTap(card: Card) {
    const game = view?.game;
    if (!game || !game.legalCardIds.includes(card.id)) return;
    if (card.kind === 'wild' || card.kind === 'wild4' || card.kind === 'swap') {
      setPicker({ card });
    } else {
      void act({ type: 'playCard', cardId: card.id });
    }
  }

  async function pickColor(color: Color) {
    if (!picker) return;
    if (picker.card.kind === 'swap' && !picker.targetId) return;
    const ok = await act({
      type: 'playCard', cardId: picker.card.id, chosenColor: color,
      ...(picker.targetId ? { targetId: picker.targetId } : {}),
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

  const me = view?.players.find((p) => p.id === view.youId);
  const isHost = view?.hostId === view?.youId;
  const game = view?.game;
  const myTurn = game?.turnPlayerId === view?.youId && view?.status === 'playing';
  const opponents = useMemo(() => {
    if (!view) return [];
    const idx = view.players.findIndex((p) => p.id === view.youId);
    return [...view.players.slice(idx + 1), ...view.players.slice(0, idx)];
  }, [view]);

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
    <div className="confetti-bg min-h-full flex flex-col relative overflow-hidden">
      {/* Encabezado */}
      <header className="relative z-20 flex items-center gap-2 px-3 sm:px-5 py-3">
        <Logo />
        <button onClick={() => void shareLink()}
          className="ml-1 bg-white/10 border border-white/25 rounded-full px-3 py-1.5 font-black tracking-widest hover:bg-white/20 transition whitespace-nowrap text-sm sm:text-base">
          <span className="hidden sm:inline">Sala </span>{view.code} 🔗
        </button>
        {game && (
          <span className="hidden sm:inline bg-white/10 border border-white/20 rounded-full px-3 py-1.5 font-bold text-sm">
            Ronda {game.roundNumber} · {game.direction === 1 ? '➡️' : '⬅️'}
          </span>
        )}
        <div className="ml-auto flex gap-2">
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
                  <span className="player-avatar">{p.avatar}</span>
                  <span className="font-black mt-1 max-w-[110px] truncate">{p.name}</span>
                  <span className="text-xs font-bold text-white/65">
                    {p.isHost ? '👑 Anfitrión' : p.connected ? 'Listo ✅' : 'Desconectado 💤'}
                  </span>
                  {isHost && p.id !== view.youId && (
                    <button className="absolute top-1.5 right-2 text-white/60 hover:text-red-300 font-black"
                      title={`Sacar a ${p.name}`}
                      onClick={() => void emitAck('host:kick', { targetId: p.id }).then((r) => { if (!r.ok) toast(r.error ?? 'No se pudo'); })}>
                      ✕
                    </button>
                  )}
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
          <p className="mt-4 font-bold text-white/70">{view.players.length}/10 jugadores</p>

          <div className="panel mt-5 px-5 py-4 w-full max-w-md">
            <p className="font-black">🃏 Packs de cartas nuevas</p>
            <div className="mt-2 grid grid-cols-2 gap-2 text-sm font-bold text-white/70">
              {(['stack', 'swap', 'reverse', 'speed'] as const).map((pack) => (
                <label key={pack} className="flex items-center gap-2 bg-white/5 rounded-xl px-3 py-2">
                  <input type="checkbox" disabled checked={view.config.packs[pack]} className="accent-amber-400 w-4 h-4" />
                  {pack === 'stack' ? 'Stack' : pack === 'swap' ? 'Swap' : pack === 'reverse' ? 'Reverse' : 'Speed'}
                  <span className="ml-auto text-[10px] bg-amber-400/25 text-amber-200 rounded-full px-2 py-0.5">FASE 2</span>
                </label>
              ))}
            </div>
            <p className="text-xs text-white/55 mt-2 font-semibold">
              Hoy: clásico completo con apilar +2 y +4, como en casa. 🏠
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
        <main className="relative z-10 flex-1 flex flex-col px-2 sm:px-4 pb-3 max-w-6xl w-full mx-auto">
          {/* Rivales */}
          <div className="flex gap-2 overflow-x-auto no-scrollbar py-2 px-1 justify-start sm:justify-center">
            {opponents.map((p) => (
              <div key={p.id} className={`player-chip ${game.turnPlayerId === p.id ? 'turn' : ''} ${p.connected ? '' : 'offline'}`}>
                <span className="player-avatar">{p.avatar}</span>
                <span className="font-black text-sm max-w-[84px] truncate">{p.name}</span>
                <span className="card-count">🃏 {p.cardCount}</span>
                <span className="text-[11px] font-bold text-amber-200">{p.score} pts</span>
                {!p.connected && <span className="text-[11px] font-bold">💤 desconectado</span>}
                {game.unoWindow?.playerId === p.id && (
                  <span className="absolute -top-2 -right-1 bg-red-500 border-2 border-white rounded-full px-2 py-0.5 text-xs font-black rotate-6 animate-bounce">
                    {game.unoWindow.called ? '¡UNA!' : '¿UNA?'}
                  </span>
                )}
                {isHost && !p.connected && view.status === 'playing' && (
                  <button className="mt-1 text-[11px] font-black bg-red-500/80 hover:bg-red-500 rounded-full px-2 py-0.5"
                    onClick={() => {
                      if (confirm(`¿Sacar a ${p.name} de la partida?`)) {
                        void emitAck('host:kick', { targetId: p.id }).then((r) => { if (!r.ok) toast(r.error ?? 'No se pudo'); });
                      }
                    }}>
                    Sacar
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Mesa */}
          <div className="flex-1 flex flex-col justify-center">
          <div key={flashKey} className={`table-felt ${flashKey ? 'color-flash' : ''} relative mx-auto w-full max-w-3xl px-4 py-6 sm:py-9 flex flex-col items-center gap-3`}>
            <div className="flex items-end gap-5 sm:gap-9">
              <button
                className="relative group"
                disabled={!game.canDraw}
                onClick={() => void act({ type: 'drawCard' })}
                aria-label="Robar carta"
                title={game.pendingDraw > 0 ? `Robar ${game.pendingDraw}` : 'Robar una carta'}
              >
                <div className={`game-card card-back big ${game.canDraw ? 'ring-4 ring-amber-300 animate-pulse' : ''} group-hover:-translate-y-1.5 transition-transform`}>
                  <span className="symbol">1</span>
                </div>
                <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 bg-black/70 border border-white/40 rounded-full px-2.5 py-0.5 text-xs font-black whitespace-nowrap">
                  {game.drawPileCount} en el mazo
                </span>
              </button>

              <div className="relative">
                <div key={game.topCard.id} className="card-slam">
                  <GameCard card={game.topCard} size="big" />
                </div>
                <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 rounded-full px-3 py-0.5 text-xs font-black border-2 border-white whitespace-nowrap"
                  style={{ background: COLOR_HEX[game.currentColor] }}>
                  {COLOR_NAMES[game.currentColor]}
                </span>
              </div>
            </div>

            <div className="h-12 flex items-center">
              {game.pendingDraw > 0 && view.status === 'playing' ? (
                <div className="pending-badge" style={{ transform: `scale(${1 + Math.min(game.pendingDraw, 16) * 0.02})` }}>
                  💥 Castigo acumulado: +{game.pendingDraw}
                </div>
              ) : (
                <p className="font-black text-lg drop-shadow">
                  {view.status === 'roundEnd'
                    ? '🏁 Ronda terminada'
                    : myTurn
                      ? game.phase === 'awaitingDrawPlay'
                        ? '👆 Baja la que robaste o pasa'
                        : '⭐ ¡Es tu turno!'
                      : `Turno de ${view.players.find((p) => p.id === game.turnPlayerId)?.name ?? '…'}`}
                </p>
              )}
            </div>
          </div>

          {/* Acciones rápidas */}
          <div className="flex flex-wrap items-center justify-center gap-3 mt-3 min-h-[58px]">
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
              <button className="btn-ghost" onClick={() => void act({ type: 'passAfterDraw' })}>Pasar ⏭️</button>
            )}
            {myTurn && game.canDraw && game.pendingDraw === 0 && (
              <span className="font-bold text-white/75">Toca una carta brillante o roba del mazo 👆</span>
            )}
            {myTurn && game.pendingDraw > 0 && (
              <span className="font-bold text-white/85">
                Apila un {game.pendingKind === 'wild4' ? '+4' : '+2 o +4'}… o roba {game.pendingDraw} 😬
              </span>
            )}
          </div>

          </div>
          {/* Mi mano */}
          <div className="mt-auto">
            <div className="flex items-center justify-center gap-2 font-black">
              <span className="player-avatar !w-10 !h-10 !text-xl">{me?.avatar}</span>
              <span>{me?.name} (tú)</span>
              <span className="card-count">🃏 {game.yourHand.length}</span>
              <span className="text-amber-200 text-sm">{me?.score} pts</span>
            </div>
            <div className="flex overflow-x-auto no-scrollbar px-6 pt-7 pb-2 justify-start sm:justify-center">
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
                      style={{ zIndex: playable ? 3 : 1 }}>
                      <GameCard card={card}
                        className={`hand-card ${playable ? 'playable' : myTurn ? 'dim' : ''}`}
                        onClick={() => onCardTap(card)} />
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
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
                    <span>{p.avatar}</span>
                    <span className="truncate">{p.name}{p.id === view.youId ? ' (tú)' : ''}</span>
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
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Selector de color / intercambio */}
      <AnimatePresence>
        {picker && (
          <motion.div className="fixed inset-0 z-50 grid place-items-center bg-black/60 px-4"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={() => setPicker(null)}>
            <motion.div className="panel p-6 w-full max-w-sm" onClick={(e) => e.stopPropagation()}
              initial={{ scale: 0.7, rotate: -3 }} animate={{ scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 320, damping: 20 }}>
              {picker.card.kind === 'swap' && !picker.targetId ? (
                <>
                  <h3 className="text-2xl font-black text-center">⇄ ¿Con quién intercambias manos?</h3>
                  <div className="mt-4 space-y-2">
                    {opponents.map((p) => (
                      <button key={p.id} className="btn-ghost w-full flex items-center gap-3 !rounded-2xl"
                        onClick={() => setPicker({ ...picker, targetId: p.id })}>
                        <span className="text-2xl">{p.avatar}</span>
                        <span className="font-black">{p.name}</span>
                        <span className="ml-auto card-count">🃏 {p.cardCount}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <h3 className="text-2xl font-black text-center">🎨 Elige el color</h3>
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
              <button className="btn-ghost w-full mt-4" onClick={() => setPicker(null)}>Cancelar</button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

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
