// Verificación en vivo del timer de turno (20 s) contra producción:
// crea sala con 2 jugadores, inicia y NO juega: el primer jugador debe
// recibir el castigo (roba 1 carta), el evento turnTimeout y un turno nuevo
// con turnDeadlineAt renovado.
// Uso: node scripts/prueba-timer-produccion.mjs [https://una-juego.tiago-arrietaq.workers.dev]

const base = (process.argv[2] ?? 'https://una-juego.tiago-arrietaq.workers.dev').replace(/\/$/, '');
const wsBase = base.replace(/^http/, 'ws');

let failures = 0;
function check(label, cond, extra = '') {
  console.log(`${cond ? '✅' : '❌'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!cond) failures++;
}

class Client {
  constructor(name) {
    this.name = name;
    this.seq = 0;
    this.pending = new Map();
    this.view = null;
    this.events = [];
    this.waiters = [];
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
  waitFor(pred, label, timeoutMs = 10000) {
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const health = await (await fetch(`${base}/health`)).json();
check('GET /health', health.ok === true);

const created = await (await fetch(`${base}/api/rooms`, { method: 'POST' })).json();
check('crea sala', created.ok && typeof created.code === 'string', created.code);
const code = created.code;

const a = new Client('A');
const b = new Client('B');
await a.connect(code);
await b.connect(code);
const ackA = await a.emitAck('room:join', { code, name: 'A', avatar: '🦊' });
check('A entra', ackA.ok === true, ackA.error ?? '');
a.playerId = ackA.playerId;
const ackB = await b.emitAck('room:join', { code, name: 'B', avatar: '🐱' });
check('B entra', ackB.ok === true, ackB.error ?? '');
b.playerId = ackB.playerId;
await a.waitFor((c) => c.view?.players.length === 2, 'lobby con 2');

const start = await a.emitAck('game:start', {});
check('inicia partida', start.ok === true, start.error ?? '');
await a.waitFor((c) => c.view?.status === 'playing' && c.view?.game, 'jugando');
await b.waitFor((c) => c.view?.status === 'playing' && c.view?.game, 'jugando B');

// Nadie juega: tras ~20 s debe caer el castigo sobre quien tenga el turno.
const handA0 = a.view.game.yourHand.length;
const handB0 = b.view.game.yourHand.length;
const deadline0 = a.view.game.turnDeadlineAt ?? a.view.turnDeadlineAt;
check('turnDeadlineAt expuesto al iniciar', typeof deadline0 === 'number', String(deadline0));
check('deadline ~20 s por delante', deadline0 - Date.now() > 10000 && deadline0 - Date.now() <= 21000, `${Math.round((deadline0 - Date.now()) / 1000)}s`);

console.log('⏳ esperando el vencimiento del turno (hasta 35 s)…');
await a.waitFor(
  (c) => c.events.some((e) => e.type === 'turnTimeout'),
  'turnTimeout',
  35000,
);
const evs = a.events;
const iTimeout = evs.findIndex((e) => e.type === 'turnTimeout');
const timeoutPlayerId = evs[iTimeout].playerId;
const iDrew = evs.findIndex((e) => e.type === 'drewCards' && e.penalty === true && e.count === 1, 0);
check('evento turnTimeout recibido', iTimeout >= 0);
check('drewCards penalidad 1 antes del timeout', iDrew >= 0 && iDrew < iTimeout, JSON.stringify(evs[iDrew]));
const iTurn = evs.findIndex((e) => e.type === 'turnChanged', iTimeout);
check('turnChanged después del timeout', iTurn > iTimeout);

const timedOut = timeoutPlayerId === a.playerId ? a : b;
const other = timedOut === a ? b : a;
const hand0 = timedOut === a ? handA0 : handB0;
// Esperar a que la vista del vencido se actualice tras el evento.
await timedOut.waitFor(
  (c) => (c.view.game.turnDeadlineAt ?? c.view.turnDeadlineAt) > deadline0 + 5000,
  'vista renovada',
  10000,
).catch(() => {});
check('el vencido robó 1 carta por el castigo', timedOut.view.game.yourHand.length === hand0 + 1, `${hand0} -> ${timedOut.view.game.yourHand.length}`);
const deadline1 = timedOut.view.game.turnDeadlineAt ?? timedOut.view.turnDeadlineAt;
check('nuevo deadline renovado (~20 s por delante)', typeof deadline1 === 'number' && deadline1 - Date.now() > 10000, `${Math.round((deadline1 - Date.now()) / 1000)}s`);
const otherHand0 = timedOut === a ? handB0 : handA0;
check('el otro jugador no recibió cartas extra', other.view.game.yourHand.length === otherHand0);

a.close();
b.close();
console.log(failures === 0 ? '\n🎉 PRUEBA TIMER: TODO OK' : `\n💥 ${failures} fallos`);
process.exit(failures === 0 ? 0 : 1);
