// Mid-game screenshots: drive the game via window.__commander for ~25 turns with a simple player policy,
// then screenshot home/army/world and the report on desktop + phone.
import { chromium, devices } from 'playwright';
const url = process.argv[2] || 'http://127.0.0.1:8090/';
const browser = await chromium.launch();
for (const [label, opts] of [['desktop', { viewport: { width: 1280, height: 900 } }], ['phone', devices['Pixel 7']]]) {
  const ctx = await browser.newContext({ ...opts, serviceWorkers: 'block', locale: 'pl-PL' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(url); await page.evaluate(() => localStorage.clear()); await page.reload();
  await page.getByRole('button', { name: /Mała/ }).click();
  await page.getByRole('button', { name: /Generuj mapę/ }).click();
  const canvas = page.locator('canvas'); await canvas.waitFor();
  const box = await canvas.boundingBox(); await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
  await page.getByRole('button', { name: /Gram jako/ }).click();
  await page.locator('header.top').waitFor();
  // player policy, 24 turns
  await page.evaluate(async () => {
    const g = window.__commander.game;
    const me = () => g.me;
    const eco = (await import('/src/engine/index.ts').catch(() => null));
    for (let t = 0; t < 24; t++) {
      const m = me();
      m.autoSow = true; m.autoSowPct = 100;
      // sow via facade-less path: use game methods exposed in bundle? use direct numbers
      const sow = Math.min(m.peasants, m.territory) - m.sown;
      if (sow > 0) { m.sown += sow; m.grain -= Math.trunc(sow * m.sciences[2].value); }
      const keep = Math.ceil(0);
      m.money += Math.round(Math.max(0, m.grain - keep) * m.sciences[3].value); m.grain = keep;
      const canHire = Math.floor(Math.min(m.peasants * 0.1, (m.money - (t >= 4 ? 20000 : 500)) / 100));
      if (t < 12 && canHire > 0) { const n = Math.min(canHire, 30); m.peasants -= n; m.scientists += n; m.freeSci += n; m.money -= n * 100; }
      else if (canHire > 0) { const n = Math.min(canHire, 40); m.peasants -= n; m.soldiers += n; m.money -= n * 100; }
      // distribute scientists: research first then density
      for (const s of m.sciences) { m.freeSci += s.workers; s.workers = 0; }
      const reserve = t === 23 ? Math.floor(m.freeSci * 0.3) : 0; m.freeSci -= reserve;
      const order = [5, 0, 2, 3, 4, 1];
      for (const s of order) { const n = Math.min(m.freeSci, Math.trunc((m.sciences[s].cost - m.sciences[s].acc) / m.sciences[5].value) + 1); m.sciences[s].workers += n; m.freeSci -= n; }
      m.sciences[5].workers += m.freeSci; m.freeSci = reserve;
      // generals
      const gens = g.state.generals.filter((x) => x.owner === m.id);
      if (gens.length < 2 && t >= 4) g.hireGeneral({ age: 20, skill: 1, wit: 5, speed: 2 });
      const gs = g.state.generals.filter((x) => x.owner === m.id);
      if (gs[0]) g.setOrder(gs[0].id, 'defence');
      if (gs[1] && t >= 16) { const nb = g.neighbours(m.id); if (nb.length) g.setOrder(gs[1].id, 'attack', nb[0], Math.floor(g.barracks() * 0.6)); }
      g.endTurn();
    }
    localStorage.setItem('commander.save.v1', g.serialize());
  });
  if (label === 'desktop') { const sv = await page.evaluate(() => localStorage.getItem('commander.save.v1')); (await import('node:fs')).writeFileSync('shots/save.json', sv); }
  await page.reload();
  await page.getByRole('button', { name: 'Kontynuuj' }).click();
  await page.locator('header.top').waitFor();
  await page.getByLabel('Koniec tury').click();
  await page.locator('section#report').waitFor(); await page.waitForTimeout(600);
  await page.screenshot({ path: `shots/${label}-mid-home.png` });
  await page.locator('section#report').screenshot({ path: `shots/${label}-mid-report.png` });
  await page.locator('.research-mod').screenshot({ path: `shots/${label}-mid-research.png` });
  await page.locator('header.top').getByRole('button', { name: 'Menu', exact: true }).click();
  await page.screenshot({ path: `shots/${label}-mid-menu.png` });
  await page.keyboard.press('Escape');
  // make sure one general has an attack order so the forecast is shown
  await page.evaluate(() => { const g = window.__commander.game; const gs = g.state.generals.filter((x) => x.owner === g.me.id); const nb = g.neighbours(g.me.id);
    const a = gs.find((x) => x.order === 'attack') ?? gs[1] ?? gs[0]; if (a && nb.length && a.order !== 'attack') g.setOrder(a.id, 'attack', nb[0], Math.floor(g.barracks() * 0.6)); });
  await page.getByLabel('Armia', { exact: true }).click();
  const fcState = await page.evaluate(() => { const g = window.__commander.game; return JSON.stringify(g.state); });
  const t0 = Date.now();
  if (await page.locator('.forecast').count()) {
    await page.locator('.forecast .fc-note', { hasText: /symulacji tury|Armia jest pusta/ }).first().waitFor({ timeout: 30000 });
    const fcMs = Date.now() - t0;
    const fcPct = await page.locator('.forecast .fc-pct').first().textContent();
    const same = await page.evaluate((s0) => JSON.stringify(window.__commander.game.state) === s0, fcState);
    console.log(label, 'forecast', fcPct, `${fcMs} ms`, same ? 'state unchanged' : 'STATE CHANGED');
    await page.locator('.forecast').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
  } else console.log(label, 'forecast: no attack order in this random run');
  await page.screenshot({ path: `shots/${label}-mid-army.png` });
  await page.getByLabel('Świat', { exact: true }).click();
  await page.screenshot({ path: `shots/${label}-mid-world.png` });
  await page.getByLabel('Nauka', { exact: true }).click();
  await page.screenshot({ path: `shots/${label}-mid-sci.png` });
  const st = await page.evaluate(() => { const g = window.__commander.game; return { year: g.state.year, terr: g.me.territory, gens: g.state.generals.filter((x) => x.owner === g.me.id).length, battles: g.state.battles.length }; });
  console.log(label, JSON.stringify(st), 'errors', errors);
  await ctx.close();
}
await browser.close();
