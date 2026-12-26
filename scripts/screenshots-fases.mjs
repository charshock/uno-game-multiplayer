// Capturas de fases 2-3: lobby con packs, mesa con cartas de pack,
// carta boca abajo y botón de reto. Uso: node scripts/screenshots-fases.mjs [url]
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://127.0.0.1:3211';
const out = new URL('../screenshots/', import.meta.url).pathname;
const browser = await chromium.launch();
const names = [
  { name: 'Char', avatar: '🦊' },
  { name: 'Ana', avatar: '🐼' },
  { name: 'Beto', avatar: '🦁' },
  { name: 'Cora', avatar: '🦄' },
];
async function newPlayer() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  return ctx.newPage();
}
const host = await newPlayer();
await host.goto(base);
await host.waitForTimeout(700);
await host.getByPlaceholder('Ej. Char').fill('Char');
await host.getByRole('button', { name: /Crear sala/ }).click();
await host.waitForURL(/\/sala\//);
const roomUrl = host.url();
const pages = [host];
for (const p of names.slice(1)) {
  const page = await newPlayer();
  await page.goto(roomUrl);
  await page.getByPlaceholder('Ej. Char').fill(p.name);
  await page.getByRole('button', { name: new RegExp(`Avatar ${p.avatar}`) }).click();
  await page.getByRole('button', { name: /Entrar/ }).click();
  await page.waitForTimeout(450);
  pages.push(page);
}
// Encender los 4 packs + modo mentiroso desde el lobby
for (const label of ['¡Apílalo!', '¡A intercambiar!', 'Reversa loca', '¡Velocidad!', 'Modo mentiroso']) {
  await host.getByText(label, { exact: false }).first().click();
  await host.waitForTimeout(350);
}
await host.waitForTimeout(600);
await host.screenshot({ path: `${out}07-lobby-packs-celular.png` });
console.log('Lobby con packs capturado');

await host.getByRole('button', { name: /A jugar/ }).click();
await host.waitForTimeout(1500);
await host.screenshot({ path: `${out}08-mesa-packs-celular.png` });

// El jugador en turno baja una carta boca abajo anunciando comodín
let liarPage = null;
for (let attempt = 0; attempt < 24 && !liarPage; attempt++) {
  for (const page of pages) {
    const card = page.locator('.hand-card').first();
    if (!(await card.isVisible().catch(() => false))) continue;
    await card.click();
    await page.waitForTimeout(500);
    const faceDown = page.getByRole('button', { name: /Boca abajo, anunciando/ });
    if (await faceDown.isVisible().catch(() => false)) {
      await faceDown.click({ force: true });
      await page.waitForTimeout(500);
      const confirm = page.getByRole('button', { name: /Bajar boca abajo/ });
      if (await confirm.isVisible().catch(() => false)) {
        await confirm.click({ force: true });
        await page.waitForTimeout(800);
        liarPage = page;
        break;
      }
    }
    await page.keyboard.press('Escape').catch(() => {});
    const cancel = page.getByRole('button', { name: /Cancelar/ });
    if (await cancel.isVisible().catch(() => false)) await cancel.click();
    // Si no se pudo, robar para avanzar el turno
    const draw = page.getByRole('button', { name: /Robar/ });
    if (await draw.isEnabled().catch(() => false)) { await draw.click(); await page.waitForTimeout(600); }
  }
}
console.log('Carta boca abajo bajada:', Boolean(liarPage));
if (liarPage) {
  const other = pages.find((p) => p !== liarPage);
  await other.waitForTimeout(600);
  await other.screenshot({ path: `${out}09-carta-boca-abajo-reto-celular.png` });
  // Retar y capturar la revelación
  const challenge = other.getByRole('button', { name: /MENTIRA/ });
  if (await challenge.isVisible().catch(() => false)) {
    await challenge.click({ force: true });
    await other.waitForTimeout(700);
    await other.screenshot({ path: `${out}10-revelacion-mentira-celular.png` });
    console.log('Reto hecho y revelación capturada');
  }
}
await browser.close();
console.log('Capturas de fases guardadas en', out);
