// End-to-end test of the online flow in real browsers (Playwright), against a running test server.
// Two users: A (desktop) registers, plays single-player turns, starts a second game, invites B;
// B (phone) accepts and picks a free country; both end the turn (simultaneous); profile; logout/login.
// Usage: node scripts/e2e-online.mjs [url] [turns]   (COMMANDER_DB=/tmp/x.db node server.mjs 8091 127.0.0.1)
import { chromium, devices } from 'playwright';

const url = process.argv[2] || 'http://127.0.0.1:8091/';
const turns = Number(process.argv[3] || 2);
const browser = await chromium.launch();
let failures = 0;
const check = (cond, msg) => { if (!cond) { failures++; console.log('FAIL', msg); } else console.log('ok  ', msg); };
const tag = String(Date.now() % 1e6);
const NA = `ala_${tag}`, NB = `bob_${tag}`, PASS = 'haslo123';

async function newPage(opts) {
  const ctx = await browser.newContext({ ...opts, serviceWorkers: 'block', locale: 'pl-PL' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/Service Worker registration blocked|status of 40[0-9]/.test(m.text())) errors.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('dialog', (d) => d.accept());
  return { ctx, page, errors };
}
const click = async (loc) => { await loc.evaluate((el) => el.scrollIntoView({ block: 'center' })); await loc.click(); };
const openMenu = async (page, item) => {
  await page.locator('header.top').getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
};
async function register(page, nick) {
  await page.goto(url, { waitUntil: 'load' });
  await page.getByRole('heading', { name: 'Logowanie' }).waitFor();
  await page.getByRole('button', { name: /Nie masz konta/ }).click();
  await page.getByLabel('Nick').fill(nick);
  await page.getByLabel('Hasło', { exact: true }).fill(PASS);
  await page.getByLabel('Powtórz hasło').fill(PASS);
  await page.getByRole('button', { name: 'Załóż konto' }).click();
  await page.getByRole('heading', { name: /Trwające partie/ }).waitFor();
}
async function newGame(page) {
  await page.getByRole('button', { name: 'Nowa partia' }).first().click();
  await page.getByRole('button', { name: /Mała \(5 państw\)/ }).click();
  await page.getByRole('button', { name: /Generuj mapę/ }).click();
  await page.locator('canvas').waitFor();
  const preset = await page.getByRole('button', { name: /Gram jako/ }).textContent();
  await page.getByRole('button', { name: /Gram jako/ }).click();
  await page.locator('section#report').waitFor();
  return preset;
}
const endTurn = async (page) => {
  await page.locator('nav .go').click();
  await page.waitForFunction(() => { const b = document.querySelector('nav .go'); return b && !b.hasAttribute('disabled'); }, null, { timeout: 30000 });
};
const year = (page) => page.evaluate(() => window.__commander.game?.state.year);

// ---------------- A: register, single-player game, a few turns
const A = await newPage({ viewport: { width: 1280, height: 900 } });
await register(A.page, NA);
check(await A.page.getByText('Nie masz trwających partii.').isVisible(), 'A: empty lobby after registration');
await A.page.screenshot({ path: 'shots/online-lobby-empty.png' });
const preset = await newGame(A.page);
check(/Polska/.test(preset || ''), 'A: Polska pre-selected');
await A.page.getByRole('button', { name: 'Gospodarka' }).click();
await A.page.locator('.action', { hasText: 'Siej zboże' }).getByRole('button', { name: 'Siej' }).click();
await click(A.page.locator('.action', { hasText: 'Sprzedaj zboże' }).getByRole('button', { name: 'Sprzedaj' }));
await click(A.page.locator('.action', { hasText: 'Zatrudnij naukowców' }).getByRole('button', { name: 'Zatrudnij' }));
await A.page.getByRole('button', { name: 'Nauka', exact: true }).click();
await click(A.page.locator('.tile.sci', { hasText: 'Potencjał naukowy' }).getByRole('button', { name: /^Wszyscy:/ }));
const localSci = await A.page.evaluate(() => window.__commander.game.me.sciences[5].workers);
await A.page.evaluate(() => window.__commander.flush());
const srv = await A.page.evaluate(async () => (await (await fetch(`/api/games/${window.__commander.gameId}`)).json()).state.countries.find((c) => c && c.human));
check(localSci > 0 && srv.sciences[5].workers === localSci && srv.sown > 0, `A: orders stored on the server (sown ${srv.sown}, scientists ${srv.sciences[5].workers})`);
const y0 = await year(A.page);
for (let t = 0; t < turns; t++) await endTurn(A.page);
check((await year(A.page)) === y0 + turns, `A: ${turns} single-player turns processed by the server`);
check(await A.page.locator('section#report h2', { hasText: 'Raport roczny' }).isVisible(), 'A: yearly report shown');
const ls = await A.page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('commander') && k !== 'commander.lang'));
check(ls.length === 0, 'A: no game data in the browser storage');
await A.page.reload();
await A.page.locator('section#report').waitFor();
check((await year(A.page)) === y0 + turns, 'A: reload restores the game from the server (#g link)');
check(await A.page.locator('section#report h2', { hasText: 'Raport roczny' }).isVisible(), 'A: yearly report survives reload');

