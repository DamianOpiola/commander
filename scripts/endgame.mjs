// Plays a single-player game to the end on a test server (idle player: ends turns until the game is over)
// and checks + screenshots the end-of-game summary. Usage: node scripts/endgame.mjs [url]
import { chromium, devices } from 'playwright';

const url = process.argv[2] || 'http://127.0.0.1:8091/';
const browser = await chromium.launch();
let failures = 0;
const check = (c, m) => { if (!c) failures++; console.log(c ? 'ok  ' : 'FAIL', m); };

async function run(label, opts, mapBtn) {
  const ctx = await browser.newContext({ ...opts, serviceWorkers: 'block', locale: 'pl-PL' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/Service Worker registration blocked|status of 40[0-9]/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('dialog', (d) => d.accept());
  await page.goto(url);
  await page.getByRole('button', { name: /Nie masz konta/ }).click();
  await page.getByLabel('Nick').fill(`end_${label}_${Date.now() % 1e6}`);
  await page.getByLabel('Hasło', { exact: true }).fill('haslo123');
  await page.getByLabel('Powtórz hasło').fill('haslo123');
  await page.getByRole('button', { name: 'Załóż konto' }).click();
  await page.getByRole('button', { name: 'Nowa partia' }).first().click();
  await page.getByRole('button', { name: mapBtn }).click();
  await page.getByRole('button', { name: /Generuj mapę/ }).click();
  await page.getByRole('button', { name: /Gram jako/ }).click();
  await page.locator('section#report').waitFor();
  const t0 = Date.now();
  let turns = 0;
  while (!(await page.locator('main.summary').count()) && turns < 125) {
    await page.locator('nav .go').click();
    await page.waitForFunction(() => document.querySelector('main.summary') || (document.querySelector('nav .go') && !document.querySelector('nav .go').hasAttribute('disabled')), null, { timeout: 30000 });
    turns++;
  }
  console.log(label, `turns ${turns} in ${Math.round((Date.now() - t0) / 1000)} s`);
  check(await page.locator('main.summary').count() === 1, `${label}: end-of-game summary shown`);
  const info = await page.evaluate(() => ({
    title: document.querySelector('.end-head h1')?.textContent,
    tiles: document.querySelectorAll('main.summary .counter').length,
    rows: document.querySelectorAll('.endtab tbody tr').length,
    n: window.__commander.game.state.settings.nCountries,
    chron: document.querySelectorAll('.chron li').length,
    canvasH: document.querySelector('.chart canvas')?.getBoundingClientRect().height,
    legend: document.querySelectorAll('.chart-legend .lg').length,
    overflow: document.documentElement.scrollWidth > innerWidth + 1,
  }));
  console.log(label, JSON.stringify(info));
  check(info.tiles === 12, `${label}: 12 balance tiles`);
  check(info.rows === info.n, `${label}: final table has all ${info.n} countries`);
  check(info.canvasH > 150 && info.legend > 0, `${label}: chart drawn with legend`);
  check(!info.overflow, `${label}: no horizontal scroll`);
  // switch chart parameter and filter
  await page.getByLabel('Parametr wykresu').selectOption({ label: 'Żołnierze' });
  await page.locator('.chart-ctl .seg button', { hasText: 'Żywe' }).click();
  const leg2 = await page.locator('.chart-legend .lg').count();
  check(leg2 >= 1 && leg2 <= info.legend, `${label}: filter "Żywe" -> ${leg2} lines`);
  await page.locator('.chart-ctl .seg button', { hasText: 'Wszystkie' }).click();
  await page.getByLabel('Parametr wykresu').selectOption({ label: 'Terytorium' });
  const cb = await page.locator('.chart canvas').boundingBox();
  await page.mouse.move(cb.x + cb.width * 0.6, cb.y + cb.height * 0.5);
  check(await page.locator('.chart-tip').isVisible(), `${label}: hover shows values of a year`);
  await page.screenshot({ path: `shots/endgame-${label}.png`, fullPage: true });
  await page.locator('.chart').screenshot({ path: `shots/endgame-${label}-chart.png` });
  // reload: the summary comes back from the server
  await page.reload();
  await page.locator('main.summary').waitFor();
  check(true, `${label}: summary after reload`);
  check(errors.length === 0, `${label}: no console errors ${errors.slice(0, 3).join(' | ')}`);
  await ctx.close();
}
await run('desktop', { viewport: { width: 1280, height: 900 } }, /Mała \(5 państw\)/);
await run('phone', { ...devices['Pixel 7'] }, /Mała \(5 państw\)/);
await browser.close();
console.log(failures ? `ENDGAME FAILED (${failures})` : 'ENDGAME OK');
process.exit(failures ? 1 : 0);
