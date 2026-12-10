// Commander server: static files (dist/) + JSON API with accounts, server-side games, invitations.
// All game data lives here (SQLite), the browser only shows it. Bundled by esbuild into dist-server/.
// Run: node server.mjs [port] [host]
// Invitations (sign-up codes): node server.mjs invite new ["note"] [days] | invite list | invite revoke <id>
// Environment:
//   COMMANDER_DB            sqlite file (default ./data/commander.db)
//   COMMANDER_REGISTRATION  open (default) | invite – new accounts only with a one-time invitation code
//   COMMANDER_TRUST_PROXY   1 = behind a reverse proxy (Caddy): client IP from X-Forwarded-For
//   COMMANDER_COOKIE_SECURE 1 = session cookie only over HTTPS
//   COMMANDER_NOINDEX       1 = ask search engines not to index the site (before the public launch)
//   COMMANDER_PUBLIC_URL    e.g. https://commander.example.dev – used to print invitation links
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createGame, beginHumanTurn, score, defaultSettings } from '../src/engine';
import { endTurn } from '../src/engine/turn';
import { applyCommand, snapshot, type Command } from '../src/engine/commands';
import { population } from '../src/engine/economy';
import type { GameSettings, GameState } from '../src/engine/types';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const root = path.join(appDir, 'dist');
const port = Number(process.argv[2] || process.env.PORT || 8090);
const host = process.argv[3] || process.env.HOST || '0.0.0.0';
const dbFile = process.env.COMMANDER_DB || path.join(appDir, 'data', 'commander.db');
const REGISTRATION: 'open' | 'invite' = process.env.COMMANDER_REGISTRATION === 'invite' ? 'invite' : 'open';
const TRUST_PROXY = process.env.COMMANDER_TRUST_PROXY === '1';
const COOKIE_SECURE = process.env.COMMANDER_COOKIE_SECURE === '1';
const NOINDEX = process.env.COMMANDER_NOINDEX === '1';
const PUBLIC_URL = (process.env.COMMANDER_PUBLIC_URL || '').replace(/\/+$/, '');
fs.mkdirSync(path.dirname(dbFile), { recursive: true });

// ------------------------------------------------------------------ database
const db = new DatabaseSync(dbFile);
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, nick TEXT NOT NULL UNIQUE COLLATE NOCASE, pass TEXT NOT NULL, created INTEGER NOT NULL, prefs TEXT);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created INTEGER NOT NULL, seen INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS games (id INTEGER PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users(id), created INTEGER NOT NULL, updated INTEGER NOT NULL,
  status TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1, meta TEXT NOT NULL, state TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS players (game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id),
  country INTEGER NOT NULL, ready INTEGER NOT NULL DEFAULT 0, joined INTEGER NOT NULL, left_at INTEGER, report TEXT,
  battles_won INTEGER NOT NULL DEFAULT 0, battles_lost INTEGER NOT NULL DEFAULT 0, land_won INTEGER NOT NULL DEFAULT 0, land_lost INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (game_id, user_id));
