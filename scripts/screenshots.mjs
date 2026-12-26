// Capturas reales con Chromium headless: 4 jugadores entran por la UI,
// lobby y mesa en celular y escritorio. Uso: node scripts/screenshots.mjs [url]
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://127.0.0.1:3210';
const out = new URL('../screenshots/', import.meta.url).pathname;

const browser = await chromium.launch();
const names = [
  { name: 'Char', avatar: '🦊' },
  { name: 'Ana', avatar: '🐼' },
  { name: 'Beto', avatar: '🦁' },
  { name: 'Cora', avatar: '🦄' },
];

async function newPlayer(viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  return ctx.newPage();
}

const host = await newPlayer({ width: 390, height: 844 });
await host.goto(base);
await host.waitForTimeout(900);
await host.screenshot({ path: `${out}01-inicio-celular.png` });
await host.getByPlaceholder('Ej. Char').fill('Char');
await host.getByRole('button', { name: /Crear sala/ }).click();
await host.waitForURL(/\/sala\//);
const roomUrl = host.url();
console.log('Sala:', roomUrl);

const pages = [host];
for (const p of names.slice(1)) {
  const page = await newPlayer({ width: 390, height: 844 });
  await page.goto(roomUrl);
  await page.getByPlaceholder('Ej. Char').fill(p.name);
  await page.getByRole('button', { name: new RegExp(`Avatar ${p.avatar}`) }).click();
  await page.getByRole('button', { name: /Entrar/ }).click();
  await page.waitForTimeout(500);
  pages.push(page);
}
await host.waitForTimeout(900);
await host.screenshot({ path: `${out}02-lobby-celular.png` });

await host.getByRole('button', { name: /A jugar/ }).click();
await host.waitForTimeout(1400);
await host.screenshot({ path: `${out}03-mesa-celular.png` });

// Jugar algunos turnos tocando cartas brillantes en la UI
let moves = 0;
for (let round = 0; round < 16 && moves < 8; round++) {
  for (const page of pages) {
    const myTurn = await page.getByText('¡Es tu turno!').isVisible().catch(() => false);
    const stackTurn = await page.getByText(/Apila un|roba \d/).isVisible().catch(() => false);
    if (!myTurn && !stackTurn) continue;
    const playable = page.locator('.hand-card.playable').first();
    if (await playable.isVisible().catch(() => false)) {
      await playable.click();
      await page.waitForTimeout(450);
      const swapTarget = page.getByText('¿Con quién intercambias');
      if (await swapTarget.isVisible().catch(() => false)) {
        await page.locator('button:has(.card-count)').first().click();
        await page.waitForTimeout(350);
      }
      const colorBtn = page.getByRole('button', { name: 'ROJO', exact: true });
      if (await colorBtn.isVisible().catch(() => false)) {
        await colorBtn.click();
        await page.waitForTimeout(350);
      }
      moves++;
    } else {
      const draw = page.getByRole('button', { name: /Robar/ });
      if (await draw.isEnabled().catch(() => false)) {
        await draw.click();
        moves++;
        await page.waitForTimeout(450);
        const pass = page.getByRole('button', { name: /Pasar/ });
        if (await pass.isVisible().catch(() => false)) await pass.click();
      }
    }
    await page.waitForTimeout(500);
    if (moves >= 8) break;
  }
}
console.log('Movimientos jugados por UI:', moves);
await host.waitForTimeout(700);
await host.screenshot({ path: `${out}04-mesa-jugando-celular.png` });

// Chat abierto
await host.getByRole('button', { name: 'Chat' }).click();
await host.waitForTimeout(500);
await host.getByPlaceholder('Escribe algo…').fill('¡Ese +4 dolió! 😱');
await host.keyboard.press('Enter');
await host.waitForTimeout(600);
await host.screenshot({ path: `${out}05-chat-celular.png` });
await host.keyboard.press('Escape').catch(() => {});

// Escritorio: misma sala, vista del anfitrión en grande
await host.getByRole('button', { name: '✕' }).click().catch(() => {});
await host.waitForTimeout(500);
await host.setViewportSize({ width: 1440, height: 900 });
await host.waitForTimeout(900);
await host.screenshot({ path: `${out}06-mesa-escritorio.png` });

await browser.close();
console.log('Capturas guardadas en', out);
