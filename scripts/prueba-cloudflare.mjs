// Prueba en vivo contra `wrangler dev` (o cualquier despliegue del Worker):
// crea sala, entran 4, enciende packs + modo mentiroso, juega movimientos
// (incluida carta boca abajo y reto ¡Mentira!), chat, y desconexión /
// reconexión recuperando la misma mano. Verifica no-filtración de la
// carta boca abajo en las vistas ajenas.
//
// Uso: node scripts/prueba-cloudflare.mjs [http://127.0.0.1:8787]

const base = (process.argv[2] ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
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
    this.chat = [];
    this.rawMessages = [];
    this.waiters = [];
  }
  connect(code) {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`${wsBase}/ws/${code}`);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(new Error(`WS error ${this.name}: ${e.message ?? ''}`));
      this.ws.onmessage = (ev) => {
        const raw = String(ev.data);
        this.rawMessages.push(raw);
        const msg = JSON.parse(raw);
        if (msg.event === 'ack' && this.pending.has(msg.id)) {
          this.pending.get(msg.id)(msg.payload);
          this.pending.delete(msg.id);
        } else if (msg.event === 'room:view') {
          this.view = msg.payload;
        } else if (msg.event === 'game:events') {
          this.events.push(...msg.payload);
        } else if (msg.event === 'chat:message') {
          this.chat.push(msg.payload);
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Salud y cliente estático ---
const health = await (await fetch(`${base}/health`)).json();
check('GET /health', health.ok === true, JSON.stringify(health));
const home = await (await fetch(`${base}/`)).text();
check('GET / sirve el cliente compilado', home.includes('<div id="root">') || home.includes('id="root"'));
const salaPage = await (await fetch(`${base}/sala/ABC123`)).text();
check('GET /sala/CODIGO cae al SPA', salaPage.includes('id="root"'));

// --- Crear sala y entrar 4 ---
const created = await (await fetch(`${base}/api/rooms`, { method: 'POST' })).json();
check('POST /api/rooms crea código', created.ok && /^[A-Z2-9]{6}$/.test(created.code), created.code);
const code = created.code;

const names = ['Char', 'Ana', 'Beto', 'Cora'];
const clients = [];
for (const name of names) {
  const c = new Client(name);
  await c.connect(code);
  const ack = await c.emitAck('room:join', { code, name, avatar: '🦊' });
  check(`entra ${name}`, ack.ok === true, ack.error ?? '');
  c.playerId = ack.playerId;
  c.token = ack.token;
  clients.push(c);
}
const [host, ...guests] = clients;
await host.waitFor((c) => c.view?.players.length === 4, 'lobby con 4');
check('lobby con 4 y un anfitrión', host.view.players.filter((p) => p.isHost).length === 1);
check('el primero que entra es anfitrión', host.view.hostId === host.playerId);

// Sala inexistente
{
  const ghost = new Client('Fantasma');
  let gotError = false;
  await ghost.connect('ZZZZZZ').catch(() => {});
  ghost.ws.onmessage = (ev) => { if (String(ev.data).includes('no existe')) gotError = true; };
  await sleep(600);
  check('sala inexistente rechaza con error', gotError);
  ghost.close();
}

// --- Configurar packs + mentiroso e iniciar ---
const cfg = await host.emitAck('room:configure', {
  packs: { stack: true, swap: true, reverse: true, speed: true },
  modes: { liar: true },
});
check('anfitrión enciende 4 packs + mentiroso', cfg.ok === true, cfg.error ?? '');
await guests[0].waitFor((c) => c.view?.config?.modes?.liar === true, 'config reflejada');
check('config reflejada en invitados', guests[0].view.config.packs.stack === true);

const start = await host.emitAck('game:start', {});
check('inicia la partida', start.ok === true, start.error ?? '');
for (const c of clients) await c.waitFor((x) => x.view?.status === 'playing', 'jugando');
check('todos con 7 cartas', clients.every((c) => c.view.game.yourHand.length === 7));

// Privacidad de manos
{
  const handIds = clients.map((c) => new Set(c.view.game.yourHand.map((x) => x.id)));
  let leak = false;
  clients.forEach((c, i) => {
    const raw = JSON.stringify(c.view);
    handIds.forEach((ids, j) => {
      if (i === j) return;
      for (const id of ids) if (raw.includes(`"id":"${id}"`)) leak = true;
    });
  });
  check('ninguna vista filtra cartas ajenas', !leak);
}

// --- Chat ---
await host.emitAck('chat:send', { text: '¡A jugar en Cloudflare! 🎉' });
await guests[1].waitFor((c) => c.chat.some((m) => m.text.includes('Cloudflare')), 'chat');
check('chat llega a los demás', true);

// --- Jugar: primero una boca abajo + reto, luego movimientos normales ---
let faceDownDone = false;
let challengeDone = false;
let moves = 0;
const packKinds = new Set(['stack1', 'stack2', 'wildStack3', 'wildStackNumber', 'swapOne', 'passHands', 'reverseSkip', 'reverseDraw2', 'wildNoU', 'wildPowerReverse', 'speed2', 'speed3']);
let packCardsSeen = 0;
for (const c of clients) for (const card of c.view.game.yourHand) if (packKinds.has(card.kind)) packCardsSeen++;
console.log(`ℹ️ cartas de pack en manos iniciales: ${packCardsSeen}`);

for (let step = 0; step < 60 && !(faceDownDone && challengeDone && moves >= 12); step++) {
  // ¿Alguien puede retar la boca abajo?
  const liar = clients.find((c) => c.view?.game?.liarPending && c.view.game.liarPending.playerId !== c.playerId);
  if (liar && faceDownDone && !challengeDone) {
    const before = liar.events.length;
    const ack = await liar.emitAck('game:action', { type: 'challengeLiar' });
    check('reto ¡Mentira! aceptado', ack.ok === true, ack.error ?? '');
    await liar.waitFor((c) => c.events.slice(before).some((e) => e.type === 'liarRevealed'), 'revelación');
    const revealed = liar.events.find((e) => e.type === 'liarRevealed');
    check('revelación con carta real y veredicto', Boolean(revealed?.card?.id), `lied=${revealed?.lied}`);
    challengeDone = true;
    moves++;
    await sleep(60);
    continue;
  }

  const turn = clients.find((c) => c.view?.game?.turnPlayerId === c.playerId && c.view.status === 'playing');
  if (!turn) { await sleep(80); continue; }
  const g = turn.view.game;

  // Primera jugada: boca abajo mintiendo (anuncia comodín; la carta real
  // casi seguro no lo es) para poder retarla.
  if (!faceDownDone && g.pendingDraw === 0) {
    const card = g.yourHand.find((x) => x.kind === 'number') ?? g.yourHand[0];
    const realId = card.id;
    const rawBefore = clients.map((c) => c.rawMessages.length);
    const ack = await turn.emitAck('game:action', {
      type: 'playFaceDown',
      cardId: card.id,
      announced: { color: g.currentColor, kind: 'wild' },
    });
    check('baja carta boca abajo anunciando comodín', ack.ok === true, ack.error ?? '');
    if (ack.ok) {
      faceDownDone = true;
      moves++;
      await sleep(150);
      // No-filtración: ningún otro cliente recibió el id real tras la jugada.
      let leak = false;
      clients.forEach((c, i) => {
        if (c === turn) return;
        for (const raw of c.rawMessages.slice(rawBefore[i])) {
          if (raw.includes(`"id":"${realId}"`)) leak = true;
        }
      });
      check('la carta boca abajo no se filtra a los demás', !leak);
      const other = clients.find((c) => c !== turn);
      check('los demás ven carta pseudo face-down', other.view.game.topCard.id === 'face-down');
    }
    continue;
  }

  // Movimiento normal: primera carta legal (con color/objetivo si aplica),
  // o robar, o pasar tras robar.
  let ack;
  if (g.legalCardIds.length > 0 && !(g.phase === 'awaitingStack' && Math.random() < 0.3)) {
    const card = g.yourHand.find((x) => x.id === g.legalCardIds[0]);
    const payload = { type: 'playCard', cardId: card.id };
    if (!card.color) payload.chosenColor = 'red';
    if (['swap', 'swapOne'].includes(card.kind)) {
      const target = clients.find((c) => c.playerId !== turn.playerId);
      payload.targetId = target.playerId;
      if (card.kind === 'swapOne') {
        const give = g.yourHand.find((x) => x.id !== card.id);
        if (give) payload.giveCardId = give.id;
      }
    }
    ack = await turn.emitAck('game:action', payload);
    if (!ack.ok && g.canDraw) ack = await turn.emitAck('game:action', { type: 'drawCard' });
  } else if (g.canDraw) {
    ack = await turn.emitAck('game:action', { type: 'drawCard' });
  } else if (g.canPass) {
    ack = await turn.emitAck('game:action', { type: 'passAfterDraw' });
  } else {
    await sleep(80);
    continue;
  }
  if (ack?.ok) moves++;
  await sleep(60);
}
check('se jugaron movimientos reales', moves >= 8, `${moves} movimientos`);
check('boca abajo + reto completados', faceDownDone && challengeDone);

// --- Desconexión y reconexión recuperando la misma mano ---
await sleep(400); // que todas las vistas se pongan al día antes de comparar
const victim = guests[2];
const handBefore = victim.view.game.yourHand.map((c) => c.id).sort().join(',');
victim.close();
await host.waitFor(
  (c) => c.view.players.find((p) => p.id === victim.playerId)?.connected === false,
  'desconexión visible',
);
check('desconexión visible para los demás', true);

const back = new Client(victim.name);
await back.connect(code);
const reAck = await back.emitAck('room:join', { code, name: victim.name, avatar: '🦊', token: victim.token });
check('reconexión con token', reAck.ok === true && reAck.playerId === victim.playerId, reAck.error ?? '');
await back.waitFor((c) => c.view?.game?.yourHand, 'vista tras reconectar');
const handAfter = back.view.game.yourHand.map((c) => c.id).sort().join(',');
check('recupera la misma mano', handBefore === handAfter, `${back.view.game.yourHand.length} cartas`);

for (const c of [...clients, back]) c.close();
console.log(failures === 0 ? '\n🎉 PRUEBA CLOUDFLARE: TODO OK' : `\n💥 ${failures} fallos`);
process.exit(failures === 0 ? 0 : 1);