CREATE TABLE IF NOT EXISTS invites (id INTEGER PRIMARY KEY, game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE, from_user INTEGER NOT NULL REFERENCES users(id),
  to_user INTEGER NOT NULL REFERENCES users(id), created INTEGER NOT NULL, status TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS results (user_id INTEGER NOT NULL REFERENCES users(id), game_id INTEGER NOT NULL, country TEXT NOT NULL, outcome TEXT NOT NULL,
  year INTEGER NOT NULL, territory INTEGER NOT NULL, score INTEGER NOT NULL, n INTEGER NOT NULL, humans INTEGER NOT NULL, destroyed INTEGER NOT NULL,
  finished INTEGER NOT NULL, PRIMARY KEY (user_id, game_id));
CREATE TABLE IF NOT EXISTS signup_codes (id INTEGER PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE, note TEXT NOT NULL, created INTEGER NOT NULL,
  expires INTEGER NOT NULL, used_by INTEGER REFERENCES users(id), used_at INTEGER, revoked INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS players_user ON players(user_id);
CREATE INDEX IF NOT EXISTS invites_to ON invites(to_user, status);
`);
const q = (sql: string) => db.prepare(sql);
const now = () => Date.now();

// ------------------------------------------------------------------ auth helpers
const NICK_RE = /^[A-Za-z0-9_\-ĄĆĘŁŃÓŚŹŻąćęłńóśźż]{3,20}$/u;
function hashPass(p: string) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}$${crypto.scryptSync(p, salt, 32).toString('hex')}`;
}
function checkPass(p: string, stored: string) {
  const [s, h] = stored.split('$');
  const a = crypto.scryptSync(p, Buffer.from(s, 'hex'), 32), b = Buffer.from(h, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const COOKIE = 'cmd_sid';
const COOKIE_ATTRS = `HttpOnly; SameSite=Lax; Path=/${COOKIE_SECURE ? '; Secure' : ''}`;
const SESSION_DAYS = 30;
function newSession(res: http.ServerResponse, uid: number) {
  const token = crypto.randomBytes(32).toString('hex');
  q('INSERT INTO sessions (token, user_id, created, seen) VALUES (?, ?, ?, ?)').run(token, uid, now(), now());
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; ${COOKIE_ATTRS}; Max-Age=${SESSION_DAYS * 86400}`);
}
function sessionUser(req: http.IncomingMessage): { id: number; nick: string } | null {
  const m = /(?:^|;\s*)cmd_sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  if (!m) return null;
  const row = q('SELECT u.id, u.nick, s.seen FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?').get(m[1]) as any;
  if (!row) return null;
  if (now() - row.seen > SESSION_DAYS * 86400e3) { q('DELETE FROM sessions WHERE token = ?').run(m[1]); return null; }
  if (now() - row.seen > 60e3) q('UPDATE sessions SET seen = ? WHERE token = ?').run(now(), m[1]);
  return { id: row.id, nick: row.nick };
}
// small brute-force guard for login/register: 10 attempts per minute per IP
const attempts = new Map<string, number[]>();
function limited(ip: string) {
  const t = now(), a = (attempts.get(ip) || []).filter((x) => t - x < 60e3);
  a.push(t); attempts.set(ip, a);
  return a.length > 10;
}

// ------------------------------------------------------------------ sign-up codes (invitation-only registration)
// The code itself is never stored – only its SHA-256. It is shown once, when created.
const codeHash = (code: string) => crypto.createHash('sha256').update(code).digest('hex');
function createSignupCode(note: string, days: number) {
  const code = crypto.randomBytes(18).toString('base64url');
  q('INSERT INTO signup_codes (code_hash, note, created, expires) VALUES (?, ?, ?, ?)').run(codeHash(code), note, now(), now() + days * 86400e3);
  return code;
}
/** Valid = exists, not used, not revoked, not expired. */
function findSignupCode(code: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(code)) return null;
  return q('SELECT id FROM signup_codes WHERE code_hash = ? AND used_at IS NULL AND revoked = 0 AND expires > ?').get(codeHash(code), now()) as { id: number } | undefined ?? null;
}
function inviteCli(args: string[]) {
  const [cmd, ...rest] = args;
  const date = (t: number | null) => (t ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') : '–');
  if (cmd === 'new') {
    const note = rest[0] || 'zaproszenie', days = Math.max(1, Math.trunc(Number(rest[1] || 30)) || 30);
    const code = createSignupCode(note, days);
    console.log(`Zaproszenie „${note}”, ważne ${days} dni, jednorazowe.`);
    console.log(`Kod:  ${code}`);
    console.log(`Link: ${PUBLIC_URL || '<adres strony>'}/#zaproszenie=${code}`);
    if (!PUBLIC_URL) console.log('(ustaw COMMANDER_PUBLIC_URL, żeby dostać gotowy link)');
  } else if (cmd === 'list') {
    const rows = q(`SELECT s.id, s.note, s.created, s.expires, s.used_at, s.revoked, u.nick FROM signup_codes s LEFT JOIN users u ON u.id = s.used_by ORDER BY s.id`).all() as any[];
    if (!rows.length) console.log('Brak zaproszeń.');
    for (const r of rows) {
      const st = r.revoked ? 'cofnięte' : r.used_at ? `użyte ${date(r.used_at)} przez ${r.nick}` : r.expires < now() ? 'wygasło' : `ważne do ${date(r.expires)}`;
      console.log(`#${r.id}  ${r.note}  (utworzone ${date(r.created)})  – ${st}`);
    }
  } else if (cmd === 'revoke') {
    const r = q('UPDATE signup_codes SET revoked = 1 WHERE id = ? AND used_at IS NULL').run(Math.trunc(Number(rest[0])));
    console.log(r.changes ? `Zaproszenie #${rest[0]} cofnięte.` : 'Nie ma takiego niewykorzystanego zaproszenia.');
  } else {
    console.log('Użycie: node server.mjs invite new ["opis"] [dni] | invite list | invite revoke <id>');
  }
}
if (process.argv[2] === 'invite') { inviteCli(process.argv.slice(3)); process.exit(0); }

/** Client address: behind a trusted reverse proxy the last X-Forwarded-For entry (added by the proxy itself). */
function clientIp(req: http.IncomingMessage) {
  if (TRUST_PROXY) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1];
  }
  return req.socket.remoteAddress || '';
}

