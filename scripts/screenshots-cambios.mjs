// Capturas de los cambios pedidos por Char: interruptor de la regla de
// casa en el lobby, botón 🏠 Menú en la mesa, menú inicial con «Volver
// a tu sala» y el regreso del host a su asiento.
// Uso: node scripts/screenshots-cambios.mjs [url]  (wrangler dev en :8787)
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://127.0.0.1:8787';
const out = new URL('../screenshots/', import.meta.url).pathname;
const browser = await chromium.launch();

async function newPlayer() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  return ctx.newPage();
}

const host = await newPlayer();
host.on('dialog', (dialog) => dialog.accept());
await host.goto(base);
await host.waitForTimeout(700);
await host.getByPlaceholder('Ej. Char').fill('Char');
await host.getByRole('button', { name: /Crear sala/ }).click();
await host.waitForURL(/\/sala\//);
const roomUrl = host.url();
console.log('Sala:', roomUrl);

const guest = await newPlayer();
await guest.goto(roomUrl);
await guest.getByPlaceholder('Ej. Char').fill('Ana');
await guest.getByRole('button', { name: /Avatar 🐼/ }).click();
await guest.getByRole('button', { name: /Entrar/ }).click();
await host.waitForTimeout(900);

// Lobby: interruptor de la regla de casa (activado por defecto)
const drawSwitch = host.getByRole('switch', { name: /Comer hasta que salga jugable/ });
await drawSwitch.scrollIntoViewIfNeeded();
await host.waitForTimeout(500);
console.log('Regla de casa aria-checked:', await drawSwitch.getAttribute('aria-checked'));
await host.screenshot({ path: `${out}18-lobby-regla-casa-celular.png` });
console.log('Lobby con regla de casa capturado');

// Mesa con botón de menú
await host.evaluate(() => window.scrollTo(0, 0));
await host.getByRole('button', { name: /A jugar/ }).click();
await host.waitForTimeout(1600);
await host.screenshot({ path: `${out}19-mesa-boton-menu-celular.png` });
console.log('Mesa con botón de menú capturada');

// El host se sale al menú (con confirmación) y la invitada queda interina
await host.getByRole('button', { name: /Volver al menú inicial/ }).click();
await host.waitForTimeout(900);
await host.screenshot({ path: `${out}20-menu-volver-sala-celular.png` });
console.log('Menú con volver a tu sala capturado');
await guest.waitForTimeout(600);
const guestText = await guest.locator('body').innerText();
console.log('Invitada ve anfitrión interino o desconectado:',
  /interino|desconectado/i.test(guestText));

// El host regresa a su sala desde el menú: mismo asiento y rol
await host.getByRole('button', { name: /Volver a tu sala/ }).click();
await host.waitForTimeout(1400);
await host.screenshot({ path: `${out}21-regreso-host-celular.png` });
const hostText = await host.locator('body').innerText();
console.log('Host de vuelta en la mesa:', /Char \(tú\)/.test(hostText), '| URL:', host.url());

await browser.close();
console.log('Capturas de cambios listas');
