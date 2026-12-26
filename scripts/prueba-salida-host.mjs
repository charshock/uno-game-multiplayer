// Prueba en vivo contra `wrangler dev`: el caso que reportó Char.
// El host se sale al menú en el lobby, la invitada queda de anfitriona
// interina (configura la regla de casa), el host regresa con código +
// token y recupera asiento y rol; ya en partida se desconecta, regresa
// y recupera su mano. También verifica el interruptor de la regla
// «comer hasta que salga jugable» (activado por defecto).
//
// Uso: node scripts/prueba-salida-host.mjs [http://127.0.0.1:8787]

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

const health = await (await fetch(`${base}/health`)).json();
check('GET /health', health.ok === true, JSON.stringify(health));

const created = await (await fetch(`${base}/api/rooms`, { method: 'POST' })).json();
check('POST /api/rooms crea código', created.ok && /^[A-Z2-9]{6}$/.test(created.code), created.code);
const code = created.code;

const host = await join(code, 'Char', '🦊');
check('entra el host', host.ack.ok === true, host.ack.error ?? '');
const guest = await join(code, 'Ana', '🐼');
check('entra la invitada', guest.ack.ok === true, guest.ack.error ?? '');
await guest.client.waitFor((c) => c.view?.players.length === 2, 'lobby con 2');
check('regla de casa activada por defecto para todos',
  guest.client.view.config.houseRules.drawUntilPlayable === true);
check('el host es dueño y anfitrión',
  guest.client.view.hostId === host.client.playerId
  && guest.client.view.ownerHostId === host.client.playerId);

// --- El host se sale al menú en el lobby ---
const leaveAck = await host.client.emitAck('room:leave', {});
check('host sale al menú (room:leave)', leaveAck.ok === true, leaveAck.error ?? '');
host.client.close();
await guest.client.waitFor(
  (c) => c.view?.hostId === guest.client.playerId
    && c.view.players.some((p) => p.id === host.client.playerId && !p.connected),
  'interina tras la salida',
);
check('la invitada queda de anfitriona interina', true);
check('el asiento del host sigue en la sala',
  guest.client.view.players.length === 2
  && guest.client.view.players.find((p) => p.id === host.client.playerId)?.isOwnerHost === true);

// La interina configura la regla de casa y no puede expulsar al dueño.
const cfgAck = await guest.client.emitAck('room:configure', {
  houseRules: { drawUntilPlayable: false },
});
check('la interina apaga la regla de casa', cfgAck.ok === true, cfgAck.error ?? '');
await guest.client.waitFor(
  (c) => c.view?.config?.houseRules?.drawUntilPlayable === false,
  'regla apagada reflejada',
);
check('regla oficial reflejada en la vista', true);
const kickAck = await guest.client.emitAck('host:kick', { targetId: host.client.playerId });
check('la interina no puede expulsar al dueño', kickAck.ok === false, kickAck.error ?? '');

// --- El host regresa con código + token ---
const hostBack = await join(code, 'Char', '🦊', host.client.token);
check('host regresa con su token', hostBack.ack.ok === true && hostBack.ack.reconnected === true,
  hostBack.ack.error ?? '');
check('recupera el mismo asiento', hostBack.client.playerId === host.client.playerId);
await hostBack.client.waitFor(
  (c) => c.view?.hostId === host.client.playerId && c.view.players.length === 2,
  'rol recuperado',
);
check('recupera el rol de anfitrión', true);
check('la configuración de la interina se conserva',
  hostBack.client.view.config.houseRules.drawUntilPlayable === false);

// Vuelve a encender la regla de casa y arranca la partida.
await hostBack.client.emitAck('room:configure', { houseRules: { drawUntilPlayable: true } });
const startAck = await hostBack.client.emitAck('game:start', {});
check('inicia la partida', startAck.ok === true, startAck.error ?? '');
await hostBack.client.waitFor((c) => c.view?.status === 'playing', 'jugando');
await guest.client.waitFor((c) => c.view?.status === 'playing', 'jugando invitada');
const handBefore = hostBack.client.view.game.yourHand.map((c) => c.id).sort().join(',');
check('host con 7 cartas', hostBack.client.view.game.yourHand.length === 7);

// --- En partida: cierra la pestaña y regresa ---
hostBack.client.close();
await guest.client.waitFor(
  (c) => c.view?.status === 'playing' && c.view.hostId === guest.client.playerId
    && c.view.players.some((p) => p.id === host.client.playerId && !p.connected),
  'interina en partida',
);
check('en partida la invitada queda de interina', true);

// Sin token no entra a media partida; con token sí, misma mano y rol.
const stranger = await join(code, 'Char', '🦊');
check('sin token no se entra a media partida', stranger.ack.ok === false, stranger.ack.error ?? '');
stranger.client.close();

const hostAgain = await join(code, 'Char', '🦊', host.client.token);
check('host regresa a media partida con token', hostAgain.ack.ok === true, hostAgain.ack.error ?? '');
await hostAgain.client.waitFor(
  (c) => c.view?.status === 'playing' && c.view.hostId === host.client.playerId,
  'rol y mano recuperados',
);
const handAfter = hostAgain.client.view.game.yourHand.map((c) => c.id).sort().join(',');
check('recupera la misma mano', handBefore === handAfter,
  `${hostAgain.client.view.game.yourHand.length} cartas`);
check('recupera el rol en partida', true);

// Salir al menú a media partida y volver otra vez.
await hostAgain.client.emitAck('room:leave', {});
hostAgain.client.close();
await guest.client.waitFor((c) => c.view?.hostId === guest.client.playerId, 'interina otra vez');
const hostThird = await join(code, 'Char', '🦊', host.client.token);
await hostThird.client.waitFor(
  (c) => c.view?.status === 'playing' && c.view.hostId === host.client.playerId,
  'tercer regreso',
);
check('salir al menú en partida y volver también funciona',
  hostThird.client.view.game.yourHand.map((c) => c.id).sort().join(',') === handBefore);

await sleep(100);
for (const c of [guest.client, hostThird.client]) c.close();
console.log(failures === 0 ? '\n🎉 PRUEBA SALIDA HOST: TODO OK' : `\n💥 ${failures} fallos`);
process.exit(failures === 0 ? 0 : 1);