// ------------------------------------------------------------------ http helpers
class HttpError extends Error { constructor(public code: number, msg: string) { super(msg); } }
const fail = (code: number, msg: string): never => { throw new HttpError(code, msg); };
function send(res: http.ServerResponse, code: number, body: unknown) {
  const s = JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(s);
}
function readJson(req: http.IncomingMessage, limit = 2_000_000): Promise<any> {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Za duże zapytanie.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { if (!chunks.length) return resolve({}); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Nieprawidłowy JSON.')); } });
    req.on('error', reject);
  });
}

// ------------------------------------------------------------------ game helpers
interface GameRow { id: number; owner: number; status: string; rev: number; meta: string; state: string; created: number; updated: number }
interface PlayerRow { game_id: number; user_id: number; country: number; ready: number; joined: number; left_at: number | null; report: string | null;
  battles_won: number; battles_lost: number; land_won: number; land_lost: number }
const getGame = (id: number) => q('SELECT * FROM games WHERE id = ?').get(id) as unknown as GameRow | undefined;
const activePlayers = (gid: number) => q('SELECT * FROM players WHERE game_id = ? AND left_at IS NULL ORDER BY joined').all(gid) as unknown as PlayerRow[];
const nickOf = (uid: number) => (q('SELECT nick FROM users WHERE id = ?').get(uid) as any)?.nick ?? '?';

