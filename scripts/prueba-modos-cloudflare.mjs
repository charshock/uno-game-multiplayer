// Partidas simuladas de los modos Mentiroso y Sin piedad contra
// `wrangler dev` (o cualquier despliegue del Worker):
// - Mentiroso: un farol con verdad retado y una mentira retada, con
//   no-filtración de la carta real antes del reto.
// - Sin piedad: el 7 intercambia manos, el 0 pasa manos, +10 apilado con
//   +10 y eliminación a 25 cartas. Como el reparto es aleatorio, se buscan
//   salas hasta dar con las manos necesarias (el script controla a todos
//   los clientes, así que ve todas las manos).
//
// Uso: node scripts/prueba-modos-cloudflare.mjs [http://127.0.0.1:8787]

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
    this.events = [];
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

async function makeRoom(names, modes) {
  const created = await (await fetch(`${base}/api/rooms`, { method: 'POST' })).json();
  const clients = [];
  for (const name of names) {
    const c = new Client(name);
    await c.connect(created.code);
    const ack = await c.emitAck('room:join', { code: created.code, name, avatar: '🦊' });
    if (!ack.ok) throw new Error(`join ${name}: ${ack.error}`);
    c.playerId = ack.playerId;
    c.token = ack.token;
    clients.push(c);
  }
  const host = clients[0];
  const cfg = await host.emitAck('room:configure', { modes });
  if (!cfg.ok) throw new Error(`configure: ${cfg.error}`);
  const start = await host.emitAck('game:start', {});
  if (!start.ok) throw new Error(`start: ${start.error}`);
  for (const c of clients) await c.waitFor((x) => x.view?.status === 'playing', 'jugando');
  await sleep(80);
  return { code: created.code, clients, host };
}

const turnClient = (clients) =>
  clients.find((c) => c.view?.game?.turnPlayerId === c.playerId && c.view.status === 'playing');

/** Anuncio legal y verdadero para una carta real, o null si no encaja. */
function truthfulAnnouncement(card, game) {
  if (game.pendingDraw > 0) return null;
  if (card.kind === 'wild' || card.kind === 'swap') {
    return { color: game.currentColor, kind: 'wild' };
  }
  if (card.kind === 'wild4') return { color: game.currentColor, kind: 'wild4' };
  if (!['number', 'skip', 'reverse', 'draw2'].includes(card.kind)) return null;
  const top = game.liarPending?.announced ?? game.topCard;
  const fits =
    card.color === game.currentColor ||
    (card.kind === 'number' && top.kind === 'number' && card.value === top.value) ||
    (card.kind !== 'number' && card.kind === top.kind);
  if (!fits) return null;
  return {
    color: card.color,
    kind: card.kind,
    ...(card.kind === 'number' ? { value: card.value } : {}),
  };
}

/** Movimiento genérico seguro: bajar legal sencilla, robar o pasar. */
async function genericMove(clients) {
  const turn = turnClient(clients);
  if (!turn) { await sleep(60); return false; }
  const g = turn.view.game;
  let ack;
  const playable = g.yourHand.filter((x) => g.legalCardIds.includes(x.id));
  const simple = playable.find((x) => x.color && x.kind === 'number');
  if (simple && g.pendingDraw === 0) {
    ack = await turn.emitAck('game:action', { type: 'playCard', cardId: simple.id });
  } else if (g.canDraw) {
    ack = await turn.emitAck('game:action', { type: 'drawCard' });
  } else if (g.canPass) {
    ack = await turn.emitAck('game:action', { type: 'passAfterDraw' });
  } else if (playable.length > 0) {
    const card = playable[0];
    const payload = { type: 'playCard', cardId: card.id };
    if (!card.color) payload.chosenColor = 'red';
    if (['swap', 'swapOne'].includes(card.kind)) {
      payload.targetId = clients.find((c) => c.playerId !== turn.playerId).playerId;
      if (card.kind === 'swapOne') {
        payload.giveCardId = g.yourHand.find((x) => x.id !== card.id)?.id;
      }
    }
    ack = await turn.emitAck('game:action', payload);
  }
  await sleep(50);
  return ack?.ok === true;
}

