// Capturas de los dos detalles de Char: desconectado en gris con botón
// 🚪 Sacar y aviso de espera, botón flotante 😀 cerrado/desplegado y
// reacción volando sobre el avatar. Anfitrión en navegador real
// (celular 390×844), invitados por WebSocket.
// Uso: node scripts/screenshots-expulsiones.mjs [url]  (wrangler dev :8787)
import { chromium } from 'playwright-core';

const base = (process.argv[2] ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const wsBase = base.replace(/^http/, 'ws');
const out = new URL('../screenshots/', import.meta.url).pathname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor(name) {
    this.name = name; this.seq = 0; this.pending = new Map();
    this.view = null; this.waiters = [];
  }
  connect(code) {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`${wsBase}/ws/${code}`);
      this.ws.onopen = () => resolve();
      this.ws.onerror = (e) => reject(new Error(e.message ?? 'ws'));
      this.ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.event === 'ack' && this.pending.has(msg.id)) {
          this.pending.get(msg.id)(msg.payload); this.pending.delete(msg.id);
        } else if (msg.event === 'room:view') this.view = msg.payload;
        this.waiters = this.waiters.filter((w) => !w());
      };
    });
  }
  emitAck(event, payload = {}) {
    const id = ++this.seq;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.ws.send(JSON.stringify({ id, event, payload }));
    });
  }
  waitFor(pred) {
    return new Promise((resolve) => {
      const check = () => (pred(this) ? (resolve(), true) : false);
      if (!check()) this.waiters.push(check);
    });
  }
  close() { try { this.ws.close(); } catch { /* ok */ } }
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const host = await ctx.newPage();
host.on('dialog', (d) => d.accept());
await host.goto(base);
await host.waitForTimeout(700);
await host.getByPlaceholder('Ej. Char').fill('Char');
await host.getByRole('button', { name: /Crear sala/ }).click();
await host.waitForURL(/\/sala\//);
const code = host.url().split('/sala/')[1];
console.log('Sala:', code);

const guests = [];
for (const [name, avatar] of [['Ana', '🐼'], ['Luis', '🦁'], ['Marta', '🐸']]) {
  const c = new Client(name);
  await c.connect(code);
  const ack = await c.emitAck('room:join', { code, name, avatar });
  c.playerId = ack.playerId;
  guests.push(c);
}
await host.waitForTimeout(900);
await host.getByRole('button', { name: /A jugar/ }).click();
await host.waitForTimeout(1500);

// Avanzar hasta que el turno sea de un invitado (el anfitrión juega por UI).
const watcher = guests[0];
await watcher.waitFor((c) => c.view?.status === 'playing');
let guard = 0;
while (watcher.view.game.turnPlayerId === watcher.view.hostId && guard++ < 14) {
  const playable = host.locator('.hand-card.playable').first();
  if (await playable.count()) {
    await playable.click();
    await host.waitForTimeout(450);
    // Selector de color u objetivo si apareció.
    const color = host.locator('.color-choice').first();
    if (await color.count()) { await color.click(); await host.waitForTimeout(450); }
    const target = host.locator('button', { hasText: 'Ana' }).last();
    if (await host.locator('.panel button').count() && await target.count()) {
      // Solo si hay un modal de objetivo abierto.
      const modalText = await host.locator('body').innerText();
      if (/¿Con quién|Elige/.test(modalText)) { await target.click(); await host.waitForTimeout(450); }
    }
  } else {
    await host.getByRole('button', { name: /Comer hasta|Robar una/ }).click();
    await host.waitForTimeout(600);
    const pass = host.getByRole('button', { name: /Quedármela y pasar/ });
    if (await pass.count()) { await pass.click(); await host.waitForTimeout(450); }
  }
  const pass = host.getByRole('button', { name: /Quedármela y pasar/ });
  if (await pass.count()) { await pass.click(); await host.waitForTimeout(450); }
  await sleep(250);
}
const stuckId = watcher.view.game.turnPlayerId;
const stuck = guests.find((g) => g.playerId === stuckId);
console.log('Turno de:', stuck?.name);
if (!stuck) throw new Error('El turno no llegó a un invitado');

// Se desconecta en su turno: gris + botón Sacar + aviso de espera.
stuck.close();
await host.waitForTimeout(1200);
const bodyText = await host.locator('body').innerText();
console.log('Aviso de espera visible:', /Esperando a/.test(bodyText));
console.log('Botón Sacar visible:', await host.getByRole('button', { name: new RegExp(`Sacar a ${stuck.name}`) }).count());
await host.screenshot({ path: `${out}22-desconectado-sacar-celular.png` });
console.log('22 capturada');

// El anfitrión lo saca y la partida sigue.
await host.getByRole('button', { name: new RegExp(`Sacar a ${stuck.name}`) }).click();
await host.waitForTimeout(1300);
const afterText = await host.locator('body').innerText();
console.log('Ya no aparece el sacado:', !afterText.includes('desconectado'));
await host.screenshot({ path: `${out}23-mesa-reacciones-cerrado-celular.png` });
console.log('23 capturada (botón 😀 cerrado)');

// Desplegar reacciones.
await host.getByRole('button', { name: /Reaccionar con un emoji/ }).click();
await host.waitForTimeout(650);
await host.screenshot({ path: `${out}24-reacciones-desplegado-celular.png` });
console.log('24 capturada (arco desplegado)');

// Elegir una: vuela sobre mi avatar.
await host.getByRole('button', { name: /Reaccionar con 🔥/ }).click();
await host.waitForTimeout(420);
await host.screenshot({ path: `${out}25-reaccion-volando-celular.png` });
console.log('25 capturada (reacción volando)');

// Y una de un invitado sobre su avatar.
const other = guests.find((g) => g !== stuck);
await other.emitAck('reaction:send', { emoji: '😂' });
await host.waitForTimeout(420);
await host.screenshot({ path: `${out}26-reaccion-invitado-celular.png` });
console.log('26 capturada (reacción del invitado)');

for (const g of guests) g.close();
await browser.close();
console.log('Listo');