// ---------------- second game at the same time
await openMenu(A.page, 'Moje partie');
await A.page.getByRole('heading', { name: /Trwające partie/ }).waitFor();
await newGame(A.page);
const gid2 = await A.page.evaluate(() => window.__commander.gameId);
await openMenu(A.page, 'Moje partie');
await A.page.locator('.game-row').first().waitFor();
check((await A.page.locator('.game-row').count()) === 2, 'A: two games running at once');
await A.page.screenshot({ path: 'shots/online-lobby-2games.png' });
await A.page.locator('.game-row', { hasText: 'rok 1 ' }).first().click();
await A.page.locator('section#report').waitFor();
check((await A.page.evaluate(() => window.__commander.gameId)) === gid2, 'A: opened the second game from the lobby');

// ---------------- B registers on a phone
const B = await newPage({ ...devices['Pixel 7'] });
await register(B.page, NB);

await openMenu(A.page, 'Zaproś gracza');
await A.page.getByLabel('Nick').fill('nikt_taki_' + tag);
await A.page.getByRole('button', { name: 'Wyślij zaproszenie' }).click();
check(await A.page.locator('.overlay').getByText(/Nie ma gracza/).waitFor({ timeout: 5000 }).then(() => true, () => false), 'A: inviting an unknown nick shows an error');
await A.page.getByLabel('Nick').fill(NB);
await A.page.getByRole('button', { name: 'Wyślij zaproszenie' }).click();
await A.page.locator('.overlay').waitFor({ state: 'detached' });
check(true, 'A: invitation sent to B');

await B.page.reload();
await B.page.getByRole('heading', { name: /Zaproszenia/ }).waitFor();
check((await B.page.locator('.invites .gl-row').count()) === 1, 'B: sees the invitation');
await B.page.screenshot({ path: 'shots/online-invite-phone.png' });
await B.page.getByRole('button', { name: 'Wybierz państwo' }).click();
await B.page.locator('canvas').waitFor();
const box = await B.page.locator('canvas').boundingBox();
let joined = false;
for (const [fx, fy] of [[0.15, 0.15], [0.85, 0.15], [0.15, 0.85], [0.85, 0.85], [0.5, 0.5], [0.5, 0.15], [0.5, 0.85], [0.15, 0.5], [0.85, 0.5]]) {
  await B.page.locator('canvas').click({ position: { x: box.width * fx, y: box.height * fy } });
  if (await B.page.getByRole('button', { name: /Dołącz jako/ }).isEnabled().catch(() => false)) { joined = true; break; }
}
check(joined, 'B: picked a free country');
await B.page.getByRole('button', { name: /Dołącz jako/ }).click();
await B.page.locator('section#report').waitFor();
const bGame = await B.page.evaluate(() => ({ id: window.__commander.gameId, me: window.__commander.game.me.name }));
check(bGame.id === gid2, `B: joined A's game as ${bGame.me}`);
check(await B.page.locator('#pstrip').isVisible(), 'B: players card visible');