// ================= Mentiroso: verdad y mentira retadas =================
{
  const { clients } = await makeRoom(['Char', 'Ana', 'Beto', 'Cora'], { liar: true });
  check('sala mentiroso creada y jugando', clients.every((c) => c.view.config.modes.liar));

  let truthDone = false;
  let lieDone = false;
  for (let step = 0; step < 120 && !(truthDone && lieDone); step++) {
    const turn = turnClient(clients);
    if (!turn) { await sleep(60); continue; }
    const g = turn.view.game;
    const wantTruth = !truthDone;
    let played = false;
    if (g.pendingDraw === 0 && g.phase === 'awaitingPlay') {
      if (wantTruth) {
        const card = g.yourHand.find((x) => truthfulAnnouncement(x, g));
        if (card) {
          const announced = truthfulAnnouncement(card, g);
          const ack = await turn.emitAck('game:action', {
            type: 'playFaceDown', cardId: card.id, announced,
          });
          played = ack.ok;
          if (played) console.log(`ℹ️ ${turn.name} baja boca abajo diciendo la verdad (${announced.kind})`);
        }
      } else {
        const card = g.yourHand.find((x) => x.kind === 'number');
        if (card) {
          const rawBefore = clients.map((c) => c.rawMessages.length);
          const ack = await turn.emitAck('game:action', {
            type: 'playFaceDown', cardId: card.id,
            announced: { color: g.currentColor, kind: 'wild' },
          });
          played = ack.ok;
          if (played) {
            await sleep(120);
            let leak = false;
            clients.forEach((c, i) => {
              if (c === turn) return;
              for (const raw of c.rawMessages.slice(rawBefore[i])) {
                if (raw.includes(`"id":"${card.id}"`)) leak = true;
              }
            });
            check('mentira: la carta real no se filtra antes del reto', !leak);
            console.log(`ℹ️ ${turn.name} baja boca abajo mintiendo (anuncia comodín)`);
          }
        }
      }
    }
    if (!played) {
      await genericMove(clients);
      continue;
    }
    // Alguien distinto reta de inmediato.
    await sleep(100);
    const challenger = clients.find(
      (c) => c.view?.game?.liarPending && c.view.game.liarPending.playerId !== c.playerId,
    );
    if (!challenger) { check('ventana de reto visible para otros', false); break; }
    check(
      `ventana de reto visible (${wantTruth ? 'verdad' : 'mentira'})`,
      challenger.view.game.topCard.id === 'face-down' &&
        typeof challenger.view.game.liarPending.isLastCard === 'boolean',
    );
    const before = challenger.events.length;
    const ack = await challenger.emitAck('game:action', { type: 'challengeLiar' });
    check('reto aceptado', ack.ok === true, ack.error ?? '');
    await challenger.waitFor(
      (c) => c.events.slice(before).some((e) => e.type === 'liarRevealed'),
      'revelación',
    );
    const revealed = challenger.events.slice(before).find((e) => e.type === 'liarRevealed');
    if (wantTruth) {
      check('verdad revelada: lied=false', revealed.lied === false);
      truthDone = revealed.lied === false;
    } else {
      check('mentira revelada: lied=true', revealed.lied === true);
      lieDone = revealed.lied === true;
    }
    await sleep(80);
    check(
      'historial lastLiar en la vista',
      challenger.view.game.lastLiar?.outcome === (wantTruth ? 'truth' : 'lie'),
    );
  }
  check('mentiroso: verdad y mentira retadas', truthDone && lieDone);
  for (const c of clients) c.close();
}

