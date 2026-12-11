// Headless end-to-end check of the single-player UI (registers a fresh account first).
// Usage: node scripts/e2e.mjs [url] [turns]   (use a test server: COMMANDER_DB=/tmp/x.db node server.mjs 8091 127.0.0.1)
import { chromium, devices } from 'playwright';

const url = process.argv[2] || 'http://127.0.0.1:8091/';
const turns = Number(process.argv[3] || 6);
const browser = await chromium.launch();
let failures = 0;

async function run(label, ctxOpts) {
  const ctx = await browser.newContext({ ...ctxOpts, serviceWorkers: 'block', locale: 'pl-PL' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/Service Worker registration blocked|status of 401/.test(m.text())) errors.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('dialog', (d) => d.accept());
  await page.goto(url, { waitUntil: 'load' });
  await page.getByRole('heading', { name: 'Logowanie' }).waitFor();
  await page.getByRole('button', { name: /Nie masz konta/ }).click();
  await page.getByLabel('Nick').fill(`e2e_${label}_${Date.now() % 1e6}`);
  await page.getByLabel('Hasło', { exact: true }).fill('haslo123');
  await page.getByLabel('Powtórz hasło').fill('haslo123');
  await page.getByRole('button', { name: 'Załóż konto' }).click();
  await page.getByRole('heading', { name: /Trwające partie/ }).waitFor();
  await page.getByRole('button', { name: 'Nowa partia' }).first().click();
  await page.getByRole('button', { name: /Mała \(5 państw\)/ }).click();
  await page.getByRole('button', { name: /Generuj mapę/ }).click();
  const canvas = page.locator('canvas');
  await canvas.waitFor();
  const preset = await page.getByRole('button', { name: /Gram jako/ }).textContent();
  if (!/Polska/.test(preset || '')) { console.log(label, 'default country not Polska:', preset); failures++; }
  const box = await canvas.boundingBox();
  await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
  await page.getByRole('button', { name: /Gram jako/ }).click();
  await page.locator('section#report').waitFor();
  const click = async (loc) => { await loc.evaluate((el) => el.scrollIntoView({ block: 'center' })); await loc.click(); };
  const endTurn = async () => {
    await page.getByRole('button', { name: /Koniec tury/ }).click();
    await page.waitForFunction(() => { const b = document.querySelector('nav .go'); return b && !b.hasAttribute('disabled'); });
    // the yearly report is a section of the World tab (no popup)
    await page.locator('section#report').waitFor();
    if (await page.locator('.overlay').count()) { console.log(label, 'unexpected overlay after turn'); failures++; }
  };
  // economy: sow max, sell surplus, hire scientists, assign science
  await page.getByRole('button', { name: 'Gospodarka' }).click();
  await page.locator('.action', { hasText: 'Siej zboże' }).getByRole('button', { name: 'Siej' }).click();
  await click(page.locator('.action', { hasText: 'Sprzedaj zboże' }).getByRole('button', { name: 'Sprzedaj' }));
  await click(page.locator('.action', { hasText: 'Zatrudnij naukowców' }).getByRole('button', { name: 'Zatrudnij' }));
  await page.getByRole('button', { name: 'Nauka', exact: true }).click();
  const pt = page.locator('.tile.sci', { hasText: 'Potencjał naukowy' });
  for (const nm of [/^1 rok$/, /^2 lata$/, /^Wszyscy:/, /^Więcej/, /^Mniej/, /^Zero/]) if ((await pt.getByRole('button', { name: nm }).count()) !== 1) { console.log(label, 'missing tile button', String(nm)); failures++; }
  if ((await page.locator('.tile.sci .ctl button').count()) !== 36) { console.log(label, 'expected 36 tile buttons'); failures++; }
  const clipped = await page.evaluate(() => [...document.querySelectorAll('.tile.sci .ctl button')].filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.getAttribute('aria-label') || b.textContent));
  if (clipped.length) { console.log(label, 'clipped tile buttons', clipped.slice(0, 6)); failures++; }
  const g0 = await page.evaluate(() => (() => { const b = document.querySelectorAll('.tile.sci')[5].querySelector('.bar-gain'); return parseFloat(b.style.width) || 0; })());
  await click(pt.getByRole('button', { name: /^Więcej/ }));
  const w1 = await page.evaluate(() => window.__commander.game.me.sciences[5].workers);
  const g1 = await page.evaluate(() => (() => { const b = document.querySelectorAll('.tile.sci')[5].querySelector('.bar-gain'); return parseFloat(b.style.width) || 0; })());
  await click(page.locator('.tile.sci', { hasText: 'Potencjał naukowy' }).getByRole('button', { name: /^Mniej/ }));
  const w0 = await page.evaluate(() => window.__commander.game.me.sciences[5].workers);
  if (w1 !== 1 || w0 !== 0) { console.log(label, 'plus/minus bad', w1, w0); failures++; }
  const g2 = await page.evaluate(() => (() => { const b = document.querySelectorAll('.tile.sci')[5].querySelector('.bar-gain'); return parseFloat(b.style.width) || 0; })());
  if (!(g1 > g0) || g2 !== 0) { console.log(label, 'projected progress bar bad', g0, g1, g2); failures++; }
  const freeBefore = await page.evaluate(() => window.__commander.game.me.freeSci);
  await click(page.locator('.tile.sci', { hasText: 'Potencjał naukowy' }).getByRole('button', { name: /^Wszyscy:/ }));
  const all = await page.evaluate(() => { const m = window.__commander.game.me; return { w: m.sciences[5].workers, free: m.freeSci }; });
  if (freeBefore <= 0 || all.w !== freeBefore || all.free !== 0) { console.log(label, 'Wszyscy bad', freeBefore, all); failures++; }
  await click(page.locator('.tile.sci', { hasText: 'Potencjał naukowy' }).getByRole('button', { name: /szczegóły/ }));
  await click(page.locator('.overlay .sheet').getByRole('button', { name: /Wszyscy/ }));
  // 3x3 board: 9 tiles in 3 columns, no overlap
  const grid = await page.evaluate(() => { const t = [...document.querySelectorAll('.scigrid.g3 > .tile')].map((e) => e.getBoundingClientRect()); const cols = new Set(t.map((r) => Math.round(r.left))).size; let ov = false; for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) { const a = t[i], b = t[j]; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) ov = true; } return { n: t.length, cols, ov }; });
  if (grid.n !== 9 || grid.cols !== 3 || grid.ov) { console.log(label, 'sci grid bad', grid); failures++; }
  await page.getByRole('button', { name: 'Gospodarka' }).click();
  const auto = page.getByLabel(/Autosiew/); await auto.evaluate((el) => el.scrollIntoView({ block: 'center' })); await auto.check();
  for (let t = 0; t < turns; t++) await endTurn();
  // buy a general and set defence order
  await page.getByRole('button', { name: 'Armia' }).click();
  const det = page.locator('details', { hasText: 'Zatrudnij dowódcę' });
  if (!(await det.evaluate((d) => d.open))) await det.locator('summary').click();
  const hireBtn = det.getByRole('button', { name: 'Zatrudnij' });
  if (await hireBtn.isEnabled()) await click(hireBtn);
  const defBtn = page.locator('.gen').first().getByRole('button', { name: /Obrona/ });
  if (await defBtn.count()) await click(defBtn);
  // battle forecast: give a second general (or the same) an attack order via the facade, then read the widget
  // (through the command queue, so the server knows the order: the forecast is computed there)
  const fcOk = await page.evaluate(() => { const c = window.__commander, g = c.game; const gen = g.state.generals.find((x) => x.owner === g.me.id); const nb = g.neighbours(g.me.id)[0];
    if (!gen || !nb || g.barracks() < 50) return 'skip'; return c.cmd({ t: 'order', gid: gen.id, order: 'attack', target: nb, army: Math.min(200, g.barracks()) }).ok ? 'ok' : 'skip'; });
  if (fcOk === 'ok') {
    await page.getByRole('button', { name: 'Świat', exact: true }).click();
    await page.getByRole('button', { name: 'Armia', exact: true }).click();
    await page.locator('.forecast .fc-note', { hasText: 'symulacji tury' }).first().waitFor({ timeout: 20000 });
    const pct = await page.locator('.forecast .fc-pct').textContent();
    if (!/^\d+%$/.test(pct || '')) { console.log(label, 'forecast pct bad', pct); failures++; }
    const gen = await page.evaluate(() => { const g = window.__commander.game; const x = g.state.generals.find((y) => y.owner === g.me.id); return x.order; });
    if (gen !== 'attack') { console.log(label, 'forecast changed state'); failures++; }
    await page.evaluate(() => { const c = window.__commander, g = c.game; const x = g.state.generals.find((y) => y.owner === g.me.id); c.cmd({ t: 'order', gid: x.id, order: 'defence' }); });
  } else console.log(label, 'forecast check skipped (no general/neighbour)');
  await endTurn();
  const st = await page.evaluate(() => { const g = window.__commander.game; return { year: g.state.year, me: g.me.name, money: g.me.money, sci: g.me.scientists, gens: g.state.generals.filter((x) => x.owner === g.me.id).length, levels: g.me.sciences.map((s) => s.level) }; });
  // tabs render without errors
  for (const t of ['Nauka', 'Armia', 'Świat']) await page.getByRole('button', { name: t, exact: true }).click();
  if ((await page.getByRole('button', { name: 'Rok', exact: true }).count()) !== 0) { console.log(label, 'tab Rok still present'); failures++; }
  // army module on the World tab
  const am = await page.evaluate(() => { const m = document.querySelector('.army-mod'); return m ? { c: m.querySelectorAll('.am-c').length, clip: [...m.querySelectorAll('.am-c .lbl, .am-gen .nm, .am-gen .ord')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent) } : null; });
  if (!am || am.c !== 4 || am.clip.length) { console.log(label, 'army module bad', am); failures++; }
  const rsRows = await page.locator('.research-mod .rs-row').count();
  const rsClip = await page.evaluate(() => [...document.querySelectorAll('.research-mod .rs-row .nm, .research-mod .rs-row .eta')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  if (rsRows !== 6 || rsClip.length) { console.log(label, 'research module bad', rsRows, rsClip); failures++; }
  await click(page.locator('.research-mod .rs-row').nth(2));
  if ((await page.getByRole('button', { name: 'Nauka', exact: true }).getAttribute('aria-current')) !== 'page') { console.log(label, 'research module click did not open Nauka'); failures++; }
  await page.getByRole('button', { name: 'Świat', exact: true }).click();
  const rep = await page.locator('section#report h2').textContent();
  if (!/Raport roczny/.test(rep || '')) { console.log(label, 'report section missing', rep); failures++; }
  // hamburger menu in the header: Save / Rules / Main menu
  await page.locator('header.top').getByRole('button', { name: 'Menu', exact: true }).click();
  for (const nm of ['Zapisz', 'Zasady', 'Zaproś', 'Moje partie', 'Profil i statystyki', 'Opuść partię']) if (!(await page.locator('.menu-panel').getByRole('menuitem', { name: nm }).isVisible())) { console.log(label, 'menu item missing', nm); failures++; }
  await page.locator('.menu-panel').getByRole('menuitem', { name: 'Zapisz' }).click();
  if (await page.locator('.menu-panel').isVisible()) { console.log(label, 'menu did not close'); failures++; }
  if (await page.getByRole('heading', { name: 'Kancelaria' }).count()) { console.log(label, 'Kancelaria card still on page'); failures++; }
  await page.screenshot({ path: `./e2e-${label}-world.png`, fullPage: false });
  await page.getByRole('button', { name: 'Armia' }).click();
  await page.screenshot({ path: `./e2e-${label}-army.png`, fullPage: false });
  await page.getByRole('button', { name: 'Gospodarka' }).click();
  await page.screenshot({ path: `./e2e-${label}-eco.png`, fullPage: false });
  // reload -> continue from save
  await page.evaluate(() => window.__commander.flush());
  const lsKeys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('commander') && k !== 'commander.lang'));
  if (lsKeys.length) { console.log(label, 'game data in localStorage', lsKeys); failures++; }
  await page.reload();
  await page.locator('section#report').waitFor();
  const year2 = await page.evaluate(() => window.__commander.game.state.year);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  const manifest = await page.evaluate(async () => { const r = await fetch('./manifest.webmanifest'); return r.ok && (await r.json()).short_name; });
  const sw = await page.evaluate(async () => (await fetch('./sw.js')).ok);
  console.log(label, JSON.stringify(st), 'afterReloadYear', year2, 'horizontalOverflow', overflow, 'manifest', manifest, 'sw', sw, 'errors', errors.length);
  for (const e of errors) console.log('  ', e);
  if (errors.length || year2 !== st.year || st.year < turns + 2 || overflow || manifest !== 'Commander' || !sw) failures++;
  await ctx.close();
}

await run('desktop', { viewport: { width: 1280, height: 900 } });
await run('phone', { ...devices['Pixel 7'] });
await browser.close();
console.log(failures ? `E2E FAILED (${failures})` : 'E2E OK');
process.exit(failures ? 1 : 0);