// ---------------- simultaneous turn
await A.page.reload();
await A.page.locator('#pstrip').waitFor();
check((await A.page.locator('#pstrip .pl-row').count()) === 2, 'A: sees 2 players');
const yA = await year(A.page);
await endTurn(A.page);
await A.page.getByRole('button', { name: /Czekam na:/ }).waitFor();
check((await A.page.getByRole('button', { name: /Czekam na:/ }).textContent()).includes(NB), 'A: waits for B after ending the turn');
check((await year(A.page)) === yA, 'A: year not processed yet');
await A.page.screenshot({ path: 'shots/online-waiting-desktop.png' });
await B.page.locator('#pstrip .pl-row', { hasText: NA }).getByText('gotowy').waitFor({ timeout: 10000 });
check(true, 'B: sees A as ready (polling)');
await B.page.screenshot({ path: 'shots/online-game-phone.png' });
await endTurn(B.page);
await B.page.waitForFunction((y) => window.__commander.game?.state.year === y + 1, yA, { timeout: 15000 });
check(true, 'B: turn processed after both were ready');
await A.page.waitForFunction((y) => window.__commander.game?.state.year === y + 1, yA, { timeout: 15000 });
check(true, 'A: picked up the new year by polling');
await A.page.waitForTimeout(300);
check(!(await A.page.getByRole('button', { name: /Czekam na:/ }).count()), 'A: can give orders again');

// ---------------- profile, logout / login
await openMenu(A.page, 'Profil i statystyki');
await A.page.getByRole('heading', { name: NA }).waitFor();
check(await A.page.getByText(/2 trwające partie/).isVisible(), 'A: profile shows 2 running games');
await A.page.screenshot({ path: 'shots/online-profile-desktop.png', fullPage: true });
await A.page.getByPlaceholder('nick innego gracza').fill(NB);
await A.page.getByRole('button', { name: 'Pokaż' }).click();
await A.page.getByRole('heading', { name: NB }).waitFor();
check(true, "A: can view B's profile");
await A.page.getByRole('button', { name: 'Wyloguj' }).click();
await A.page.getByRole('heading', { name: 'Logowanie' }).waitFor();
await A.page.screenshot({ path: 'shots/online-login-desktop.png' });
await A.page.getByLabel('Nick').fill(NA);
await A.page.getByLabel('Hasło', { exact: true }).fill('zle_haslo');
await A.page.getByRole('button', { name: 'Zaloguj' }).click();
await A.page.waitForFunction(() => (document.querySelector('[role=alert]')?.textContent || '').length > 0, null, { timeout: 5000 }).catch(() => {});
check(/hasło/i.test((await A.page.getByRole('alert').textContent()) || ''), `A: wrong password rejected ("${await A.page.getByRole('alert').textContent()}")`);
await A.page.getByLabel('Hasło', { exact: true }).fill(PASS);
await A.page.getByRole('button', { name: 'Zaloguj' }).click();
await A.page.locator('.game-row').first().waitFor();
check((await A.page.locator('.game-row').count()) === 2, 'A: games are there after logging in again');
// B: profile on the phone
await B.page.locator('header.top').getByRole('button', { name: 'Menu', exact: true }).click();
await B.page.getByRole('menuitem', { name: 'Profil i statystyki' }).click();
await B.page.getByRole('heading', { name: NB }).waitFor();
await B.page.screenshot({ path: 'shots/online-profile-phone.png', fullPage: true });
await B.page.getByRole('button', { name: 'Moje partie' }).click();
await B.page.locator('.game-row').first().waitFor();
await B.page.screenshot({ path: 'shots/online-lobby-phone.png' });

for (const [n, x] of [['A', A], ['B', B]]) {
  const overflow = await x.page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  check(!overflow, `${n}: no horizontal scroll`);
  check(x.errors.length === 0, `${n}: no console errors ${x.errors.slice(0, 3).join(' | ')}`);
}
await browser.close();
console.log(failures ? `E2E-ONLINE FAILED (${failures})` : 'E2E-ONLINE OK');
process.exit(failures ? 1 : 0);