// ================= Sin piedad: 7 y 0 =================
{
  let sevenDone = false;
  let zeroDone = false;
  for (let roomTry = 0; roomTry < 40 && !(sevenDone && zeroDone); roomTry++) {
    const { clients } = await makeRoom(
      ['Char', 'Ana', 'Beto', 'Cora', 'Dora', 'Elena'],
      { noMercy: true },
    );
    for (let step = 0; step < 90 && !(sevenDone && zeroDone); step++) {
      const turn = turnClient(clients);
      if (!turn) { await sleep(60); continue; }
      const g = turn.view.game;
      const legal = g.yourHand.filter((x) => g.legalCardIds.includes(x.id));
      const seven = !sevenDone && legal.find((x) => x.kind === 'number' && x.value === 7);
      const zero = !zeroDone && legal.find((x) => x.kind === 'number' && x.value === 0);
      if (seven && g.pendingDraw === 0 && g.yourHand.length > 1) {
        const target = clients.find((c) => c.playerId !== turn.playerId);
        const before = turn.events.length;
        const ack = await turn.emitAck('game:action', {
          type: 'playCard', cardId: seven.id, targetId: target.playerId,
        });
        if (ack.ok) {
          await turn.waitFor(
            (c) => c.events.slice(before).some((e) => e.type === 'handsSwapped'),
            'intercambio del 7',
          );
          sevenDone = true;
          check('sin piedad: el 7 intercambia manos', true, `${turn.name} ↔ ${target.name}`);
        }
        await sleep(60);
        continue;
      }
      if (zero && g.pendingDraw === 0 && g.yourHand.length > 1) {
        const before = turn.events.length;
        const ack = await turn.emitAck('game:action', { type: 'playCard', cardId: zero.id });
        if (ack.ok) {
          await turn.waitFor(
            (c) => c.events.slice(before).some((e) => e.type === 'handsPassed'),
            'paso de manos del 0',
          );
          zeroDone = true;
          check('sin piedad: el 0 pasa todas las manos', true, turn.name);
        }
        await sleep(60);
        continue;
      }
      // Avanzar sin gastar 7/0 de otros colores si se puede: robar/pasar
      // o bajar número sencillo distinto de 7 y 0.
      const simple = legal.find(
        (x) => x.color && x.kind === 'number' && x.value !== 7 && x.value !== 0,
      );
      if (simple && g.pendingDraw === 0) {
        await turn.emitAck('game:action', { type: 'playCard', cardId: simple.id });
      } else if (g.canDraw) {
        await turn.emitAck('game:action', { type: 'drawCard' });
      } else if (g.canPass) {
        await turn.emitAck('game:action', { type: 'passAfterDraw' });
      } else {
        await genericMove(clients);
      }
      await sleep(45);
      if (turn.view.status !== 'playing') break;
    }
    for (const c of clients) c.close();
    await sleep(60);
  }
  check('sin piedad: 7 y 0 jugados en vivo', sevenDone && zeroDone);
}

// ================= Sin piedad: +10 apilado y eliminación =================
{
  let stacked = false;
  let eliminated = false;
  let roomsTried = 0;
  for (; roomsTried < 400 && !eliminated; roomsTried++) {
    const { clients } = await makeRoom(
      ['Char', 'Ana', 'Beto', 'Cora', 'Dora', 'Elena'],
      { noMercy: true },
    );
    const turn = turnClient(clients);
    const g = turn.view.game;
    const order = turn.view.players.map((p) => p.id);
    const turnIdx = order.indexOf(turn.playerId);
    const nextId = order[(turnIdx + g.direction + order.length) % order.length];
    const next = clients.find((c) => c.playerId === nextId);
    const my10 = g.yourHand.find((x) => x.kind === 'draw10');
    const next10 = next.view.game.yourHand.find((x) => x.kind === 'draw10');
    if (!my10 || !next10) {
      for (const c of clients) c.close();
      continue;
    }
    console.log(`ℹ️ sala ${roomsTried + 1}: ${turn.name} y ${next.name} traen +10 seguidos`);
    const ack1 = await turn.emitAck('game:action', {
      type: 'playCard', cardId: my10.id, chosenColor: 'red',
    });
    check('+10 bajado', ack1.ok === true, ack1.error ?? '');
    await sleep(100);
    check('castigo +10 pendiente', next.view.game.pendingDraw === 10,
      `pendingDraw=${next.view.game.pendingDraw}`);
    const ack2 = await next.emitAck('game:action', {
      type: 'playCard', cardId: next10.id, chosenColor: 'blue',
    });
    check('+10 apilado sobre +10', ack2.ok === true, ack2.error ?? '');
    await sleep(100);
    const victim = turnClient(clients);
    stacked = victim.view.game.pendingDraw === 20;
    check('castigo acumulado +20', stacked, `pendingDraw=${victim.view.game.pendingDraw}`);
    const before = victim.events.length;
    const ack3 = await victim.emitAck('game:action', { type: 'drawCard' });
    check('la víctima roba el castigo', ack3.ok === true, ack3.error ?? '');
    await victim.waitFor(
      (c) => c.events.slice(before).some((e) => e.type === 'playerEliminated'),
      'eliminación',
    ).catch(() => {});
    await sleep(100);
    const victimView = victim.view.players.find((p) => p.id === victim.playerId);
    eliminated = victimView.eliminated === true;
    check('eliminación a 25 cartas', eliminated,
      `${victim.name} eliminado=${victimView.eliminated}`);
    for (const c of clients) c.close();
  }
  check('sin piedad: +10 apilado y eliminación en vivo', stacked && eliminated,
    `salas probadas: ${roomsTried}`);
}

console.log(failures === 0 ? '\n🎉 PRUEBA MODOS CLOUDFLARE: TODO OK' : `\n💥 ${failures} fallos`);
process.exit(failures === 0 ? 0 : 1);