function metaOf(st: GameState) {
  return {
    year: st.year, n: st.settings.nCountries, size: st.settings.mapSize, over: st.over, winner: st.winner,
    countries: Object.fromEntries(st.countries.filter(Boolean).map((c) => [c.id, { name: c.name, color: c.color, territory: c.territory, alive: c.alive, human: c.human }])),
  };
}
function saveGame(gid: number, st: GameState, bumpRev: boolean) {
  const status = st.over ? 'over' : 'running';
  q(`UPDATE games SET state = ?, meta = ?, status = CASE WHEN status = 'abandoned' THEN status ELSE ? END, updated = ?, rev = rev + ? WHERE id = ?`)
    .run(JSON.stringify(st), JSON.stringify(metaOf(st)), status, now(), bumpRev ? 1 : 0, gid);
}
function playersView(gid: number, st: GameState | null, meta: any, me: number) {
  return activePlayers(gid).map((p) => {
    const c = st ? st.countries[p.country] : meta.countries[p.country];
    return { nick: nickOf(p.user_id), you: p.user_id === me, country: p.country, countryName: c?.name, color: c?.color, ready: !!p.ready, alive: !!c?.alive };
  });
}
function recordResult(p: PlayerRow, st: GameState, outcome: string, humans: number) {
  const c = st.countries[p.country];
  q(`INSERT OR IGNORE INTO results (user_id, game_id, country, outcome, year, territory, score, n, humans, destroyed, finished)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(p.user_id, p.game_id, c.name, outcome, st.year, c.territory, outcome === 'won' ? score(st, c.id) : 0, st.settings.nCountries, humans, c.destroyed, now());
}

/** Run the year for everybody. Called when every living human player is ready. */
function processTurn(gid: number) {
  const row = getGame(gid)!;
  const st = JSON.parse(row.state) as GameState;
  const ps = activePlayers(gid);
  const before = new Map(ps.map((p) => [p.user_id, snapshot(st.countries[p.country])]));
  const year = st.year;
  endTurn(st);
  const humans = ps.length;
  for (const p of ps) {
    const cid = p.country;
    const bw = st.battles.filter((b) => (b.attacker === cid && b.result === 1) || (b.defender === cid && b.result === 0)).length;
    const bl = st.battles.filter((b) => (b.attacker === cid && b.result === 0) || (b.defender === cid && b.result === 1)).length;
    const lw = st.battles.filter((b) => b.attacker === cid && b.result === 1).reduce((a, b) => a + b.land, 0);
    const ll = st.battles.filter((b) => b.defender === cid && b.result === 1).reduce((a, b) => a + b.land, 0);
    q(`UPDATE players SET ready = 0, report = ?, battles_won = battles_won + ?, battles_lost = battles_lost + ?, land_won = land_won + ?, land_lost = land_lost + ?
       WHERE game_id = ? AND user_id = ?`).run(JSON.stringify({ year, before: before.get(p.user_id) }), bw, bl, lw, ll, gid, p.user_id);
    if (!st.countries[cid].alive) recordResult(p, st, 'lost', humans);
  }
  if (st.over) for (const p of ps) {
    const c = st.countries[p.country];
    recordResult(p, st, st.winner === p.country ? 'won' : st.winner === -1 && c.alive ? 'draw' : 'lost', humans);
  }
  saveGame(gid, st, true);
}
/** Process the turn if all living, present humans are ready. */
function maybeProcess(gid: number) {
  const row = getGame(gid);
  if (!row || row.status !== 'running') return false;
  const meta = JSON.parse(row.meta);
  const living = activePlayers(gid).filter((p) => meta.countries[p.country]?.alive);
  if (living.length && living.every((p) => p.ready)) { processTurn(gid); return true; }
  return false;
}
function requirePlayer(gid: number, uid: number) {
  const p = q('SELECT * FROM players WHERE game_id = ? AND user_id = ? AND left_at IS NULL').get(gid, uid) as unknown as PlayerRow | undefined;
  if (!p) fail(404, 'Nie bierzesz udziału w tej partii.');
  return p!;
}
function cleanSettings(s: any): GameSettings {
  const d = defaultSettings();
  const int = (v: any, lo: number, hi: number, def: number) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def; };
  return {
    nCountries: int(s?.nCountries, 2, 80, d.nCountries), mapSize: int(s?.mapSize, 50, 200, d.mapSize), cylinder: !!s?.cylinder,
    difficulty: int(s?.difficulty, 0, 2, d.difficulty), aiLevel: int(s?.aiLevel, 0, 2, d.aiLevel), deadAfterMove: s?.deadAfterMove !== false,
    humanCountry: 0, playerName: String(s?.playerName ?? '').slice(0, 20) || 'Gracz',
  } as GameSettings;
}

// ------------------------------------------------------------------ profile / statistics
function profile(uid: number) {
  const u = q('SELECT id, nick, created FROM users WHERE id = ?').get(uid) as any;
  if (!u) fail(404, 'Nie ma takiego gracza.');
  const res = q('SELECT * FROM results WHERE user_id = ? ORDER BY finished DESC').all(uid) as any[];
  const agg = q(`SELECT COUNT(*) AS games, COALESCE(SUM(battles_won),0) AS bw, COALESCE(SUM(battles_lost),0) AS bl, COALESCE(SUM(land_won),0) AS lw,
    COALESCE(SUM(land_lost),0) AS ll FROM players WHERE user_id = ?`).get(uid) as any;
  const active = (q(`SELECT COUNT(*) AS n FROM players p JOIN games g ON g.id = p.game_id WHERE p.user_id = ? AND p.left_at IS NULL AND g.status = 'running'`).get(uid) as any).n;
  const won = res.filter((r) => r.outcome === 'won'), lost = res.filter((r) => r.outcome === 'lost' || r.outcome === 'left'), draw = res.filter((r) => r.outcome === 'draw');
  const bySize: Record<string, { games: number; won: number }> = {};
  for (const r of res) { const k = String(r.n); bySize[k] ??= { games: 0, won: 0 }; bySize[k].games++; if (r.outcome === 'won') bySize[k].won++; }
  return {
    nick: u.nick, since: u.created, active,
    finished: res.length, won: won.length, lost: lost.length, draw: draw.length,
    winRate: res.length ? won.length / res.length : 0,
    bestScore: won.reduce((a, r) => Math.max(a, r.score), 0),
    fastestWin: won.length ? Math.min(...won.map((r) => r.year)) : null,
    avgWinYear: won.length ? won.reduce((a, r) => a + r.year, 0) / won.length : null,
    destroyed: res.reduce((a, r) => a + r.destroyed, 0),
    battlesWon: agg.bw, battlesLost: agg.bl, landWon: agg.lw, landLost: agg.ll, gamesJoined: agg.games,
    multiplayer: res.filter((r) => r.humans > 1).length,
    bySize,
    recent: res.slice(0, 12).map((r) => ({ game: r.game_id, country: r.country, outcome: r.outcome, year: r.year, territory: r.territory, score: r.score, n: r.n, humans: r.humans, finished: r.finished })),
  };
}

// ------------------------------------------------------------------ API
type Ctx = { req: http.IncomingMessage; res: http.ServerResponse; user: { id: number; nick: string } | null; body: any; parts: string[]; ip: string };
const need = (c: Ctx) => c.user ?? fail(401, 'Zaloguj się.');

async function api(c: Ctx): Promise<unknown> {
  const { req, parts } = c;
  const M = req.method, [, , a, b, d] = parts;   // '', 'api', a, b, d
  // --- accounts
  if (a === 'config' && M === 'GET') return { registration: REGISTRATION };
  if (a === 'register' && M === 'POST') {
    if (limited(c.ip)) fail(429, 'Za dużo prób – odczekaj minutę.');
    const nick = String(c.body.nick ?? '').trim(), pass = String(c.body.password ?? '');
    const invite = REGISTRATION === 'invite' ? findSignupCode(String(c.body.code ?? '').trim()) : null;
    if (REGISTRATION === 'invite' && !invite) fail(403, 'Konta można na razie zakładać tylko z zaproszeniem. Ten kod jest nieprawidłowy, wykorzystany albo wygasł.');
    if (!NICK_RE.test(nick)) fail(400, 'Nick: 3–20 znaków, litery, cyfry, _ lub -.');
    if (pass.length < 6 || pass.length > 200) fail(400, 'Hasło musi mieć co najmniej 6 znaków.');
    if (q('SELECT 1 FROM users WHERE nick = ?').get(nick)) fail(409, 'Ten nick jest już zajęty.');
    let uid = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      uid = Number(q('INSERT INTO users (nick, pass, created, prefs) VALUES (?, ?, ?, ?)').run(nick, hashPass(pass), now(), '{}').lastInsertRowid);
      if (invite && !q('UPDATE signup_codes SET used_by = ?, used_at = ? WHERE id = ? AND used_at IS NULL').run(uid, now(), invite.id).changes) {
        fail(403, 'To zaproszenie zostało właśnie wykorzystane.');
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    newSession(c.res, uid);
    return { nick };
  }
  if (a === 'login' && M === 'POST') {
    if (limited(c.ip)) fail(429, 'Za dużo prób – odczekaj minutę.');
    const u = q('SELECT id, nick, pass FROM users WHERE nick = ?').get(String(c.body.nick ?? '').trim()) as any;
    if (!u || !checkPass(String(c.body.password ?? ''), u.pass)) fail(401, 'Zły nick albo hasło.');
    newSession(c.res, u.id);
    return { nick: u.nick };
  }
  if (a === 'logout' && M === 'POST') {
    const m = /(?:^|;\s*)cmd_sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
    if (m) q('DELETE FROM sessions WHERE token = ?').run(m[1]);
    c.res.setHeader('Set-Cookie', `${COOKIE}=; ${COOKIE_ATTRS}; Max-Age=0`);
    return { ok: true };
  }
  if (a === 'me' && M === 'GET') {
    const u = need(c);
    const row = q('SELECT prefs FROM users WHERE id = ?').get(u.id) as any;
    return { nick: u.nick, prefs: JSON.parse(row?.prefs || '{}') };
  }
  if (a === 'prefs' && M === 'POST') {
    const u = need(c);
    q('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify(c.body.prefs ?? {}).slice(0, 4000), u.id);
    return { ok: true };
  }
  if (a === 'profile' && M === 'GET') {
    need(c);
    if (!b) return profile(c.user!.id);
    const u = q('SELECT id FROM users WHERE nick = ?').get(decodeURIComponent(b)) as any;
    if (!u) fail(404, 'Nie ma takiego gracza.');
    return profile(u.id);
  }
  // --- invitations
  if (a === 'invites') {
    const u = need(c);
    if (!b && M === 'GET') {
      const rows = q(`SELECT i.id, i.game_id, i.created, i.from_user, g.meta, g.status FROM invites i JOIN games g ON g.id = i.game_id
        WHERE i.to_user = ? AND i.status = 'pending' ORDER BY i.created DESC`).all(u.id) as any[];
      return rows.filter((r) => r.status === 'running').map((r) => {
        const meta = JSON.parse(r.meta);
        return { id: r.id, game: r.game_id, from: nickOf(r.from_user), created: r.created, year: meta.year, n: meta.n, size: meta.size, players: playersView(r.game_id, null, meta, u.id) };
      });
    }
    const inv = q(`SELECT * FROM invites WHERE id = ? AND to_user = ?`).get(Number(b), u.id) as any;
    if (!inv) fail(404, 'Nie ma takiego zaproszenia.');
    if (inv.status !== 'pending') fail(409, 'Zaproszenie jest już nieaktualne.');
    const g = getGame(inv.game_id);
    if (!g || g.status !== 'running') fail(409, 'Ta partia już się zakończyła.');
    if (!d && M === 'GET') return { id: inv.id, game: g!.id, from: nickOf(inv.from_user), state: JSON.parse(g!.state) };
    if (d === 'decline' && M === 'POST') { q(`UPDATE invites SET status = 'declined' WHERE id = ?`).run(inv.id); return { ok: true }; }
    if (d === 'accept' && M === 'POST') {
      const st = JSON.parse(g!.state) as GameState;
      const cid = Math.trunc(Number(c.body.country));
      const ctry = st.countries[cid];
      if (!ctry || !ctry.alive || ctry.human) fail(400, 'To państwo nie jest wolne – wybierz kraj sterowany przez komputer.');
      if (q('SELECT 1 FROM players WHERE game_id = ? AND user_id = ? AND left_at IS NULL').get(g!.id, u.id)) fail(409, 'Już grasz w tej partii.');
      ctry.human = true;
      st.messages.push({ country: cid, text: `Witaj, ${u.nick}! Obejmujesz dowództwo: ${ctry.name}. Zacznij od zasiewu i naukowców.`, kind: 'info' });
      q('DELETE FROM players WHERE game_id = ? AND user_id = ?').run(g!.id, u.id);
      q('INSERT INTO players (game_id, user_id, country, ready, joined) VALUES (?, ?, ?, 0, ?)').run(g!.id, u.id, cid, now());
      q(`UPDATE invites SET status = 'accepted' WHERE game_id = ? AND to_user = ? AND status = 'pending'`).run(g!.id, u.id);
      saveGame(g!.id, st, true);
      return { game: g!.id };
    }
    fail(404, 'Nieznana operacja.');
  }
  // --- games
  if (a === 'games') {
    const u = need(c);
    if (!b && M === 'GET') {
      const rows = q(`SELECT g.id, g.status, g.rev, g.meta, g.updated, p.country, p.ready FROM players p JOIN games g ON g.id = p.game_id
        WHERE p.user_id = ? AND p.left_at IS NULL ORDER BY g.status = 'running' DESC, g.updated DESC`).all(u.id) as any[];
      return rows.map((r) => {
        const meta = JSON.parse(r.meta);
        const players = playersView(r.id, null, meta, u.id);
        const mine = meta.countries[r.country];
        const waiting = players.filter((p) => p.alive && !p.ready && !p.you).map((p) => p.nick);
        return { id: r.id, status: r.status, year: meta.year, n: meta.n, size: meta.size, over: meta.over, winner: meta.winner, updated: r.updated,
          country: { id: r.country, ...mine }, ready: !!r.ready, players, waiting, won: meta.over && meta.winner === r.country };
      });
    }
    if (!b && M === 'POST') {
      const s = cleanSettings(c.body.settings);
      const seed = Math.trunc(Number(c.body.seed)) >>> 0;
      const cid = Math.trunc(Number(c.body.country));
      const st = createGame({ ...s, humanCountry: cid }, seed);
      if (!st.settings.humanCountry) fail(400, 'Wybierz państwo.');
      beginHumanTurn(st);
      st.messages = [{ country: cid, text: `Witaj, ${u.nick}! Obejmujesz dowództwo: ${st.countries[cid].name}. Zacznij od zasiewu i naukowców.`, kind: 'info' }];
      const r = q('INSERT INTO games (owner, created, updated, status, rev, meta, state) VALUES (?, ?, ?, ?, 1, ?, ?)')
        .run(u.id, now(), now(), 'running', JSON.stringify(metaOf(st)), JSON.stringify(st));
      const gid = Number(r.lastInsertRowid);
      q('INSERT INTO players (game_id, user_id, country, ready, joined) VALUES (?, ?, ?, 0, ?)').run(gid, u.id, cid, now());
      return { id: gid };
    }
    const gid = Number(b);
    const g = getGame(gid) ?? fail(404, 'Nie ma takiej partii.');
    const p = requirePlayer(gid, u.id);
    if (!d && M === 'GET') {
      return { id: gid, rev: g.rev, status: g.status, country: p.country, ready: !!p.ready, owner: g.owner === u.id,
        report: p.report ? JSON.parse(p.report) : null, players: playersView(gid, null, JSON.parse(g.meta), u.id), state: JSON.parse(g.state) };
    }
    if (d === 'status' && M === 'GET') {
      const meta = JSON.parse(g.meta);
      return { rev: g.rev, year: meta.year, over: meta.over, status: g.status, ready: !!p.ready, players: playersView(gid, null, meta, u.id) };
    }
    if (d === 'cmd' && M === 'POST') {
      if (g.status !== 'running') fail(409, 'Partia jest zakończona.');
      if (p.ready) fail(409, 'Czekasz na innych graczy – cofnij gotowość, żeby zmieniać rozkazy.');
      const cmds = Array.isArray(c.body.cmds) ? c.body.cmds.slice(0, 500) as Command[] : [];
      const st = JSON.parse(g.state) as GameState;
      const humans = activePlayers(gid).length;
      const results = cmds.map((cmd) => (cmd?.t === 'debug' && humans > 1 ? { ok: false, error: 'Panel testowy działa tylko w partii jednoosobowej.' } : applyCommand(st, p.country, cmd)));
      saveGame(gid, st, false);
      return { results };
    }
    if (d === 'ready' && M === 'POST') {
      if (g.status !== 'running') fail(409, 'Partia jest zakończona.');
      const meta = JSON.parse(g.meta);
      if (!meta.countries[p.country]?.alive) fail(409, 'Twoje państwo nie istnieje.');
      q('UPDATE players SET ready = ? WHERE game_id = ? AND user_id = ?').run(c.body.ready === false ? 0 : 1, gid, u.id);
      const processed = c.body.ready === false ? false : maybeProcess(gid);
      return { processed, rev: getGame(gid)!.rev };
    }
    if (d === 'invite' && M === 'POST') {
      if (g.status !== 'running') fail(409, 'Partia jest zakończona.');
      const to = q('SELECT id, nick FROM users WHERE nick = ?').get(String(c.body.nick ?? '').trim()) as any;
      if (!to) fail(404, 'Nie ma gracza o takim nicku.');
      if (to.id === u.id) fail(400, 'Nie możesz zaprosić samego siebie.');
      if (q('SELECT 1 FROM players WHERE game_id = ? AND user_id = ? AND left_at IS NULL').get(gid, to.id)) fail(409, `${to.nick} już gra w tej partii.`);
      if (q(`SELECT 1 FROM invites WHERE game_id = ? AND to_user = ? AND status = 'pending'`).get(gid, to.id)) fail(409, `${to.nick} ma już zaproszenie do tej partii.`);
      const st = JSON.parse(g.state) as GameState;
      if (!st.countries.some((x) => x && x.alive && !x.human)) fail(409, 'Nie ma wolnego państwa – wszystkie są w rękach graczy.');
      q(`INSERT INTO invites (game_id, from_user, to_user, created, status) VALUES (?, ?, ?, ?, 'pending')`).run(gid, u.id, to.id, now());
      return { ok: true, nick: to.nick };
    }
    if (d === 'leave' && M === 'POST') {
      const st = JSON.parse(g.state) as GameState;
      const c0 = st.countries[p.country];
      if (g.status === 'running' && c0.alive) {
        c0.human = false;   // the computer takes over
        recordResult(p, st, 'left', activePlayers(gid).length);
        st.messages.push({ country: 0, text: `${u.nick} opuścił partię – państwo ${c0.name} przejmuje komputer.`, kind: 'info' });
      }
      q('UPDATE players SET left_at = ?, ready = 0 WHERE game_id = ? AND user_id = ?').run(now(), gid, u.id);
      saveGame(gid, st, true);
      if (!activePlayers(gid).length) q(`UPDATE games SET status = CASE WHEN status = 'over' THEN status ELSE 'abandoned' END WHERE id = ?`).run(gid);
      else maybeProcess(gid);
      return { ok: true };
    }
  }
  fail(404, 'Nieznany adres API.');
}

// ------------------------------------------------------------------ static files
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, url: string) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  if (url === '/robots.txt') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(NOINDEX ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nAllow: /\n');
    return;
  }
  let file = path.normalize(path.join(root, url));
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  if (url.endsWith('/')) file = path.join(file, 'index.html');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) file = path.join(root, 'index.html');
    fs.readFile(file, (err2, data) => {
      if (err2) { res.writeHead(404).end('not found'); return; }
      const ext = path.extname(file);
      res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin', ...(ext === '.html' ? { 'X-Frame-Options': 'DENY' } : {}) });
      res.end(req.method === 'HEAD' ? undefined : data);
    });
  });
}

const server = http.createServer(async (req, res) => {
  if (NOINDEX) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  let url: string;
  try { url = decodeURIComponent(new URL(req.url || '/', 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (!url.startsWith('/api/')) return serveStatic(req, res, url);
  try {
    // JSON-only POST bodies: a plain HTML form from another site cannot send this content type without a CORS preflight
    if (req.method === 'POST' && !String(req.headers['content-type'] || '').startsWith('application/json')) fail(415, 'Wymagany JSON.');
    const body = req.method === 'POST' ? await readJson(req) : {};
    const ip = clientIp(req);
    const out = await api({ req, res, user: sessionUser(req), body, parts: url.split('/'), ip });
    send(res, 200, out);
  } catch (e) {
    if (e instanceof HttpError) send(res, e.code, { error: e.message });
    else { console.error(e); send(res, 500, { error: 'Błąd serwera.' }); }
  }
});
server.listen(port, host, () => console.log(`Commander: http://${host}:${port}/ (db ${dbFile}, rejestracja: ${REGISTRATION}${TRUST_PROXY ? ', za proxy' : ''}${NOINDEX ? ', noindex' : ''})`));
