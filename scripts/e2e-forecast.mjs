// Battle forecast in the browser: the order goes through the command queue, the server simulates
// the turn and returns only percentages. Needs a test server with the test panel on:
//   COMMANDER_DB=/tmp/x.db COMMANDER_DEBUG=1 node server.mjs 8091 127.0.0.1
// Usage: node scripts/e2e-forecast.mjs [url]
import { chromium } from 'playwright';

const url = process.argv[2] || 'http://127.0.0.1:8091/';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', locale: 'pl-PL' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const nick = `fc_${Date.now() % 1e6}`;
const api = (method, path, body) => page.evaluate(async ([m, p, b]) => {
  const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { code: r.status, ...(await r.json()) };
}, [method, path, body]);

await page.goto(url);
await api('POST', '/api/register', { nick, password: 'haslo123' });
const { id } = await api('POST', '/api/games', { settings: { nCountries: 5, mapSize: 50 }, seed: 777, country: 1 });
await page.goto(`${url}#g${id}`); await page.reload();
await page.waitForFunction(() => window.__commander?.game, null, { timeout: 20000 });
const ok = await page.evaluate(async () => {
  const c = window.__commander, g = c.game;
  c.cmd({ t: 'debug', country: { ...g.me, money: 1e7, soldiers: 3000 }, generals: [] });
  c.cmd({ t: 'hireGen', p: { age: 30, skill: 25, wit: 4, speed: 3 } });
  const gen = g.state.generals.find((x) => x.owner === g.me.id);
  const r = c.cmd({ t: 'order', gid: gen.id, order: 'attack', target: g.neighbours(g.me.id)[0], army: 1500 });
  await c.flush();
  return r.ok;
});
await page.getByRole('button', { name: 'Armia', exact: true }).click();
await page.locator('.forecast .fc-note', { hasText: 'symulacji tury' }).first().waitFor({ timeout: 20000 });
const pct = await page.locator('.forecast .fc-pct').first().textContent();
const foreign = await page.evaluate(() => { const g = window.__commander.game; return g.state.countries.filter((c) => c && c.id !== g.me.id).every((c) => c.soldiers === 0); });
const fail = !ok || !/^\d+%$/.test(pct || '') || !foreign || errors.length;
console.log(`order ${ok ? 'ok' : 'FAILED'}, forecast ${pct}, foreign armies hidden ${foreign}, errors ${JSON.stringify(errors)}`);
await browser.close();
console.log(fail ? 'FORECAST E2E FAILED' : 'FORECAST E2E OK');
process.exit(fail ? 1 : 0);
