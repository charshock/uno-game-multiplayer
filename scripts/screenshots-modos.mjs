// Capturas de Mentiroso y Sin piedad: ayuda de reglas, ventana de reto,
// revelación con volteo y mesa Sin piedad con medidor de peligro.
// Uso: node scripts/screenshots-modos.mjs [url]  (wrangler dev en :8787)
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://127.0.0.1:8787';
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
async function makeRoom(modeLabel) {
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
  await host.getByRole('switch', { name: new RegExp(modeLabel) }).click();
  await host.waitForTimeout(500);
  const checked = await host
    .getByRole('switch', { name: new RegExp(modeLabel) })
    .getAttribute('aria-checked');
  console.log(`Modo ${modeLabel} encendido:`, checked);
  return { host, pages };
}

// ---------- Mentiroso ----------
{
  const { host, pages } = await makeRoom('Modo mentiroso');
  await host.getByRole('button', { name: /Cómo se juega Mentiroso/ }).click();
  await host.waitForTimeout(600);
  await host.screenshot({ path: `${out}13-ayuda-mentiroso-celular.png` });
  console.log('Ayuda mentiroso capturada');
  await host.getByRole('button', { name: /Entendido/ }).click();
  await host.waitForTimeout(400);
  await host.getByRole('button', { name: /A jugar/ }).click();
  await host.waitForTimeout(1500);

  // El jugador en turno baja boca abajo; otro captura la ventana y reta.
  let liarPage = null;
  for (let attempt = 0; attempt < 30 && !liarPage; attempt++) {
    for (const page of pages) {
      const card = page.locator('.hand-card.playable').first();
      if (!(await card.isVisible().catch(() => false))) continue;
      await card.click();
      await page.waitForTimeout(500);
      const faceDown = page.getByRole('button', { name: /Boca abajo, anunciando/ });
      if (await faceDown.isVisible().catch(() => false)) {
        await faceDown.click({ force: true });
        await page.waitForTimeout(500);
        const confirm = page.getByRole('button', { name: /Bajar boca abajo/ });
        if ((await confirm.isVisible().catch(() => false)) && (await confirm.isEnabled())) {
          await confirm.click({ force: true });
          await page.waitForTimeout(900);
          liarPage = page;
          break;
        }
      }
      const cancel = page.getByRole('button', { name: /Cancelar/ });
      if (await cancel.isVisible().catch(() => false)) await cancel.click();
      await page.waitForTimeout(250);
    }
  }
  console.log('Carta boca abajo bajada:', Boolean(liarPage));
  if (liarPage) {
    const other = pages.find((p) => p !== liarPage);
    await other.waitForTimeout(700);
    await other.screenshot({ path: `${out}14-mentiroso-ventana-reto-celular.png` });
    const challenge = other.getByRole('button', { name: /MENTIRA/ });
    if (await challenge.isVisible().catch(() => false)) {
      await challenge.click({ force: true });
      await other.waitForTimeout(900);
      await other.screenshot({ path: `${out}15-revelacion-volteo-celular.png` });
      console.log('Revelación capturada');
    }
  }
  for (const p of pages) await p.close();
}

// ---------- Sin piedad ----------
{
  const { host, pages } = await makeRoom('Sin piedad');
  await host.getByRole('button', { name: /Cómo se juega Sin piedad/ }).click();
  await host.waitForTimeout(600);
  await host.screenshot({ path: `${out}16-ayuda-sin-piedad-celular.png` });
  console.log('Ayuda sin piedad capturada');
  await host.getByRole('button', { name: /Entendido/ }).click();
  await host.waitForTimeout(400);
  await host.getByRole('button', { name: /A jugar/ }).click();
  await host.waitForTimeout(1600);
  // Un par de robos para que el medidor se mueva un poco.
  for (const page of pages) {
    const draw = page.getByRole('button', { name: /Robar carta/ });
    if (await draw.isEnabled().catch(() => false)) {
      await draw.click();
      await page.waitForTimeout(700);
      const pass = page.getByRole('button', { name: /Pasar/ });
      if (await pass.isVisible().catch(() => false)) await pass.click();
      await page.waitForTimeout(500);
    }
  }
  await host.waitForTimeout(600);
  await host.screenshot({ path: `${out}17-sin-piedad-mesa-celular.png` });
  console.log('Mesa sin piedad capturada');
  for (const p of pages) await p.close();
}

await browser.close();
console.log('Capturas de modos guardadas en', out);
