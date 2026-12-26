// Prueba en vivo contra `wrangler dev`: los dos detalles de Char.
// 1) Un desconectado en su turno traba la partida: el anfitrión lo saca,
//    sus cartas regresan al mazo y el turno avanza; también se puede
//    sacar a un conectado y el sacado no vuelve con su token.
// 2) Reacción 😀 a un toque: llega a los demás sin ir al chat.
//
// Uso: node scripts/prueba-expulsiones-reacciones.mjs [http://127.0.0.1:8787]

const base = (process.argv[2] ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const wsBase = base.replace(/^http/, 'ws');

let failures = 0;
function check(label, cond, extra = '') {
  console.log(`${cond ? '✅' : '❌'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor(name) {
    this.name = name;
    this.seq = 0;
    this.pending = new Map();
    this.view = null;
    this.waiters = [];
    this.events = [];
    this.reactions = [];
    this.kicked = false;
  }
  connect(code) {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`${wsBase}/ws/${code}`);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(new Error(`WS error ${this.name}: ${e.message ?? ''}`));
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.event === 'ack' && this.pending.has(msg.id)) {
          this.pending.get(msg.id)(msg.payload);
          this.pending.delete(msg.id);
        } else if (msg.event === 'room:view') {
          this.view = msg.payload;
        } else if (msg.event === 'game:events') {
          this.events.push(...msg.payload);
        } else if (msg.event === 'room:reaction') {
          this.reactions.push(msg.payload);
        } else if (msg.event === 'room:kicked') {
          this.kicked = true;
        }
        this.waiters = this.waiters.filter((w) => !w());
      };
    });
  }
  emitAck(event, payload = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout ${event} (${this.name})`)), 8000);
      this.pending.set(id, (p) => { clearTimeout(timer); resolve(p); });
      this.ws.send(JSON.stringify({ id, event, payload }));
    });
  }
  waitFor(pred, label, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout esperando ${label} (${this.name})`)), timeoutMs);
      const checkNow = () => {
        if (pred(this)) { clearTimeout(timer); resolve(); return true; }
        return false;
      };
      if (!checkNow()) this.waiters.push(checkNow);
    });
  }
  close() { try { this.ws.close(); } catch { /* ya cerrado */ } }
}

async function join(code, name, avatar, token) {
  const c = new Client(name);
  await c.connect(code);
  const ack = await c.emitAck('room:join', { code, name, avatar, ...(token ? { token } : {}) });
  c.playerId = ack.playerId;
  c.token = ack.token;
  return { client: c, ack };
}

// Total de cartas en juego: mazo + manos + descarte. Sin el descarte,
// cada carta jugada antes de expulsar se cuenta como "perdida" (falso
// positivo que Scout diagnosticó en la primera corrida).
const totalCards = (view) =>
  view.game.drawPileCount + (view.game.discardPileCount ?? 0)
  + view.players.reduce((sum, p) => sum + p.cardCount, 0);

const health = await (await fetch(`${base}/health`)).json();
check('GET /health', health.ok === true, JSON.stringify(health));

const created = await (await fetch(`${base}/api/rooms`, { method: 'POST' })).json();
const code = created.code;
check('POST /api/rooms crea código', created.ok && /^[A-Z2-9]{6}$/.test(code), code);

const host = (await join(code, 'Char', '🦊')).client;
const ana = (await join(code, 'Ana', '🐼')).client;
const luis = (await join(code, 'Luis', '🦁')).client;
const marta = (await join(code, 'Marta', '🐸')).client;
const all = [host, ana, luis, marta];
await host.waitFor((c) => c.view?.players.length === 4, '4 jugadores en lobby');

// Reacción en el lobby: llega a los demás, no va al chat.
const reactionAck = await ana.emitAck('reaction:send', { emoji: '🎉' });
check('reacción aceptada', reactionAck.ok === true);
await host.waitFor((c) => c.reactions.some((r) => r.emoji === '🎉' && r.playerId === ana.playerId),
  'reacción recibida por el anfitrión');
check('la reacción no va al chat',
  !host.view.chat.some((m) => m.text === '🎉'));
const badReaction = await ana.emitAck('reaction:send', { emoji: '🍕' });
check('reacción fuera de lista rechazada', badReaction.ok === false);

await host.emitAck('game:start');
await host.waitFor((c) => c.view?.status === 'playing', 'partida iniciada');
const cardsBefore = totalCards(host.view);

// Avanzar hasta que el turno sea de alguien que no es el anfitrión.
let guard = 0;
while (host.view.game.turnPlayerId === host.playerId && guard++ < 12) {
  const legal = host.view.game.legalCardIds;
  let ack = legal.length
    ? await host.emitAck('game:action', { type: 'playCard', cardId: legal[0] })
    : await host.emitAck('game:action', { type: 'drawCard' });
  if (!ack.ok) ack = await host.emitAck('game:action', { type: 'drawCard' });
  await sleep(150);
  if (host.view.game.phase === 'awaitingDrawPlay' && host.view.game.turnPlayerId === host.playerId) {
    await host.emitAck('game:action', { type: 'passAfterDraw' });
    await sleep(150);
  }
}
const stuckId = host.view.game.turnPlayerId;
check('turno de un invitado', stuckId !== host.playerId);
const stuck = all.find((c) => c.playerId === stuckId);
const stuckCards = host.view.players.find((p) => p.id === stuckId).cardCount;

// Se desconecta en su turno: queda en gris y traba la partida.
stuck.close();
await host.waitFor(
  (c) => c.view.players.some((p) => p.id === stuckId && !p.connected)
    && c.view.game.turnPlayerId === stuckId,
  'desconectado en su turno',
);
check('desconectado en gris en su turno', true, `${stuck.name} con ${stuckCards} cartas`);

// El anfitrión lo saca: cartas al mazo, aviso y turno avanza.
const kickAck = await host.emitAck('host:kick', { targetId: stuckId });
check('anfitrión saca al desconectado', kickAck.ok === true, kickAck.error ?? '');
await host.waitFor((c) => !c.view.players.some((p) => p.id === stuckId), 'sacado fuera de la mesa');
check('quedan 3 jugadores', host.view.players.length === 3);
check('el turno avanzó', host.view.game.turnPlayerId !== stuckId,
  `ahora va ${host.view.players.find((p) => p.id === host.view.game.turnPlayerId)?.name}`);
check('ninguna carta se perdió', totalCards(host.view) === cardsBefore,
  `${cardsBefore} cartas antes y después`);
check('evento playerRemoved con cartas devueltas',
  host.events.some((e) => e.type === 'playerRemoved' && e.playerId === stuckId
    && e.cardsReturned === stuckCards));
check('aviso en el chat de la sala',
  host.view.chat.some((m) => m.text.includes('volvieron al mazo')));

// El sacado no puede volver con su token a esta partida.
const back = new Client(stuck.name);
await back.connect(code);
const backAck = await back.emitAck('room:join', {
  code, name: stuck.name, avatar: '🐼', token: stuck.token,
});
check('el sacado no vuelve con su token', backAck.ok === false, backAck.error ?? '');
back.close();

// También se puede sacar a un conectado; recibe room:kicked.
const connectedTarget = all.find(
  (c) => c !== host && c !== stuck && host.view.players.some((p) => p.id === c.playerId),
);
const kickConnected = await host.emitAck('host:kick', { targetId: connectedTarget.playerId });
check('anfitrión saca a un conectado en partida', kickConnected.ok === true);
await connectedTarget.waitFor((c) => c.kicked, 'aviso room:kicked');
check('el conectado sacado recibió el aviso', connectedTarget.kicked);
await host.waitFor((c) => c.view.players.length === 2, 'quedan 2');
check('ninguna carta se perdió al sacar al conectado',
  totalCards(host.view) === cardsBefore);

// Reacción en plena mesa.
const lastGuest = all.find(
  (c) => c !== host && host.view.players.some((p) => p.id === c.playerId),
);
await lastGuest.emitAck('reaction:send', { emoji: '🤥' });
await host.waitFor((c) => c.reactions.some((r) => r.emoji === '🤥'), 'reacción en mesa');
check('reacción en mesa recibida', true);

for (const c of all) c.close();
console.log(failures === 0 ? '\n🎉 Todo verde' : `\n💥 ${failures} fallos`);
process.exit(failures === 0 ? 0 : 1);
