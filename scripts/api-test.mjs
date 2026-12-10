// API smoke test: two accounts, single-player game, invitation, simultaneous turns, profile.
// Usage: node scripts/api-test.mjs http://127.0.0.1:8091
const base = process.argv[2] || 'http://127.0.0.1:8091';
let fails = 0;
const ok = (cond, msg) => { if (!cond) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); };
function client() {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let j = null; try { j = await r.json(); } catch { /* */ }
    if (Array.isArray(j)) { j.code = r.status; return j; }
    return { code: r.status, ...j };
  };
}
const A = client(), B = client(), X = client();
const nA = 'ala' + Date.now() % 100000, nB = 'bob' + Date.now() % 100000;
ok((await A('GET', '/api/me')).code === 401, 'no session -> 401');
ok((await A('POST', '/api/register', { nick: 'x', password: 'abcdef' })).code === 400, 'bad nick rejected');
ok((await A('POST', '/api/register', { nick: nA, password: 'tajne123' })).code === 200, 'register A');
ok((await B('POST', '/api/register', { nick: nB, password: 'tajne456' })).code === 200, 'register B');
ok((await X('POST', '/api/register', { nick: nA.toUpperCase(), password: 'tajne123' })).code === 409, 'nick unique (case-insensitive)');
ok((await X('POST', '/api/login', { nick: nA, password: 'zle' })).code === 401, 'wrong password');
ok((await X('POST', '/api/login', { nick: nA, password: 'tajne123' })).code === 200, 'login A on second client');
ok((await A('GET', '/api/me')).nick === nA, 'me = A');
// form-style POST must be rejected (no JSON content type)
const raw = await fetch(base + '/api/games', { method: 'POST', body: 'x=1', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
ok(raw.status === 415, 'non-JSON POST rejected');

// two games for A at once
const g1 = await A('POST', '/api/games', { settings: { nCountries: 5, mapSize: 50 }, seed: 1234, country: 1 });
const g2 = await A('POST', '/api/games', { settings: { nCountries: 5, mapSize: 50 }, seed: 99, country: 2 });
ok(g1.id && g2.id && g1.id !== g2.id, 'A has two games');
const list = await A('GET', '/api/games');
ok(Array.isArray(list) && list.length === 2 && list.every((g) => g.status === 'running'), 'list games: 2 running');
let s = await A('GET', `/api/games/${g1.id}`);
ok(s.state && s.country === 1 && s.state.year === 1, 'load game 1');
// commands
const sowable = Math.min(s.state.countries[1].peasants, s.state.countries[1].territory);
let r = await A('POST', `/api/games/${g1.id}/cmd`, { cmds: [{ t: 'sow', n: sowable }, { t: 'sell', n: 100 }, { t: 'hire', who: 'sci', n: 5 }, { t: 'sci', s: 5, n: 5 }, { t: 'sow', n: 999999 }] });
ok(r.results?.length === 5 && r.results.slice(0, 4).every((x) => x.ok) && !r.results[4].ok, 'commands applied, invalid one rejected');
s = await A('GET', `/api/games/${g1.id}`);
ok(s.state.countries[1].sown === sowable && s.state.countries[1].sciences[5].workers === 5, 'server state has the changes');
// commands on someone else's country are impossible: B is not in the game
ok((await B('GET', `/api/games/${g1.id}`)).code === 404, 'B cannot see A game');
ok((await B('POST', `/api/games/${g1.id}/cmd`, { cmds: [{ t: 'sow', n: 1 }] })).code === 404, 'B cannot command A game');
// single-player turn
r = await A('POST', `/api/games/${g1.id}/ready`, {});
ok(r.processed === true, 'single player: ready -> turn processed');
s = await A('GET', `/api/games/${g1.id}`);
ok(s.state.year === 2 && s.report?.year === 1 && s.ready === false, 'year 2, report stored, ready reset');
// invite B
ok((await A('POST', `/api/games/${g1.id}/invite`, { nick: 'nikt_taki_xyz' })).code === 404, 'invite unknown nick -> 404');
ok((await A('POST', `/api/games/${g1.id}/invite`, { nick: nA })).code === 400, 'cannot invite self');
ok((await A('POST', `/api/games/${g1.id}/invite`, { nick: nB })).ok, 'invite B');
ok((await A('POST', `/api/games/${g1.id}/invite`, { nick: nB })).code === 409, 'duplicate invite rejected');
const inv = await B('GET', '/api/invites');
ok(Array.isArray(inv) && inv.length === 1 && inv[0].from === nA, 'B sees invite');
const invD = await B('GET', `/api/invites/${inv[0].id}`);
ok(invD.state?.countries?.length === 6, 'B can preview the map');
ok((await B('POST', `/api/invites/${inv[0].id}/accept`, { country: 1 })).code === 400, 'B cannot take A country');
const free = invD.state.countries.find((c) => c && c.alive && !c.human).id;
ok((await B('POST', `/api/invites/${inv[0].id}/accept`, { country: free })).game === g1.id, 'B accepts with a free country');
const sb = await B('GET', `/api/games/${g1.id}`);
ok(sb.country === free && sb.players.length === 2, 'B is in the game, 2 players');
// B tries to command A's country through debug -> rejected in multiplayer
r = await B('POST', `/api/games/${g1.id}/cmd`, { cmds: [{ t: 'debug', country: { ...sb.state.countries[free], money: 1e9 }, generals: [] }] });
ok(r.results?.[0]?.ok === false, 'debug panel blocked in multiplayer');
// simultaneous turns
r = await A('POST', `/api/games/${g1.id}/ready`, {});
ok(r.processed === false, 'A ready, waits for B');
let st = await A('GET', `/api/games/${g1.id}/status`);
ok(st.year === 2 && st.players.find((p) => p.nick === nA).ready && !st.players.find((p) => p.nick === nB).ready, 'status: A ready, B not');
ok((await A('POST', `/api/games/${g1.id}/cmd`, { cmds: [{ t: 'sow', n: 1 }] })).code === 409, 'A cannot change orders while ready');
ok((await A('POST', `/api/games/${g1.id}/ready`, { ready: false })).processed === false, 'A can cancel ready');
await A('POST', `/api/games/${g1.id}/ready`, {});
r = await B('POST', `/api/games/${g1.id}/ready`, {});
ok(r.processed === true, 'B ready -> turn processed for both');
st = await A('GET', `/api/games/${g1.id}/status`);
ok(st.year === 3 && st.players.every((p) => !p.ready), 'year 3, ready flags reset');
// game list for B, profile
const lb = await B('GET', '/api/games');
ok(lb.length === 1 && lb[0].players.length === 2, 'B lists 1 game with 2 players');
const pa = await A('GET', '/api/profile');
ok(pa.nick === nA && pa.active === 2 && pa.gamesJoined === 2, 'profile A: 2 active games');
const pb = await A('GET', `/api/profile/${encodeURIComponent(nB)}`);
ok(pb.nick === nB, 'A can view B profile');
// B leaves -> computer takes over, result recorded
ok((await B('POST', `/api/games/${g1.id}/leave`, {})).ok, 'B leaves');
const pb2 = await B('GET', '/api/profile');
ok(pb2.finished === 1 && pb2.recent[0].outcome === 'left', 'B profile records the game as left');
s = await A('GET', `/api/games/${g1.id}`);
ok(s.players.length === 1 && s.state.countries[free].human === false, 'A alone again, B country back to the computer');
ok((await A('POST', `/api/games/${g1.id}/ready`, {})).processed === true, 'A alone -> turns run instantly again');
// logout
await A('POST', '/api/logout', {});
ok((await A('GET', '/api/me')).code === 401, 'logout');
console.log(fails ? `API FAILED (${fails})` : 'API OK');
process.exit(fails ? 1 : 0);
