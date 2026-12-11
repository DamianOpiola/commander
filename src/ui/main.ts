// Main UI: login, lobby, profile, game screen (map + panels), turn report. All data lives on the server (see server/main.ts).
// Visual direction: an operations room. The map is the anchor, cards are dispatches.
import './style.css';
import { Game, eco, generalCost, generalsOf, landGain, score, defaultSettings } from '../engine';
import type { Country, GameSettings, GameState, Order, BattleReport, AttackForecast, StatPoint } from '../engine';
import { chronicleOf } from '../engine';
import { makeChart, type Series } from './charts';
import { DEFAULT_COUNTRY, STANDARD_MAPS } from '../engine/data';
import { makeMap } from './mapview';
import { helpHtml } from './help';
import { aboutHtml, privacyHtml } from './about';
import { icon, type IconName } from './icons';
import { threatLevel, THREAT_LABEL, type Threat, type ThreatLevel } from './threat';
import { DEBUG, debugPanel } from './debug';
import { applyCommand, type Command } from '../engine/commands';
import { api, ApiError, type GameListItem, type PlayerView, type Profile, type Invite } from './api';
import { t, tx, getLang, setLang, detectLang, properName as pn, type Params, type Lang } from '../i18n';

setLang(detectLang());   // language first: saved choice, otherwise the browser language

const YEAR_LAST = 119;
const app = document.getElementById('app')!;
let game: Game | null = null;
let gameId = 0;            // server id of the open game
let rev = 0;               // server revision of the open game (bumps on every processed year, join, leave)
let players: PlayerView[] = [];
let myReady = false;       // the player ended the turn and waits for the others
let myNick = '';
let prefsCache: Partial<GameSettings> = {};
type Tab = 'world' | 'eco' | 'sci' | 'army';
let tab: Tab = 'world';
let selCountry = 0;
let intelAll = false;
const INTEL_ROWS = 5;
let lastReport: { year: number; before: Snapshot } | null = null;
interface Snapshot { money: number; grain: number; territory: number; pop: number; soldiers: number; scientists: number; sci: number[] }

// ------------------------------------------------------------------ helpers
type Kid = Node | string | number | null | undefined | false;
const h = (tag: string, attrs: Record<string, any> = {}, ...kids: Kid[]) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) (e as any)[k] = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'class') e.className = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c !== null && c !== undefined && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
};
const ic = (n: IconName, size = 18, cls = '') => icon(n, size, cls);
const fmt = (n: number) => Math.round(n).toLocaleString(t('fmt.locale'));
const fmt2 = (n: number) => (Math.round(n * 100) / 100).toLocaleString(t('fmt.locale'));
const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n));
/** Count + noun in the right plural form: the dictionary entry gets n (number) and s (formatted number). */
const tn = (key: string, n: number, extra: Params = {}) => t(key, { n, s: fmt(n), ...extra });
/** Text of a report message: new games store key + params, old saves only the Polish text. */
const msgText = (m: { text: string; key?: string; params?: Params }) => (m.key ? t(m.key, m.params) : m.text);
function switchLang() { setLang(getLang() === 'pl' ? 'en' : 'pl'); location.reload(); }
const langButton = () => h('button', { type: 'button', class: 'small ghost lang', lang: getLang() === 'pl' ? 'en' : 'pl', 'aria-label': t('lang.switch'), onclick: () => switchLang() },
  ic('world', 14), h('span', { class: 'txt' }, t('lang.switch')), h('span', { class: 'code' }, getLang() === 'pl' ? 'EN' : 'PL'));
function toast(text: string, kind: '' | 'bad' = '') {
  document.querySelectorAll('.toast').forEach((x) => x.remove());
  const d = h('div', { class: `toast ${kind}`, role: 'status' }, text);
  document.body.append(d);
  setTimeout(() => d.remove(), 2800);
}
const errMsg = (e: unknown) => tx(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));

// ------------------------------------------------------------------ commands (server is the source of truth)
// Every change is applied locally at once (same engine code) and sent to the server in small batches.
let queue: Command[] = [];
let flushTimer = 0;
let flushing: Promise<void> | null = null;
function cmd(c: Command): { ok: boolean; error?: string } {
  if (!game) return { ok: false, error: t('cmd.noGame') };
  if (myReady) return { ok: false, error: t('cmd.waiting') };
  const r = applyCommand(game.state, game.me.id, c);
  if (r.ok) { queue.push(c); scheduleFlush(); }
  return r.ok ? r : { ...r, error: tx(r.error) };   // engine errors arrive encoded, shown in the player's language
}
const cmdErr = (c: Command): string | null => { const r = cmd(c); return r.ok ? null : (r.error ?? t('ui.error')); };
const sowCmd = (n: number) => cmd({ t: 'sow', n });
const sellCmd = (n: number) => cmd({ t: 'sell', n });
const buyCmd = (n: number) => cmd({ t: 'buy', n });
const hireCmd = (who: 'sci' | 'sold', n: number) => cmd({ t: 'hire', who, n });
const dismissCmd = (who: 'sci' | 'sold', n: number, _free?: number) => cmd({ t: 'dismiss', who, n });
const sciSet = (s: number, n: number) => cmd({ t: 'sci', s, n });
const orderCmd = (gid: number, order: Order, target = 0, army = 0) => cmdErr({ t: 'order', gid, order, target, army });
const fireCmd = (gid: number) => cmdErr({ t: 'fireGen', gid });
const hireGenCmd = (p: { name?: string; age: number; skill: number; wit: number; speed: number }) => cmdErr({ t: 'hireGen', p });
function scheduleFlush(delay = 350) { clearTimeout(flushTimer); flushTimer = window.setTimeout(() => { void flush(); }, delay); }
async function flush(gid = gameId): Promise<void> {
  clearTimeout(flushTimer);
  while (flushing) await flushing;
  if (!queue.length || !gid) return;
  const batch = queue;
  queue = [];
  flushing = (async () => {
    try {
      const r = await api.cmds(gid, batch);
      const bad = r.results.find((x) => !x.ok);
      if (bad && gid === gameId) { toast(t('cmd.rejected', { e: tx(bad.error) }), 'bad'); await reloadGame(); }
    } catch (e) {
      if (e instanceof ApiError && e.code === 0) { queue = batch.concat(queue); scheduleFlush(3000); toast(t('net.retry'), 'bad'); }
      else { toast(errMsg(e), 'bad'); if (gid === gameId) await reloadGame(); }
    }
  })();
  try { await flushing; } finally { flushing = null; }
}
function save() { scheduleFlush(); }
window.addEventListener('pagehide', () => { if (queue.length && gameId) navigator.sendBeacon?.(`/api/games/${gameId}/cmd`, new Blob([JSON.stringify({ cmds: queue })], { type: 'application/json' })); });

/** (Re)load the open game from the server. */
async function reloadGame(afterTurn = false) {
  if (!gameId) return;
  const g = await api.game(gameId);
  game = new Game(g.state, g.country);
  rev = g.rev; players = g.players; myReady = g.ready;
  lastReport = g.report;
  if (afterTurn) tab = 'world';   // the yearly report lives on the World tab
  render();
  if (afterTurn && !game.state.over && game.me.alive) {
    window.scrollTo(0, 0);
    const r = document.getElementById('report');
    r?.classList.add('fresh');
    const col = document.querySelector('.infocol');
    if (col && !matchMedia('(min-width: 980px)').matches) col.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
}
async function openGame(id: number) {
  await flush();
  gameId = id; tab = 'world'; selCountry = 0; intelAll = false;
  try { await reloadGame(); } catch (e) { toast(errMsg(e), 'bad'); gameId = 0; game = null; lobby(); return; }
  history.replaceState(null, '', `#g${id}`);
  startPolling();
}
function closeGame() {
  if (gameId && queue.length) void flush(gameId);   // send pending orders of the game being closed
  stopPolling();
  game = null; gameId = 0; players = []; myReady = false; lastReport = null;
  history.replaceState(null, '', location.pathname + location.search);
}

// polling: other players' readiness and new years (multiplayer), cheap status call
let pollTimer = 0;
function startPolling() { stopPolling(); pollTimer = window.setInterval(() => { void poll(); }, 3000); }
function stopPolling() { clearInterval(pollTimer); pollTimer = 0; }
async function poll() {
  if (!gameId || document.hidden) return;
  if (players.length <= 1 && !myReady) return;
  try {
    const st = await api.status(gameId);
    if (st.rev !== rev) {
      const yearBefore = game?.state.year;
      await flush();
      await reloadGame(st.year !== yearBefore);
      if (st.year !== yearBefore) toast(t('turn.newYear', { y: st.year }));
      return;
    }
    const changed = JSON.stringify(st.players) !== JSON.stringify(players);
    players = st.players; myReady = st.ready;
    if (changed) refreshLive();
  } catch { /* offline: try again later */ }
}
/** Update the parts that depend on other players without a full re-render (keeps inputs intact). */
function refreshLive() {
  const old = document.getElementById('pstrip');
  if (old) old.replaceWith(playersCard());
  const go = document.querySelector('nav .go');
  if (go && game && document.querySelector('nav.bottom')) go.replaceWith(goButton());
}
const orderName = (o: Order) => t('ord.' + o);
const ORDER_ICON: Record<Order, IconName> = { defence: 'defence', attack: 'attack', rest: 'rest', study: 'study', train: 'train' };
const aiType = (n: number) => (n ? t('ai.' + n) : '');
const sciName = (s: number) => t('sci.' + s);
const sciUnit = (s: number) => t('sciUnit.' + s);
const SCI_ICON: IconName[] = ['density', 'growth', 'agri', 'finance', 'military', 'research'];
const SCI_DOM = ['var(--pop)', 'var(--pop)', 'var(--land)', 'var(--money)', 'var(--mil)', 'var(--sci)'];
const THREAT_CLS = ['good', 'warn', 'bad', 'bad'];

function numberInput(value: number, min: number, max: number, onChange?: (v: number) => void) {
  const i = h('input', { type: 'number', min, max, value, inputmode: 'numeric' }) as HTMLInputElement;
  if (onChange) i.oninput = () => onChange(Number(i.value));
  return i;
}
function slider(value: number, min: number, max: number, step = 1, onInput?: (v: number) => void) {
  const i = h('input', { type: 'range', min, max, step, value }) as HTMLInputElement;
  if (onInput) i.oninput = () => onInput(Number(i.value));
  return i;
}
function bar(pct: number, cls = '', title?: string) {
  return h('div', { class: `bar-outer ${cls}`, title }, h('div', { class: 'bar-inner', style: `width:${Math.max(0, Math.min(100, pct))}%` }));
}
function attWidget(a: number) {
  const on = Math.max(1, Math.min(5, Math.ceil(a / 20)));
  const lvl = a < 20 ? 0 : a < 60 ? 1 : 2;
  const w = h('span', { class: `att l${lvl}`, title: t('att.title', { a }), 'aria-label': t('att.aria', { a }) });
  for (let i = 0; i < 5; i++) w.append(h('i', { class: i < on ? 'on' : '' }));
  w.append(h('b', {}, a));
  return w;
}
function threatTag(l: ThreatLevel) {
  return h('span', { class: `tag ${l === 3 ? 'alert' : THREAT_CLS[l]}` }, THREAT_LABEL[l]);
}
function stamp(text: string, kind: 'secret' | 'order' | 'ok', extra = '') { return h('span', { class: `stamp ${kind} ${extra}` }, text); }
function snapshot(c: Country): Snapshot {  // eslint-disable-line
  return { money: c.money, grain: c.grain, territory: c.territory, pop: eco.population(c), soldiers: c.soldiers, scientists: c.scientists, sci: c.sciences.map((s) => s.level) };
}
function sheet(content: Node, paper = false, onClose?: () => void) {
  const ov = h('div', { class: 'overlay', onclick: (e: Event) => { if (e.target === ov) close(); } });
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc); onClose?.(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc);
  ov.append(h('div', { class: `sheet ${paper ? 'paper' : ''}`, role: 'dialog', 'aria-modal': true }, h('div', { class: 'grip' }), content,
    h('div', { class: 'row sheet-foot' }, h('button', { class: 'primary', onclick: close }, t('ui.close')))));
  document.body.append(ov);
  return close;
}
function goTab(to: Tab) { tab = to; render(); window.scrollTo(0, 0); }

// ------------------------------------------------------------------ start screen
function startScreen() {
  document.body.className = '';
  closeGame();
  const prefs: GameSettings = { ...defaultSettings(), playerName: myNick, ...prefsCache };
  app.innerHTML = '';
  let opponents = Math.max(1, prefs.nCountries - 1);
  let custom = !STANDARD_MAPS.some((m) => m.n === prefs.nCountries && m.size === prefs.mapSize);
  let size = prefs.mapSize;

  const segBtns = (items: [string, any][], cur: any, set: (v: any) => void) => {
    const box = h('div', { class: 'seg', role: 'group' });
    const draw = (c: any) => {
      box.innerHTML = '';
      for (const [lbl, v] of items) box.append(h('button', { class: v === c ? 'on' : '', 'aria-pressed': v === c, onclick: () => { set(v); draw(v); } }, lbl));
    };
    draw(cur);
    return box;
  };

  const sizeInfo = h('div', { class: 'hint' });
  const presets = h('div', { class: 'presets' });
  const updInfo = () => {
    if (!custom) { const m = STANDARD_MAPS.find((x) => x.n === opponents + 1); size = m ? m.size : size; }
    sizeInfo.textContent = t('new.sizeInfo', { size, n: opponents + 1, per: fmt(size * size / (opponents + 1)) }) +
      t(opponents + 1 <= 5 ? 'new.len.short' : opponents + 1 <= 20 ? 'new.len.mid' : 'new.len.long');
    presets.querySelectorAll('button').forEach((b, i) => { const m = STANDARD_MAPS[i]; b.classList.toggle('on', !custom && m.n === opponents + 1 && m.size === size); });
  };
  const oppInput = numberInput(opponents, 1, 79, (v) => { opponents = Math.max(1, Math.min(79, v | 0)); custom = true; updInfo(); });
  const stepper = h('div', { class: 'stepper' },
    h('button', { 'aria-label': t('ui.less'), onclick: () => { opponents = Math.max(1, opponents - 1); oppInput.value = String(opponents); custom = true; updInfo(); } }, '−'),
    oppInput,
    h('button', { 'aria-label': t('ui.more'), onclick: () => { opponents = Math.min(79, opponents + 1); oppInput.value = String(opponents); custom = true; updInfo(); } }, '+'));
  const sizeSlider = slider(size, 50, 200, 5, (v) => { size = v; custom = true; updInfo(); });
  for (const m of STANDARD_MAPS) presets.append(h('button', {
    onclick: () => { opponents = m.n - 1; size = m.size; custom = false; oppInput.value = String(opponents); sizeSlider.value = String(size); updInfo(); },
  }, t('map.' + m.n), h('small', {}, `${m.size}×${m.size} km`)));

  const name = h('input', { type: 'text', value: prefs.playerName, maxlength: 20, autocomplete: 'nickname' }) as HTMLInputElement;

  const startBtn = h('button', { class: 'primary xl', onclick: () => {
    const n = opponents + 1;
    if (custom && n >= 60 && size < 80) size = 80;
    const s: GameSettings = { ...prefs, nCountries: n, mapSize: size, playerName: name.value || t('new.defaultName'), humanCountry: 0 };
    prefsCache = { ...s, humanCountry: 0 };
    void api.savePrefs(prefsCache).catch(() => { /* not critical */ });
    pickCountry(s);
  } }, ic('world'), t('new.generate'));

  const adv = h('details', {}, h('summary', {}, t('new.advanced')),
    h('div', { class: 'stack' },
      h('div', { class: 'opt' }, h('label', {}, t('new.mapSize')), sizeSlider),
      h('div', { class: 'opt' }, h('label', {}, t('new.mapType')),
        segBtns([[t('new.flat'), false], [t('new.cylinder'), true]], prefs.cylinder, (v) => { prefs.cylinder = v; })),
      h('div', { class: 'opt' }, h('label', {}, t('new.intel')),
        segBtns([[t('new.intel0'), 0], [t('new.intel1'), 1], [t('new.intel2'), 2]], prefs.difficulty, (v) => { prefs.difficulty = v; })),
      h('div', { class: 'opt' }, h('label', {}, t('new.deadAfterMove')),
        segBtns([[t('ui.yes'), true], [t('ui.no'), false]], prefs.deadAfterMove, (v) => { prefs.deadAfterMove = v; }))));

  app.append(h('div', { class: 'start' },
    h('div', { class: 'hero' },
      h('div', { class: 'lbl' }, t('new.heroLbl')),
      h('h1', {}, 'Commander'),
      h('p', {}, t('new.heroText')),
      stamp(t('stamp.secret'), 'secret', 'corner')),
    h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: () => lobby() }, t('new.back'))),
    h('div', { class: 'card' },
      h('h2', {}, t('new.title')),
      h('div', { class: 'opt' }, h('label', {}, t('new.theatre')), presets),
      h('div', { class: 'opt' }, h('label', {}, t('new.opponents')), h('div', { class: 'row' }, stepper, h('div', { class: 'grow' }, sizeInfo))),
      h('div', { class: 'opt' }, h('label', {}, t('new.aiLevel')),
        segBtns([[t('new.ai0'), 0], [t('new.ai1'), 1], [t('new.ai2'), 2]], prefs.aiLevel, (v) => { prefs.aiLevel = v; })),
      h('div', { class: 'opt' }, h('label', {}, t('new.name')), name),
      adv,
      h('div', { class: 'row' }, startBtn, h('button', { class: 'ghost', onclick: () => showHelp() }, ic('book'), t('ui.rulesFull')))),
  ));
  updInfo();
}

function pickCountry(s: GameSettings) {
  const seed = (crypto.getRandomValues(new Uint32Array(1))[0]) >>> 0;
  const g = Game.newGame({ ...s, humanCountry: 0 }, seed);
  app.innerHTML = '';
  let chosen = 0;
  const info = h('div', { class: 'card flat brief' }, h('p', { class: 'hint' }, t('pick.hint')));
  const ok = h('button', { class: 'primary xl', disabled: true, onclick: async () => {
    ok.disabled = true;
    try { const r = await api.createGame(s, seed, chosen); await openGame(r.id); }
    catch (e) { toast(errMsg(e), 'bad'); ok.disabled = false; }
  } }, ic('flag'), t('pick.play')) as HTMLButtonElement;
  const select = (cid: number) => {
    chosen = cid; ok.disabled = false;
    const c = g.state.countries[cid];
    const nb = g.map.neighbourList(cid).length;
    const pos = nb <= 1 ? t('pick.pos.flank') : nb <= 3 ? t('pick.pos.mid', { n: nb }) : t('pick.pos.pocket', { n: nb });
    info.innerHTML = '';
    info.append(h('div', { class: 'row' }, h('span', { class: 'flag', style: `background:${c.color}` }), h('b', { class: 'big' }, pn(c.name).toUpperCase()),
      h('span', { class: 'tag' }, tn('n.neighbours', nb)), h('span', { class: 'tag' }, `${fmt(c.territory)} km²`)),
      h('div', { class: 'hint' }, t('pick.position', { pos })));
    ok.textContent = '';
    ok.append(ic('flag'), t('pick.playAs', { name: c.name }));
    mv.draw(cid);
  };
  const mv = makeMap(g, { showAll: true, legend: false, grid: true, frame: true, title: t('pick.mapTitle', { n: s.nCountries }), onPick: select });
  const def = g.state.countries.find((c) => c && c.name === DEFAULT_COUNTRY);
  if (def) select(def.id);
  app.append(h('div', { class: 'start' },
    h('div', { class: 'stack tight' }, h('div', { class: 'lbl' }, t('pick.lbl')), h('h2', {}, t('pick.title'))),
    mv.wrap, info,
    h('div', { class: 'row' }, ok,
      h('button', { onclick: () => pickCountry(s) }, ic('dice'), t('pick.other')),
      h('button', { class: 'ghost', onclick: () => startScreen() }, t('ui.back')))));
}

// ------------------------------------------------------------------ game screen
function currentThreat(): Threat {
  const todo = todoState();
  return threatLevel(game!.state, game!.me.id, game!.neighbours(game!.me.id), !todo.def);
}
function threatIds(th: Threat) {
  const s = new Set<number>();
  th.per.forEach((v, k) => { if (v.level >= 2) s.add(k); });
  return s;
}

function render() {
  if (!game) return lobby();
  const st = game.state;
  if (st.over || !game.me.alive) return endScreen();
  const me = game.me;
  const hist = st.stats[me.id] ?? [];
  const prev = hist[hist.length - 1];
  const th = currentThreat();
  document.body.className = `threat-${th.level}`;
  app.innerHTML = '';
  const res = (cls: string, ico: IconName, lbl: string, val: string | Node, d?: number, title?: string) => h('span', { class: `r ${cls}`, title: title ?? lbl },
    ic(ico, 16), h('span', { class: 'lbl' }, lbl), h('b', {}, val), d !== undefined && d !== 0 ? h('span', { class: `d ${d > 0 ? 'good' : 'bad'}` }, signed(d)) : null);
  const bal = eco.balance(me);
  const late = st.year >= 100;
  const header = h('header', { class: 'top' },
    h('div', { class: 'brand' }, ic('star', 18, 'c-accent'), h('span', { class: 'name' }, 'Commander')),
    h('div', { class: 'res' },
      h('span', { class: `r year ${late ? 'late' : ''}`,
        title: `${pn(me.name)} · ${late ? t('hdr.yearLate', { y: st.year, left: YEAR_LAST - st.year + 1 }) : t('hdr.yearTitle', { y: st.year, last: YEAR_LAST })}` },
        h('span', { class: 'flag', style: `background:${me.color}` }), h('span', { class: 'cname' }, pn(me.name)),
        h('span', { class: 'lbl' }, t('hdr.year')), h('b', {}, h('span', {}, String(st.year), h('small', {}, `/${YEAR_LAST}`)))),
      res('money', 'money', t('money'), fmt(me.money), undefined, t('hdr.money', { v: fmt(me.money) })),
      res(`bal ${bal < 0 ? 'neg' : 'pos'}`, 'finance', t('hdr.balance'), `${signed(bal)}`, undefined,
        t('hdr.balanceTitle', { bal: signed(bal), harvest: fmt(eco.expectedHarvest(me)) })),
      res('grain', 'grain', 't', fmt(me.grain), undefined, t('hdr.grain', { v: fmt(me.grain) })),
      res('pop', 'pop', t('hdr.pop'), fmt(eco.population(me)), prev ? eco.population(me) - prev.pop : undefined,
        t('hdr.popTitle', { pop: fmt(eco.population(me)), max: fmt(eco.maxPopulation(me)), growth: fmt(eco.expectedGrowth(me)) })),
      res('land', 'land', 'km²', fmt(me.territory), prev ? me.territory - prev.territory : undefined, t('hdr.land', { v: fmt(me.territory) }))),
    h('div', { class: 'hright' },
      h('div', { class: `threat t${th.level}`, title: th.reasons.join(' · ') || t('threat.none'), 'aria-label': t('threat.aria', { l: THREAT_LABEL[th.level] }) },
        h('span', { class: 'seg3' }, ...[1, 2, 3].map((i) => h('i', { class: th.level >= i ? 'on' : '' }))), h('span', { class: 'tl' }, THREAT_LABEL[th.level])),
      menuButton()),
    h('div', { class: 'yearbar', style: `width:${Math.min(100, st.year / YEAR_LAST * 100)}%` }));
  const main = h('main', { class: 'game' });
  const navEl = nav(th);
  app.append(header, navEl, main);
  const measure = () => {
    const hh = header.offsetHeight;
    const navSticky = getComputedStyle(navEl).position === 'sticky';
    document.documentElement.style.setProperty('--top-h', `${hh}px`);
    document.documentElement.style.setProperty('--sticky-top', `${hh + (navSticky ? navEl.offsetHeight : 0)}px`);
    document.documentElement.style.setProperty('--nav-h', `${navSticky ? 0 : navEl.offsetHeight}px`);
  };
  measure();
  requestAnimationFrame(measure);
  (({ eco: tabEco, sci: tabSci, army: tabArmy, world: tabWorld } as Record<string, (m: HTMLElement, th: Threat) => void>)[tab] ?? tabWorld)(main, th);
}
window.addEventListener('resize', () => { if (game && !game.state.over) { const hd = document.querySelector('header.top') as HTMLElement | null; if (hd) document.documentElement.style.setProperty('--top-h', `${hd.offsetHeight}px`); } });

function todoState() {
  const me = game!.me, st = game!.state;
  const gens = generalsOf(st, me.id);
  return {
    sow: eco.sowable(me) === 0 || me.sown >= Math.min(me.peasants, me.territory),
    sell: me.grain <= Math.ceil(eco.sowable(me) * eco.agri(me)) || me.money > 0,
    sci: me.freeSci === 0,
    gens: gens.length > 0 || st.year < 3,
    def: gens.length === 0 || gens.some((g) => g.order === 'defence') || me.soldiers === 0,
  };
}

function nav(th: Threat) {
  const todo = todoState();
  const open = Object.values(todo).filter((x) => !x).length;
  const armyAlert = !todo.def || th.level >= 2;
  const items: [Tab, IconName, string, number | 'alert'][] = [
    ['world', 'world', t('tab.world'), 0],
    ['eco', 'eco', t('tab.eco'), Number(!todo.sow) + Number(!todo.sell)],
    ['sci', 'sci', t('tab.sci'), Number(!todo.sci)],
    ['army', 'army', t('tab.army'), armyAlert ? 'alert' : Number(!todo.gens)],
  ];
  return h('nav', { class: 'bottom', 'aria-label': t('nav.aria'), 'data-threat': th.level },
    h('span', { class: 'spacer' }),
    ...items.map(([k, ico, l, badge]) => h('button', { class: tab === k ? 'on' : '', 'aria-label': l, 'aria-current': tab === k ? 'page' : null, onclick: () => goTab(k) },
      ic(ico, 20), h('span', {}, l),
      badge === 'alert' ? h('span', { class: 'badge alert' }, '!') : badge ? h('span', { class: 'badge' }, badge) : null)),
    goButton(open));
}
function goButton(open = Object.values(todoState()).filter((x) => !x).length) {
  if (myReady) {
    const wait = players.filter((p) => p.alive && !p.ready && !p.you).map((p) => p.nick);
    return h('button', { class: 'go waiting', 'aria-label': wait.length ? t('turn.waitAria', { who: wait.join(', ') }) : t('turn.computing'), onclick: () => nextTurn(), title: t('turn.undoTitle') },
      ic('clock', 20), h('span', {}, wait.length ? t('turn.waitFor', { who: wait.join(', ') }) : t('turn.computingDots')));
  }
  return h('button', { class: 'go', 'aria-label': t('ui.endTurn'), onclick: () => nextTurn(), title: open ? t('turn.todo', { n: open }) : t('turn.allDone') },
    ic('go', 20), h('span', {}, t('ui.endTurn')), open ? h('span', { class: 'badge todo-n' }, open) : null);
}

async function nextTurn() {
  if (!game || !gameId) return;
  if (myReady) {
    try { await api.ready(gameId, false); myReady = false; render(); toast(t('turn.undone')); } catch (e) { toast(errMsg(e), 'bad'); }
    return;
  }
  const todo = todoState();
  if (!todo.sow && !confirm(t('turn.confirmSow'))) return;
  if (!todo.def && !confirm(t('turn.confirmDef'))) return;
  const btn = document.querySelector('nav .go') as HTMLButtonElement | null;
  const multi = players.filter((p) => p.alive).length > 1;
  if (btn) { btn.disabled = true; btn.classList.add('busy'); btn.textContent = multi ? t('turn.sending') : t('turn.thinking'); }
  try {
    await flush();
    const r = await api.ready(gameId);
    if (r.processed) await reloadGame(true);
    else { myReady = true; players = (await api.status(gameId)).players; render(); toast(t('turn.sent')); }
  } catch (e) { toast(errMsg(e), 'bad'); render(); }
}

// ------------------------------------------------------------------ turn report (papierowy meldunek)
function msgIcon(kind?: string): IconName { return kind === 'good' ? 'check' : kind === 'bad' ? 'alert' : kind === 'battle' ? 'army' : 'radio'; }
function msgList(list: { text: string; kind?: string; key?: string; params?: Params }[], year?: number) {
  return h('ul', { class: 'msgs' }, ...list.map((m) => h('li', { class: m.kind ?? 'info' }, ic(msgIcon(m.kind), 15),
    year ? h('span', { class: 'yr' }, t('rep.yr', { y: year })) : null, h('span', {}, msgText(m)))));
}

/** Yearly report: a section of the World page (a paper dispatch). */
function reportSection() {
  const st = game!.state, me = game!.me;
  if (!lastReport) {
    return h('section', { class: 'card paper report', id: 'report' },
      h('div', { class: 'report-head' }, h('div', { class: 'lbl' }, t('rep.command', { name: me.name })), h('h2', {}, t('rep.briefing'))),
      stamp(t('w.order'), 'order', 'corner'),
      h('p', {}, t('rep.intro')),
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => goTab('eco') }, ic('eco'), t('rep.toEco')), h('button', { onclick: () => showHelp() }, ic('book'), t('rep.fullRules'))));
  }
  const b = lastReport.before;
  const mine = st.messages.filter((m) => m.country === me.id || m.country === 0);
  const myBattles = st.battles.filter((x) => x.attacker === me.id || x.defender === me.id);
  const lost = myBattles.some((x) => (x.defender === me.id && x.result === 1) || (x.attacker === me.id && x.result === 0));
  const won = myBattles.some((x) => (x.attacker === me.id && x.result === 1) || (x.defender === me.id && x.result === 0));
  const tile = (lbl: string, val: string, d?: number, unit = '') => h('div', { class: 'tile' }, h('div', { class: 'lbl' }, lbl), h('div', { class: 'val' }, val),
    d !== undefined ? h('div', { class: `d ${d > 0 ? 'good' : d < 0 ? 'bad' : 'muted'}` }, d === 0 ? t('ui.noChange') : `${signed(d)}${unit}`) : null);
  const sciUp = me.sciences.map((s, i) => s.level - b.sci[i]).map((d, i) => (d > 0 ? t('rep.sciUp', { name: sciName(i), lvl: me.sciences[i].level }) : '')).filter(Boolean);
  return h('section', { class: 'card paper report', id: 'report' },
    h('div', { class: 'report-head' }, h('div', { class: 'lbl' }, t('rep.commandSecret', { name: me.name })), h('h2', {}, t('rep.title', { y: lastReport.year }))),
    stamp(t('stamp.secret'), 'secret', 'corner'),
    h('div', { class: 'summary' },
      tile(t('w.land'), `${fmt(me.territory)} km²`, me.territory - b.territory, ' km²'),
      tile(t('w.soldiers'), fmt(me.soldiers), me.soldiers - b.soldiers),
      tile(t('w.population'), fmt(eco.population(me)), eco.population(me) - b.pop),
      tile(t('w.money'), fmt(me.money), me.money - b.money, ` ${t('money')}`),
      tile(t('w.grain'), `${fmt(me.grain)} t`, me.grain - b.grain, ' t')),
    myBattles.length ? h('div', { class: 'stack tight' }, h('h3', {}, t('rep.war')),
      (() => {
        const lostKm = myBattles.filter((x) => x.defender === me.id && x.result === 1).reduce((a, x) => a + x.land, 0);
        const wonKm = myBattles.filter((x) => x.attacker === me.id && x.result === 1).reduce((a, x) => a + x.land, 0);
        const net = wonKm - lostKm;
        return h('div', { class: `landsum ${net < 0 ? 'bad' : net > 0 ? 'good' : 'muted'}` }, ic('land', 15),
          t('rep.landBalance', { v: net === 0 ? '0' : signed(net) }), h('span', { class: 'muted' }, t('rep.landDetail', { won: fmt(wonKm), lost: fmt(lostKm) })));
      })(),
      h('div', { class: 'row' }, lost ? stamp(t('w.losses'), 'secret') : null, won ? stamp(t('w.victory'), 'ok') : null),
      ...myBattles.map(battleCard)) : h('p', { class: 'muted' }, t('rep.quiet')),
    sciUp.length ? h('div', { class: 'stack tight' }, h('h3', {}, t('rep.discoveries')), msgList(sciUp.map((s) => ({ text: s, kind: 'good' })))) : null,
    mine.length ? h('details', { class: 'stack tight', open: mine.length <= 6 }, h('summary', {}, t('rep.messages', { n: mine.length })), msgList(mine, lastReport.year)) : null);
}

function battleCard(bt: BattleReport) {
  const st = game!.state, me = game!.me;
  const name = (id: number) => pn(st.countries[id]?.name ?? '?');
  const col = (id: number) => st.countries[id]?.color ?? '#888';
  const iAmAtt = bt.attacker === me.id, involved = iAmAtt || bt.defender === me.id;
  const myWin = involved ? (iAmAtt ? bt.result === 1 : bt.result === 0) : null;
  const resCls = bt.result === 0.5 ? 'draw' : involved ? (myWin ? 'win' : 'lose') : '';
  const resTxt = bt.result === 0.5 ? t('outcome.draw') : involved ? t(myWin ? 'bat.win' : 'bat.loss') : bt.result === 1 ? '1 : 0' : '0 : 1';
  const noFight = bt.rounds === 0;
  const side = (id: number, gen: string, before: number, after: number, right: boolean) => h('div', { class: `side ${right ? 'r' : ''}` },
    h('div', { class: 'nm' }, h('span', { class: 'flag', style: `background:${col(id)};width:16px;height:12px` }), h('span', {}, name(id))),
    h('div', { class: 'gn' }, gen), h('div', { class: 'tr' }, before === 0 && after === 0 ? t('bat.noDefence') : before === after ? t('n.troops', { n: fmt(before) }) : t('bat.troopsChange', { a: fmt(before), b: fmt(after) })));
  // what happened with the land: always stated, also when nothing changed hands
  const attWon = bt.result === 1;
  let landTxt = '', landCls = '', landIco: IconName = 'land';
  if (bt.land) {
    landTxt = iAmAtt ? t('bat.landYouWon', { km: fmt(bt.land) }) : bt.defender === me.id ? t('bat.landYouLost', { km: fmt(bt.land) }) : t('bat.landOther', { name: name(bt.attacker), km: fmt(bt.land) });
    landCls = bt.defender === me.id ? 'bad' : iAmAtt ? 'good' : '';
  } else if (bt.border && bt.result !== 0.5) {
    const w = attWon ? bt.attacker : bt.defender;
    const other = w === bt.attacker ? bt.defender : bt.attacker;
    landTxt = w === me.id ? t('bat.borderMine', { other: name(other) }) : t('bat.borderOther', { w: name(w), other: name(other) });
    landCls = 'muted'; landIco = 'radio';
  } else if (attWon) {
    landTxt = iAmAtt ? t('bat.tooFewMine', { n: fmt(bt.attAfter) }) : t('bat.tooFewOther', { name: name(bt.attacker), n: fmt(bt.attAfter) });
    landCls = 'muted';
  } else if (bt.result === 0.5) {
    landTxt = t('bat.drawLand'); landCls = 'muted';
  }
  return h('div', { class: 'battle' },
    side(bt.attacker, t('bat.attacks', { g: bt.attGeneral }), bt.attBefore, bt.attAfter, false),
    h('div', { class: 'vs' }, ic('army', 18), h('div', { class: `outcome ${resCls}` }, noFight ? t('bat.noFight') : resTxt),
      h('div', { class: 'rounds' }, bt.border ? t('bat.border') : noFight ? t('bat.occupation') : tn('n.rounds', bt.rounds))),
    side(bt.defender, noFight ? t('bat.nobody') : t('bat.defends', { g: bt.defGeneral }), bt.defBefore, bt.defAfter, true),
    landTxt ? h('div', { class: `land ${landCls}` }, ic(bt.destroyed ? 'skull' : landIco, 15), landTxt, bt.destroyed ? t('bat.destroyed') : '') : null,
    bt.log.length ? h('details', {}, h('summary', {}, t('bat.log')),
      h('div', { class: 'battlelog' }, `${t('bat.logHead', { as: bt.attSkill, ds: bt.defSkill, am: fmt2(bt.attMil), dm: fmt2(bt.defMil) })}\n` +
        bt.log.map((r) => t('bat.logLine', { r: r.round, who: t(r.actor === 'att' ? 'bat.att' : 'bat.def'), order: t('order.' + r.order), a: r.att, d: r.def, am: r.attMorale, dm: r.defMorale })).join('\n'))) : null);
}

// ------------------------------------------------------------------ alarm bar
function alertBar(th: Threat) {
  if (th.level < 2) return null;
  const w = th.worst;
  const st = game!.state;
  const title = th.level === 3 ? t('alert.alarm') : t('w.threat');
  const who = w ? t('thr.attitude', { name: st.countries[w.id].name, att: w.att }) + (w.ratio >= 2 ? t('alert.twice') : w.ratio >= 1.2 ? t('alert.bigger') : '') + (w.attackedMe ? t('alert.attacked') : '') : '';
  const rest = th.reasons.filter((r) => !w || !r.startsWith(pn(st.countries[w.id].name)));
  return h('div', { class: `alertbar l${th.level}`, role: 'alert' }, ic('alert', 26),
    h('div', { class: 'txt' }, h('b', {}, title), h('span', {}, [who, ...rest].filter(Boolean).join(' · ') || th.reasons.join(' · '))),
    h('button', { class: 'small', onclick: () => goTab('army') }, t('ui.toArmy')));
}

// ------------------------------------------------------------------ ECONOMY
function tabEco(main: HTMLElement) {
  const me = game!.me;
  const refresh = () => { save(); render(); };
  const act = (r: { ok: boolean; error?: string }, okMsg?: string) => { if (!r.ok) toast((r as any).error, 'bad'); else if (okMsg) toast(okMsg); refresh(); };
  const freeSold = game!.barracks();
  const action = (ico: IconName, color: string, label: string, hint: string, max: number, btn: string, fn: (n: number) => void, initial = max, extra?: [string, () => number], doneText?: string) => {
    const head = (right: Node) => h('div', { class: 'head' }, h('span', { class: `ib ${color}` }, ic(ico, 20)), h('b', {}, label), right);
    if (max <= 0 && doneText) return h('div', { class: 'action done' }, head(stamp(doneText, 'ok', 'sm max')), h('div', { class: 'hint' }, hint));
    const inp = numberInput(Math.max(0, initial), 0, Math.max(0, max)) as HTMLInputElement;
    const sl = slider(Math.max(0, initial), 0, Math.max(0, max), 1, (v) => { inp.value = String(v); });
    inp.oninput = () => { sl.value = inp.value; };
    const setV = (v: number) => { inp.value = String(v); sl.value = String(v); };
    return h('div', { class: 'action' },
      head(h('span', { class: 'tag max' }, t('ui.max', { n: fmt(max) }))),
      h('div', { class: 'hint' }, hint), sl,
      h('div', { class: 'controls' }, inp,
        extra ? h('button', { class: 'chip', title: extra[0], onclick: () => setV(extra[1]()) }, extra[0]) : h('button', { class: 'chip', onclick: () => setV(max) }, t('ui.maxBtn')),
        h('button', { class: 'primary', disabled: max <= 0, onclick: () => fn(Number(inp.value)) }, btn)));
  };
  const sowMax = eco.sowable(me);
  const keep = Math.ceil(sowMax * eco.agri(me));
  const bal = eco.balance(me);
  const popPct = eco.population(me) / Math.max(1, eco.maxPopulation(me)) * 100;
  main.append(h('div', { class: 'grid2' },
    h('div', { class: 'stack' },
      action('sow', 'c-land', t('eco.sow.title'), t('eco.sow.hint', { agri: fmt2(eco.agri(me)), sown: fmt(me.sown) }), sowMax, t('eco.sow.btn'), (n) => act(sowCmd(n), t('eco.sow.done')), sowMax, undefined, me.sown > 0 ? t('eco.done') : t('eco.noResources')),
      action('sell', 'c-grain', t('eco.sell.title'), t('eco.sell.hint', { price: fmt2(eco.fin(me)), keep: fmt(keep) }), me.grain, t('eco.sell.btn'), (n) => act(sellCmd(n), t('eco.sell.done')), Math.max(0, me.grain - keep)),
      action('hire-sci', 'c-sci', t('eco.hireSci.title'), t('eco.hireSci.hint'), eco.maxHire(me, 'sci'), t('ui.hire'), (n) => act(hireCmd('sci', n), t('eco.hireSci.done')), eco.affordableHire(me, 'sci'), [t('eco.afford'), () => eco.affordableHire(me, 'sci')]),
      action('hire-mil', 'c-mil', t('eco.hireSold.title'), t('eco.hireSold.hint'), eco.maxHire(me, 'sold'), t('eco.hireSold.btn'), (n) => act(hireCmd('sold', n), t('eco.hireSold.done')), eco.affordableHire(me, 'sold'), [t('eco.afford'), () => eco.affordableHire(me, 'sold')]),
      h('details', {}, h('summary', {}, t('eco.special')),
        h('div', { class: 'stack' },
          action('sell', 'c-grain', t('eco.buy.title'), t('eco.buy.hint'), eco.maxBuyGrain(me), t('eco.buy.btn'), (n) => act(buyCmd(n)), 0),
          action('hire-sci', 'c-sci', t('eco.fireSci.title'), t('eco.fire.hint'), me.freeSci, t('ui.dismiss'), (n) => act(dismissCmd('sci', n, freeSold)), 0),
          action('hire-mil', 'c-mil', t('eco.fireSold.title'), t('eco.fire.hint'), freeSold, t('ui.dismiss'), (n) => act(dismissCmd('sold', n, freeSold)), 0)))),
    h('div', { class: 'stack' },
      h('div', { class: `card ${bal < 0 ? 'warn' : ''}` }, h('h2', {}, t('eco.treasury'), h('span', { class: `sub ${bal < 0 ? 'bad' : 'good'}` }, `${signed(bal)} ${t('money')}`)),
        h('div', { class: 'kv' },
          h('span', {}, t('eco.halfHarvest')), h('span', { class: 'good' }, `+${fmt(me.sown * eco.agri(me) * eco.fin(me))}`),
          h('span', {}, t('eco.sciWages')), h('span', { class: 'bad' }, `−${fmt(eco.sciWages(me))}`),
          h('span', {}, t('eco.soldWages')), h('span', { class: 'bad' }, `−${fmt(eco.soldWages(me))}`)),
        bal < 0 ? h('p', { class: 'warn hint' }, t('eco.negative')) : null),
      h('div', { class: 'card' }, h('h2', {}, t('eco.manpower'), h('span', { class: 'sub' }, `${fmt(eco.population(me))} / ${fmt(eco.maxPopulation(me))}`)),
        bar(popPct, 'pop', t('eco.popBar')),
        h('div', { class: 'kv' },
          h('span', {}, t('w.peasants')), h('span', {}, fmt(me.peasants)),
          h('span', {}, t('w.scientists')), h('span', {}, fmt(me.scientists), me.freeSci ? h('span', { class: 'tag warn', style: 'margin-left:6px' }, t('eco.idle', { n: fmt(me.freeSci) })) : ''),
          h('span', {}, t('w.soldiers')), h('span', {}, fmt(me.soldiers), h('span', { class: 'muted' }, t('eco.inBarracks', { n: fmt(freeSold) }))),
          h('span', {}, t('eco.growth')), h('span', { class: 'good' }, `+${fmt(eco.expectedGrowth(me))}`)),
        eco.population(me) >= eco.maxPopulation(me) ? h('p', { class: 'warn hint' }, t('eco.popLimit')) : null),
      h('div', { class: 'card' }, h('h2', {}, t('eco.standing')),
        h('label', { class: 'row nowrap' }, h('input', { type: 'checkbox', checked: me.autoSow, onchange: (e: Event) => { cmd({ t: 'auto', autoSow: (e.target as HTMLInputElement).checked }); refresh(); } }), h('span', { class: 'grow' }, t('eco.autoSow')),
          numberInput(me.autoSowPct, 0, 100, (v) => { cmd({ t: 'auto', autoSowPct: Math.max(0, Math.min(100, v | 0)) }); }), '%'),
        h('label', { class: 'row nowrap' }, h('input', { type: 'checkbox', checked: me.virtualMoney, onchange: (e: Event) => { cmd({ t: 'auto', virtualMoney: (e.target as HTMLInputElement).checked }); refresh(); } }), h('span', { class: 'grow' }, t('eco.virtual')))))));
}

// ------------------------------------------------------------------ SCIENCE (research office)
// Short explanation of a science: what it is for, what it gives now and after the next level.
function sciInfo(me: Country, s: number) {
  const now = me.sciences[s].value, next = eco.nextScienceValue(me, s);
  const pop = eco.population(me);
  const km = me.sown || Math.min(me.territory, me.peasants);
  const d2 = (v: number) => fmt2(v);
  let unit = sciUnit(s), effNow = '', effNext = '';
  switch (s) {
    case 0: unit = t('science.u.0'); effNow = t('science.eff.limit', { n: fmt(Math.round(me.territory * now)) }); effNext = fmt(Math.round(me.territory * next)); break;
    case 1: unit = '%'; effNow = t('science.eff.growth', { n: fmt(Math.round(pop * now / 100 + 1)) }); effNext = `+${fmt(Math.round(pop * next / 100 + 1))}`; break;
    case 2: unit = 't/km²'; effNow = t('science.eff.harvest', { km: fmt(km), t: fmt(2 * Math.trunc(km * now)) }); effNext = `${fmt(2 * Math.trunc(km * next))} t`; break;
    case 3: unit = `${t('money')}/t`; effNow = t('science.eff.grain', { t: fmt(me.grain), v: fmt(Math.round(me.grain * now)) }); effNext = `${fmt(Math.round(me.grain * next))} ${t('money')}`; break;
    case 4: unit = t('science.u.4'); effNow = t('science.eff.army', { x: d2(now / 100) }); effNext = `×${d2(next / 100)} (+${Math.round((next / now - 1) * 100)}%)`; break;
    case 5: unit = t('science.u.5'); effNow = t('science.eff.research', { n: fmt(me.scientists), v: fmt(Math.trunc(me.scientists * now)) }); effNext = t('science.perYear', { v: fmt(Math.trunc(me.scientists * next)) }); break;
  }
  return { what: t('science.what.' + s), now: `${d2(now)} ${unit}`, next: `${d2(next)} ${unit}`, effNow, effNext };
}

// 3×3 board: top row = controls (reserve, hiring, bulk orders), two bottom rows = the 6 sciences.
// A science tile shows its state; tapping it opens the full allocation sheet.
function sciEta(me: Country, s: number, pot: number, workers = me.sciences[s].workers) {
  const sc = me.sciences[s];
  const yearly = Math.trunc(workers * pot);
  return yearly > 0 ? Math.max(1, Math.ceil((sc.cost - sc.acc) / yearly)) : Infinity;
}

/** Research progress bar: solid = already collected, pale = this year's gain from the current allocation. */
function sciBar(me: Country, s: number, pot: number) {
  const sc = me.sciences[s];
  const cur = h('div', { class: 'bar-inner' }) as HTMLElement;
  const gain = h('div', { class: 'bar-gain' }) as HTMLElement;
  const el = h('div', { class: 'bar-outer dom sci-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 }, cur, gain) as HTMLElement;
  const set = (workers: number) => {
    const have = Math.min(100, sc.acc / sc.cost * 100);
    const add = Math.min(sc.cost - sc.acc, Math.trunc(workers * pot));     // the same rounding as the yearly research step
    const addPct = Math.max(0, Math.min(100 - have, add / sc.cost * 100));
    cur.style.width = `${have}%`;
    gain.style.width = `${addPct}%`;
    el.classList.toggle('will-finish', add > 0 && sc.acc + add >= sc.cost);
    const txt = t('science.bar.progress', { lvl: sc.level + 1, pct: Math.round(have) }) + (add > 0 ? t('science.bar.gain', { pct: Math.max(1, Math.round(addPct)), add: fmt(add), left: fmt(sc.cost - sc.acc) }) + (sc.acc + add >= sc.cost ? t('science.bar.discovery') : '') : '');
    el.title = txt; el.setAttribute('aria-valuenow', String(Math.round(have))); el.setAttribute('aria-valuetext', txt);
  };
  set(sc.workers);
  return { el, set };
}

function sciSheet(s: number) {
  const me = game!.me;
  const pot = eco.research(me);
  const sc = me.sciences[s];
  let close = () => {};
  const set = (n: number) => { sciSet(s, n); close(); save(); render(); };
  const max = sc.workers + me.freeSci;
  const need1 = eco.scientistsNeeded(me, s, 1), need2 = eco.scientistsNeeded(me, s, 2);
  const pbar = sciBar(me, s, pot);
  const left = h('div', { class: 'left' });
  const eta = h('div', { class: 'eta' });
  const show = (v: number) => {
    pbar.set(v);
    const n = max - v;
    left.className = `left ${n > 0 ? 'warn' : 'good'}`;
    left.textContent = t('science.leftAfter', { n: fmt(n) });
    const y = sciEta(me, s, pot, v);
    eta.textContent = `${fmt(sc.acc)} / ${fmt(sc.cost)} · ` + (isFinite(y) ? (y === 1 ? t('science.eta.thisYear') : t('science.eta.in', { n: y })) : t('science.eta.none'));
  };
  const inp = numberInput(sc.workers, 0, max) as HTMLInputElement;
  const sl = slider(sc.workers, 0, max, 1, (v) => { inp.value = String(v); show(v); });
  inp.oninput = () => { sl.value = inp.value; show(Math.min(max, Math.max(0, Number(inp.value) || 0))); };
  show(sc.workers);
  const body = h('div', { class: 'sci sheet-sci stack', style: `--dom:${SCI_DOM[s]}` },
    h('div', { class: 'r1' }, h('span', { class: 'lvl', title: t('w.level') }, sc.level),
      h('div', { class: 'stack tight', style: 'gap:2px;min-width:0' }, h('div', { class: 'name' }, ic(SCI_ICON[s], 18), h('span', {}, sciName(s))),
        h('div', { class: 'eff' }, (() => { const inf = sciInfo(me, s); return t('science.nowNext', { what: inf.what, now: inf.now, lvl: sc.level + 1, next: inf.next }); })())),
      h('span', { class: 'tag', title: t('science.assigned') }, ic('pop', 14), fmt(sc.workers))),
    pbar.el, eta);
  if (max > 0) {
    body.append(sl,
      h('div', { class: 'r5' }, inp, h('button', { class: 'small primary', onclick: () => set(Number(inp.value)) }, t('ui.set')), left),
      h('div', { class: 'quick' },
        h('button', { class: 'chip ghost', onclick: () => set(0) }, t('ui.zero')),
        h('button', { class: 'chip ghost', onclick: () => set(max) }, t('science.allN', { n: fmt(max) })),
        h('button', { class: 'chip', disabled: need1 > max, title: t('science.need1', { n: fmt(need1) }), onclick: () => set(need1) }, `${t('science.y1')} · ${fmt(need1)}`),
        h('button', { class: 'chip', disabled: need2 > max, title: t('science.need2', { n: fmt(need2) }), onclick: () => set(need2) }, `${t('science.y2')} · ${fmt(need2)}`)));
  } else body.append(h('p', { class: 'hint' }, t('science.noIdle')));
  close = sheet(h('div', { class: 'stack' }, h('h2', {}, t('science.assignTitle')), body));
  setTimeout(() => sl.focus?.(), 0);
}

function tabSci(main: HTMLElement) {
  const me = game!.me;
  const refresh = () => { save(); render(); };
  const pot = eco.research(me);
  const assigned = me.scientists - me.freeSci;
  const state = me.scientists === 0 ? 'none' : me.freeSci > 0 ? '' : 'ok';

  // 1. Rezerwa
  const tReserve = h('div', { class: `tile reserve-tile ${state}` },
    h('div', { class: 'th' }, ic('sci', 16, 'c-sci'), h('span', { class: 'lbl' }, t('science.reserve'))),
    h('div', { class: 'big', 'aria-live': 'polite' }, fmt(me.freeSci)),
    h('div', { class: 'sub' }, me.scientists ? t('science.idleOf', { n: me.freeSci, total: fmt(me.scientists) }) : t('science.none')),
    me.scientists ? bar(assigned / Math.max(1, me.scientists) * 100, 'accent', t('science.assignedPct', { pct: Math.round(assigned / Math.max(1, me.scientists) * 100) })) : null);

  // 2. Hiring
  const aff = eco.affordableHire(me, 'sci');
  const hInp = numberInput(Math.max(0, aff), 0, eco.maxHire(me, 'sci')) as HTMLInputElement;
  const tHire = h('div', { class: 'tile' },
    h('div', { class: 'th' }, ic('hire-sci', 16, 'c-sci'), h('span', { class: 'lbl' }, t('science.hire'))),
    hInp,
    h('button', { class: 'small primary', disabled: aff <= 0, onclick: () => {
      const r = hireCmd('sci', Number(hInp.value));
      if (!r.ok) toast(r.error ?? t('ui.error'), 'bad'); else { toast(t('science.hired')); refresh(); }
    } }, t('ui.hire')),
    h('div', { class: 'sub' }, aff > 0 ? t('science.afford', { n: fmt(aff) }) : t('science.noFunds')));

  // 3. Rozkazy zbiorcze
  const tOrders = h('div', { class: 'tile' },
    h('div', { class: 'th' }, ic('stamp', 16, 'c-accent'), h('span', { class: 'lbl' }, t('science.orders'))),
    h('button', { class: 'small', disabled: !me.scientists, title: t('science.all1Title'), onclick: () => {
      for (let s = 0; s < 6; s++) { const n = eco.scientistsNeeded(me, s, 1); if (n <= me.freeSci + me.sciences[s].workers) sciSet(s, n); } refresh(); } }, t('science.all1')),
    h('button', { class: 'small', disabled: !me.freeSci, title: t('science.evenTitle'), onclick: () => {
      const per = Math.floor(me.freeSci / 6); let rest = me.freeSci - per * 6;
      for (let s = 0; s < 6; s++) sciSet(s, me.sciences[s].workers + per + (rest-- > 0 ? 1 : 0)); refresh(); } }, t('science.even')),
    h('button', { class: 'small ghost', disabled: !assigned, onclick: () => { for (let s = 0; s < 6; s++) sciSet(s, 0); refresh(); } }, t('science.clear')));

  const box = h('div', { class: 'scigrid g3' }, tReserve, tHire, tOrders);
  const updaters: (() => void)[] = [];
  // in-place refresh while a +/- button is held (full render only on release)
  const liveUpdate = () => {
    const as = me.scientists - me.freeSci;
    tReserve.className = `tile reserve-tile ${me.scientists === 0 ? 'none' : me.freeSci > 0 ? '' : 'ok'}`;
    tReserve.querySelector('.big')!.textContent = fmt(me.freeSci);
    const sub = tReserve.querySelector('.sub'); if (sub && me.scientists) sub.textContent = t('science.idleOf', { n: me.freeSci, total: fmt(me.scientists) });
    const bi = tReserve.querySelector<HTMLElement>('.bar-inner'); if (bi) bi.style.width = `${Math.round(as / Math.max(1, me.scientists) * 100)}%`;
    updaters.forEach((u) => u());
  };
  me.sciences.forEach((sc, s) => {
    const pbar = sciBar(me, s, pot);
    const set = (n: number) => { sciSet(s, n); refresh(); };
    const wEl = h('span', { class: 'w', title: t('science.assigned') });
    const etaEl = h('span', { class: 'eta' });
    const b1 = h('button', { class: 'chip y1', onclick: () => set(eco.scientistsNeeded(me, s, 1)) }, t('science.y1')) as HTMLButtonElement;
    const b2 = h('button', { class: 'chip y2', onclick: () => set(eco.scientistsNeeded(me, s, 2)) }, t('science.y2')) as HTMLButtonElement;
    const step = (d: number) => { sciSet(s, me.sciences[s].workers + d); liveUpdate(); };
    const bPlus = holdButton('+', t('science.moreAria', { name: sciName(s) }), (k) => step(k), refresh);
    const bMinus = holdButton('−', t('science.lessAria', { name: sciName(s) }), (k) => step(-k), refresh);
    const bAll = h('button', { class: 'chip all', 'aria-label': t('science.allAria', { name: sciName(s) }), onclick: () => set(me.sciences[s].workers + me.freeSci) }, h('span', { class: 'full' }, t('science.all')), h('span', { class: 'short', 'aria-hidden': true }, t('science.allShort'))) as HTMLButtonElement;
    const b0 = h('button', { class: 'chip', 'aria-label': t('science.zeroAria', { name: sciName(s) }), title: t('science.zeroTitle'), onclick: () => set(0) }, '0') as HTMLButtonElement;
    const tile = h('div', { class: 'tile sci', style: `--dom:${SCI_DOM[s]}` },
      h('button', { class: 'open', 'aria-label': t('science.openAria', { name: sciName(s) }), title: t('science.openTitle', { name: sciName(s), v: fmt2(sc.value), unit: sciUnit(s) }), onclick: () => sciSheet(s) },
        h('span', { class: 'th' }, ic(SCI_ICON[s], 16), h('span', { class: 'lvl', title: t('w.level') }, sc.level)),
        h('span', { class: 'name' }, sciName(s))),
      (() => { const inf = sciInfo(me, s); return h('div', { class: 'info' },
        h('p', { class: 'what' }, inf.what),
        h('div', { class: 'vals' }, h('span', { class: 'now', title: t('science.now') }, inf.now), ic('chevron', 12, 'arr'), h('span', { class: 'nx', title: t('science.afterLevel', { lvl: sc.level + 1 }) }, inf.next)),
        h('div', { class: 'effect' }, h('span', {}, inf.effNow), ' → ', h('b', {}, inf.effNext))); })(),
      pbar.el,
      h('span', { class: 'foot' }, wEl, etaEl),
      h('div', { class: 'ctl' }, b1, b2, bAll, bPlus, bMinus, b0));
    const upd = () => {
      const w = me.sciences[s].workers, avail = w + me.freeSci;
      const n1 = eco.scientistsNeeded(me, s, 1), n2 = eco.scientistsNeeded(me, s, 2);
      const yrs = sciEta(me, s, pot);
      pbar.set(w);
      tile.classList.toggle('idle', !w); tile.classList.toggle('busy', !!w);
      wEl.textContent = ''; wEl.append(ic('pop', 12), fmt(w));
      etaEl.className = `eta ${yrs === 1 ? 'good' : ''}`;
      etaEl.textContent = isFinite(yrs) ? (yrs === 1 ? t('science.thisYear') : tn('n.years', yrs)) : '-';
      b1.disabled = n1 > avail; b1.title = t('science.set1', { n: fmt(n1) }) + (n1 > avail ? t('science.tooFew') : ''); b1.classList.toggle('on', w > 0 && w === n1);
      b2.disabled = n2 > avail; b2.title = t('science.set2', { n: fmt(n2) }) + (n2 > avail ? t('science.tooFew') : ''); b2.classList.toggle('on', w > 0 && w === n2 && n2 !== n1);
      bPlus.disabled = me.freeSci <= 0; bMinus.disabled = w <= 0; b0.disabled = w <= 0;
      bAll.disabled = me.freeSci <= 0; bAll.title = me.freeSci > 0 ? t('science.allTitle', { n: fmt(me.freeSci), total: fmt(avail) }) : t('science.noIdleShort');
      bAll.classList.toggle('on', w > 0 && w === me.scientists);
    };
    upd(); updaters.push(upd);
    box.append(tile);
  });
  main.append(box,
    h('p', { class: 'hint' }, me.scientists ? t('science.hint', { pot: fmt2(pot) }) : t('science.hintNone')));
}

/** Button that steps once on tap and repeats (accelerating) while held; `done` runs once on release. */
function holdButton(label: string, aria: string, onStep: (k: number) => void, done: () => void) {
  const b = h('button', { class: 'chip', 'aria-label': aria }, label) as HTMLButtonElement;
  let timer = 0, n = 0, active = false;
  const stop = () => { if (!active) return; active = false; clearTimeout(timer); done(); };
  const tick = () => { n++; onStep(n < 10 ? 1 : n < 30 ? 5 : 25); if (b.disabled) return stop(); timer = window.setTimeout(tick, n < 10 ? 110 : 70); };
  b.addEventListener('pointerdown', (e) => { if (b.disabled || e.button > 0) return; e.preventDefault(); active = true; n = 0; onStep(1); timer = window.setTimeout(tick, 420); b.setPointerCapture?.(e.pointerId); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, stop);
  b.addEventListener('click', (e) => { if ((e as MouseEvent).detail === 0 && !b.disabled) { onStep(1); done(); } });   // keyboard
  b.addEventListener('contextmenu', (e) => e.preventDefault());
  return b;
}

// ------------------------------------------------------------------ ARMY (front command)
function frontsList(th: Threat) {
  const st = game!.state;
  const ids = [...th.per.keys()].sort((a, b) => th.per.get(b)!.level - th.per.get(a)!.level || th.per.get(a)!.att - th.per.get(b)!.att);
  if (!ids.length) return h('p', { class: 'hint' }, t('army.noNeighbours'));
  return h('div', { class: 'fronts' }, ...ids.map((id) => {
    const n = th.per.get(id)!, c = st.countries[id];
    return h('div', { class: `front l${n.level}` }, h('span', { class: 'flag', style: `background:${c.color}` }), h('span', { class: 'nm' }, pn(c.name)), threatTag(n.level),
      h('div', { class: 'meta' }, attWidget(n.att), h('span', {}, `${fmt(c.territory)} km²`), n.attackedMe ? h('span', { class: 'bad' }, t('army.attackedYou')) : null, n.grew ? h('span', { class: 'warn' }, t('army.growing')) : null));
  }));
}

// Battle forecast: many simulations of the turn on copies of the state (computer moves are random), run in the background in batches.
const FORECAST_SAMPLES = 200;
function forecastBox(gid: number) {
  const pctEl = h('b', { class: 'fc-pct' }, '…');
  const bar3 = h('div', { class: 'fc-bar', 'aria-hidden': true }, h('i', { class: 'w' }), h('i', { class: 'd' }), h('i', { class: 'l' }));
  const det = h('div', { class: 'fc-det' });
  const note = h('div', { class: 'fc-note' });
  const el = h('div', { class: 'forecast', 'aria-live': 'polite' },
    h('div', { class: 'row between nowrap' }, h('span', { class: 'lbl' }, t('fc.chance')), pctEl), bar3, det, note) as HTMLElement;
  let job = 0, timer = 0;
  const paint = (f: AttackForecast, done: boolean) => {
    const w = Math.round(f.win * 100), l = Math.round(f.lose * 100), d = Math.max(0, 100 - w - l);
    pctEl.textContent = f.samples ? `${done ? '' : '~'}${w}%` : '-';
    el.className = `forecast ${w >= 75 ? 'good' : w >= 45 ? 'warn' : 'bad'} ${done ? '' : 'busy'}`;
    const [bw, bd, bl] = Array.from(bar3.children) as HTMLElement[];
    bw.style.width = `${w}%`; bd.style.width = `${d}%`; bl.style.width = `${l}%`;
    bw.title = t('fc.win', { p: w }); bd.title = t('fc.drawTitle', { p: d }); bl.title = t('fc.lose', { p: l });
    det.textContent = '';
    const parts: HTMLElement[] = [
      h('span', { class: 'good' }, t('fc.win', { p: w })), h('span', { class: 'muted' }, t('fc.draw', { p: d })), h('span', { class: 'bad' }, t('fc.lose', { p: l }))];
    if (f.win > 0) parts.push(h('span', {}, t('fc.gain', { range: f.landMin === f.landMax ? fmt(f.landMin) : `${fmt(f.landMin)}–${fmt(f.landMax)}`, avg: fmt(Math.round(f.landAvg)) })));
    parts.push(h('span', {}, t('fc.losses', { n: fmt(Math.round(f.lossAvg)) })));
    if (f.counter > 0.05) parts.push(h('span', { class: 'warn' }, t('fc.counter', { p: Math.round(f.counter * 100) })));
    det.append(...parts);
    note.textContent = done ? t('fc.note', { n: f.samples }) : t('fc.busy', { a: f.samples, b: FORECAST_SAMPLES });
  };
  const update = (army: number) => {
    clearTimeout(timer);
    const my = ++job;
    if (army <= 0) { pctEl.textContent = '-'; det.textContent = ''; note.textContent = t('fc.empty'); el.className = 'forecast'; return; }
    // computed on the server: it needs the whole game, which the browser does not have
    el.className = 'forecast busy';
    note.textContent = t('fc.busy', { a: 0, b: FORECAST_SAMPLES });
    timer = window.setTimeout(async () => {
      try {
        await flush();                                            // the server must know the current order first
        const f = await api.forecast(gameId, gid, army);
        if (my !== job || !el.isConnected) return;                // stale (slider moved / re-render)
        paint(f, true);
      } catch (e) {
        if (my !== job || !el.isConnected) return;
        pctEl.textContent = '-'; det.textContent = ''; el.className = 'forecast'; note.textContent = errMsg(e);
      }
    }, 300);
  };
  return { el, update };
}

function tabArmy(main: HTMLElement, th: Threat) {
  const st = game!.state, me = game!.me;
  const gens = generalsOf(st, me.id);
  const nbs = game!.neighbours(me.id);
  const refresh = () => { save(); render(); };
  const barracks = game!.barracks();
  const hasDef = gens.some((g) => g.order === 'defence');
  const noDef = !hasDef && gens.length > 0 && me.soldiers > 0;
  const counter = (ico: IconName, cls: string, lbl: string, v: string) => h('div', { class: 'counter' }, h('span', { class: 'lbl' }, lbl), h('span', { class: `v ${cls}` }, ic(ico, 18), v));
  const summary = h('div', { class: `card ${noDef ? 'alert' : ''}` },
    h('h2', {}, t('army.status'), h('span', { class: 'sub' }, tn('n.soldiers', me.soldiers))),
    h('div', { class: 'counters' },
      counter('hire-mil', 'c-pop', t('army.barracks'), fmt(barracks)),
      counter('attack', 'c-mil', t('army.attacking'), fmt(game!.attackTotal())),
      counter('military', 'c-accent', t('sciShort.4'), fmt2(me.sciences[4].value))),
    noDef ? h('p', { class: 'bad row nowrap' }, ic('alert', 18), t('army.noDefLong')) : null,
    me.soldiers === 0 ? h('div', { class: 'row' }, h('span', { class: 'hint grow' }, t('army.noSoldiers')), h('button', { class: 'chip', onclick: () => goTab('eco') }, ic('hire-mil', 15), t('army.recruitInEco'))) : null);
  const fronts = h('div', { class: 'card' }, h('h2', {}, t('army.fronts'), h('span', { class: 'sub' }, tn('n.borders', nbs.length))), frontsList(th));
  const list = h('div', { class: 'stack' });
  const initial = (n: string) => n.trim().split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
  for (const g of gens) {
    const stat = (v: Node | number | string, l: string, cls = '') => h('span', { class: cls }, h('b', {}, v), h('i', {}, l));
    const orderBtn = (o: Order) => h('button', { class: `chip ${g.order === o ? `on ${o}` : ''}`, 'aria-pressed': g.order === o, onclick: () => { const e = orderCmd(g.id, o); if (e) toast(e, 'bad'); refresh(); } }, ic(ORDER_ICON[o], 15), orderName(o));
    const card = h('div', { class: `gen ${g.order === 'attack' ? 'active attack' : g.order === 'defence' ? 'active' : ''}` },
      h('div', { class: 'who' },
        h('span', { class: 'avatar', style: `background:${me.color}` }, initial(g.name)),
        h('div', { class: 'grow' }, h('b', {}, g.name), h('div', { class: 'lbl' }, g.order === 'attack' ? t('army.genLineAtt', { age: g.age, order: orderName(g.order), name: st.countries[g.target]?.name ?? '?' }) : t('army.genLine', { age: g.age, order: orderName(g.order) }))),
        h('button', { class: 'small ghost', title: t('ui.dismiss'), 'aria-label': t('army.fireAria', { name: g.name }), onclick: () => { if (confirm(t('army.fireConfirm', { name: g.name }))) { fireCmd(g.id); refresh(); } } }, ic('close', 16))),
      h('div', { class: 'stats' },
        stat(g.skill, t('army.st.skill')), stat(g.speed, t('army.st.speed')), stat(g.wit, t('army.st.wit')), stat(g.morale, t('army.st.morale'), g.morale < 50 ? 'bad' : ''),
        stat(g.age >= 60 ? ic('alert', 16, 'c-mil') : ic('check', 16, 'c-land'), g.age >= 60 ? t('army.old') : t('army.healthy'))),
      h('div', { class: 'orders' }, h('span', { class: 'lbl' }, t('w.order')), orderBtn('study'), orderBtn('train'), orderBtn('rest'), orderBtn('defence')),
      nbs.length ? h('div', { class: 'orders' }, h('span', { class: 'lbl' }, t('army.attackOn')),
        ...nbs.map((k) => {
          const lvl = th.per.get(k)?.level ?? 0;
          return h('button', { class: `chip ${g.order === 'attack' && g.target === k ? 'on attack' : ''}`, 'aria-pressed': g.order === 'attack' && g.target === k, title: t('army.threatTitle', { l: THREAT_LABEL[lvl as ThreatLevel] }),
            onclick: () => { const e = orderCmd(g.id, 'attack', k, g.order === 'attack' ? g.army : Math.floor(game!.barracks() / 2)); if (e) toast(e, 'bad'); refresh(); } },
            ic('attack', 15), pn(st.countries[k].name));
        })) : null);
    if (g.order === 'attack') {
      const max = barracks + g.army;
      const tgt = st.countries[g.target];
      const lbl = h('div', { class: 'hint' });
      const fc = forecastBox(g.id);
      const upd = (n: number) => { lbl.textContent = t('army.gainHint', { km: fmt(landGain(g.speed, n)), total: fmt(tgt.territory), name: tgt.name }); fc.update(n); };
      const inp = numberInput(g.army, 0, max) as HTMLInputElement;
      const sl = slider(g.army, 0, max, 1, (v) => { inp.value = String(v); upd(v); });
      inp.oninput = () => { sl.value = inp.value; upd(Number(inp.value)); };
      const apply = (n: number) => { orderCmd(g.id, 'attack', g.target, n); refresh(); };
      upd(g.army);
      card.append(h('div', { class: 'army' },
        h('div', { class: 'row between' }, h('span', { class: 'lbl' }, t('army.plan', { name: tgt.name })), h('span', { class: 'tag' }, t('ui.max', { n: fmt(max) }))), sl,
        h('div', { class: 'row' }, inp, h('button', { class: 'small primary', onclick: () => apply(Number(inp.value)) }, t('ui.set')),
          h('button', { class: 'small', title: t('army.killTitle'), onclick: () => apply(Math.min(max, game!.soldiersToTake(g.id, g.target, 0))) }, ic('skull', 15), t('army.kill')),
          h('button', { class: 'small', title: t('army.minTitle'), onclick: () => apply(Math.min(max, game!.soldiersToTake(g.id, g.target, 1))) }, t('army.min'))), lbl, fc.el));
    }
    list.append(card);
  }
  if (!gens.length) list.append(h('div', { class: 'card flat' }, h('div', { class: 'row nowrap' }, ic('general', 28, 'c-accent'), h('p', {}, t('army.noGens')))));
  if (gens.length > 1) list.append(h('div', { class: 'row' }, h('button', { class: 'small ghost', onclick: () => { for (const g of gens) if (g.order !== 'defence') orderCmd(g.id, 'rest'); refresh(); } }, ic('rest', 15), t('army.allRest'))));

  // hiring
  const p = { age: 20, skill: 1, wit: 5, speed: 1, name: '' };
  const costEl = h('b', { class: 'big' });
  const upd = () => {
    const c = generalCost(st, p.age, p.skill, p.wit, p.speed);
    const have = eco.spendable(me);
    costEl.textContent = c > have ? t('army.costShort', { c: fmt(c), miss: fmt(c - have) }) : `${fmt(c)} ${t('money')}`;
    costEl.className = `big ${c > have ? 'bad' : 'good'}`;
  };
  const param = (label: string, key: 'age' | 'skill' | 'wit' | 'speed', min: number, max: number, hint: string) => {
    const val = h('b', { class: 'big' }, String(p[key]));
    return h('div', { class: 'opt' }, h('label', { class: 'row between' }, h('span', {}, label), val), slider(p[key], min, max, 1, (v) => { p[key] = v; val.textContent = String(v); upd(); }), h('div', { class: 'hint' }, hint));
  };
  const nameInp = h('input', { type: 'text', placeholder: t('army.namePh'), maxlength: 20 }) as HTMLInputElement;
  const err = tx(game!.canHire());
  const hire = h('details', { open: gens.length === 0 }, h('summary', {}, t('army.hireTitle', { n: gens.length, max: st.maxGenerals })),
    h('div', { class: 'stack' },
      h('div', { class: 'lbl' }, t('army.candidate')),
      param(t('w.age'), 'age', 15, 60, t('army.ageHint')),
      param(t('w.skill'), 'skill', 1, 30, t('army.skillHint')),
      param(t('w.wit'), 'wit', 2, 5, t('army.witHint')),
      param(t('w.speed'), 'speed', 1, 20, t('army.speedHint')),
      nameInp,
      h('div', { class: 'row between' }, h('span', { class: 'lbl' }, t('army.cost')), costEl),
      h('div', { class: 'hint' }, t(me.virtualMoney ? 'army.haveVirtual' : 'army.have', { n: fmt(eco.spendable(me)) })),
      err ? h('p', { class: 'bad' }, err) : null,
      h('button', { class: 'primary', disabled: !!err, onclick: () => {
        const e = hireGenCmd({ ...p, name: nameInp.value });
        if (e) toast(e, 'bad'); else toast(t('army.hired'));
        refresh();
      } }, ic('general'), t('ui.hire'))));
  main.append(h('div', { class: 'grid2' }, h('div', { class: 'stack' }, summary, list), h('div', { class: 'stack' }, fronts, h('div', { class: 'card' }, hire))));
  upd();
}

// ------------------------------------------------------------------ "Research" module (home screen)
function researchModule() {
  const me = game!.me;
  const pot = eco.research(me);
  const soon = me.sciences.filter((_, s) => sciEta(me, s, pot) === 1).length;
  const sub = me.scientists === 0 ? h('span', { class: 'tag muted' }, t('science.none'))
    : me.freeSci > 0 ? h('span', { class: 'tag warn' }, ic('sci', 13), tn('n.idle', me.freeSci))
      : h('span', { class: 'tag' }, ic('sci', 13), t('res.atWork', { n: fmt(me.scientists) }));
  const rows = me.sciences.map((sc, s) => {
    const yrs = sciEta(me, s, pot);
    return h('button', { class: `rs-row ${sc.workers ? '' : 'idle'}`, style: `--dom:${SCI_DOM[s]}`, title: t('res.rowTitle', { name: sciName(s), lvl: sc.level, n: fmt(sc.workers) }),
      'aria-label': t('res.rowAria', { name: sciName(s), lvl: sc.level }), onclick: () => goTab('sci') },
      ic(SCI_ICON[s], 15, 'ico'), h('span', { class: 'nm' }, t('sciShort.' + s)), h('span', { class: 'lv' }, sc.level),
      sciBar(me, s, pot).el,
      h('span', { class: `eta ${yrs === 1 ? 'good' : ''}` }, isFinite(yrs) ? (yrs === 1 ? t('science.thisYear') : tn('n.years', yrs)) : '-'));
  });
  return h('section', { class: 'card research-mod', 'aria-label': t('res.title') },
    h('div', { class: 'rs-head' }, h('h2', {}, t('res.title')), sub,
      soon ? h('span', { class: 'tag good' }, t('res.soon', { n: soon })) : null,
      h('button', { class: 'chip', onclick: () => goTab(me.scientists ? 'sci' : 'eco') }, me.scientists ? t('res.toSci') : t('ui.hire'), ic('chevron', 14))),
    h('div', { class: 'rs-rows' }, ...rows));
}

// ------------------------------------------------------------------ "Army and command" module (home screen)
function armyModule(th: Threat) {
  const st = game!.state, me = game!.me;
  const gens = generalsOf(st, me.id);
  const barracks = game!.barracks(), inAttack = game!.attackTotal();
  const defG = gens.find((g) => g.order === 'defence');
  const noDef = gens.length > 0 && !defG && me.soldiers > 0;
  const cnt = (ico: IconName, cls: string, lbl: string, v: string, title: string) => h('div', { class: 'am-c', title }, h('span', { class: 'lbl' }, lbl), h('b', { class: cls }, ic(ico, 15), v));
  const genRow = (g: typeof gens[number]) => {
    const tgt = g.order === 'attack' ? st.countries[g.target] : null;
    return h('button', { class: `am-gen ${g.order}`, onclick: () => goTab('army'), title: t('am.genTitle', { name: g.name, skill: g.skill, speed: g.speed, wit: g.wit, morale: g.morale, age: g.age }),
      'aria-label': tgt ? t('am.genAriaAtt', { name: g.name, order: orderName(g.order), target: tgt.name }) : t('am.genAria', { name: g.name, order: orderName(g.order) }) },
      h('span', { class: 'av', style: `background:${me.color}` }, g.name.trim().split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase()),
      h('span', { class: 'nm' }, g.name),
      h('span', { class: `ord ${g.order}` }, ic(ORDER_ICON[g.order], 14), tgt ? `${orderName(g.order)}: ${pn(tgt.name)}` : orderName(g.order)),
      h('span', { class: 'st' }, tgt ? t('n.troops', { n: fmt(g.army) }) : t('am.skill', { n: g.skill })),
      h('span', { class: `mo ${g.morale < 50 ? 'bad' : ''}`, title: t('army.st.morale') }, `${g.morale}`));
  };
  const lvl = th.level;
  return h('section', { class: `card army-mod ${noDef ? 'alert' : ''}`, 'aria-label': t('am.title') },
    h('div', { class: 'rs-head' }, h('h2', {}, t('am.title')),
      lvl >= 2 ? threatTag(lvl) : null,
      h('span', { class: 'tag' }, ic('general', 13), tn('n.commanders', gens.length)),
      h('button', { class: 'chip', onclick: () => goTab('army') }, t('ui.toArmy'), ic('chevron', 14))),
    h('div', { class: 'am-counters' },
      cnt('hire-mil', 'c-pop', t('w.soldiers'), fmt(me.soldiers), t('am.t.soldiers')),
      cnt('defence', 'c-land', t('army.barracks'), fmt(barracks), t('am.t.barracks')),
      cnt('attack', 'c-mil', t('army.attacking'), fmt(inAttack), t('am.t.attack')),
      cnt('military', 'c-accent', t('sciShort.4'), fmt2(me.sciences[4].value), t('am.t.mil'))),
    gens.length ? h('div', { class: 'am-gens' }, ...gens.map(genRow))
      : h('p', { class: 'hint' }, me.soldiers ? t('am.noGens') : t('am.nothing')),
    noDef ? h('p', { class: 'bad row nowrap am-warn' }, ic('alert', 16), t('am.noDef'))
      : defG ? h('p', { class: 'hint am-warn' }, ic('defence', 14), t('am.defBy', { name: defG.name, speed: defG.speed })) : null);
}

// ------------------------------------------------------------------ WORLD (wywiad)
function tabWorld(main: HTMLElement, th: Threat) {
  const st = game!.state, me = game!.me;
  const nbs = game!.neighbours(me.id);
  const showAll = st.settings.difficulty === 0;
  const others = st.countries.filter((c): c is Country => !!c && c.alive && c.id !== me.id);
  others.sort((a, b) => Number(nbs.includes(b.id)) - Number(nbs.includes(a.id)) || b.territory - a.territory);
  const trend = (d: number) => (d ? h('span', { class: `trend ${d > 0 ? 'good' : 'bad'}` }, signed(d)) : '');
  const unknown = () => h('span', { class: 'muted', title: t('world.unknown') }, '-');
  const row = (c: Country) => {
    const vis = c.id === me.id || nbs.includes(c.id) || showAll;
    const lvl = th.per.get(c.id)?.level;
    return h('tr', { class: `${selCountry === c.id ? 'sel' : ''} clickable`, onclick: () => { selCountry = c.id; render(); } },
      h('td', {}, h('span', { class: 'cell' }, c.id === me.id ? ic('flag', 15, 'c-accent') : h('span', { class: 'swatch', style: `background:${c.color}` }), h('span', {}, pn(c.name)))),
      h('td', { class: 'num' }, vis ? fmt(c.territory) : unknown(), vis ? trend(c.territory - c.prevTerritory) : ''),
      h('td', { class: 'num hide-sm' }, vis ? fmt(eco.population(c)) : unknown(), vis ? trend(eco.population(c) - c.prevPop) : ''),
      h('td', {}, c.id !== me.id && (nbs.includes(c.id) || showAll) ? attWidget(c.attitude[me.id] ?? 100) : ''),
      h('td', {}, lvl !== undefined ? threatTag(lvl) : ''));
  };
  const all = [me, ...others];
  // first 5 rows (you + 4 most relevant); a selected country further down stays visible
  let shown = intelAll ? all : all.slice(0, INTEL_ROWS);
  if (!intelAll && selCountry && !shown.some((c) => c.id === selCountry)) { const sc = all.find((c) => c.id === selCountry); if (sc) shown = [...shown, sc]; }
  const hidden = all.length - shown.length;
  const alive = st.countries.filter((c) => c && c.alive).length;
  const mv = makeMap(game!, { showAll, legend: true, grid: true, frame: true, threat: threatIds(th), title: t('world.mapTitle', { n: alive }), onPick: (cid) => { selCountry = cid; render(); } });
  if (selCountry) mv.draw(selCountry);
  const total = st.map.w * st.map.h;
  const share = me.territory / total * 100;
  const detail = selCountry && selCountry !== me.id && st.countries[selCountry]?.alive ? (() => {
    const c = st.countries[selCountry];
    const known = nbs.includes(c.id) || showAll;
    const lvl = th.per.get(c.id)?.level;
    return h('div', { class: 'card brief' }, h('h2', {}, t('world.file', { name: c.name }), h('span', { class: 'sub' }, known ? `${fmt(c.territory)} km²` : '')),
      !known ? stamp(t('stamp.secret'), 'secret', 'corner') : null,
      known ? h('div', { class: 'kv' },
        h('span', {}, t('w.population')), h('span', {}, fmt(eco.population(c))),
        h('span', {}, t('world.attitudeToYou')), h('span', {}, attWidget(c.attitude[me.id] ?? 100)),
        lvl !== undefined ? h('span', {}, t('w.threat')) : '', lvl !== undefined ? h('span', {}, threatTag(lvl)) : '',
        h('span', {}, t('w.destroyed')), h('span', {}, c.destroyed),
        showAll ? h('span', {}, t('world.character')) : '', showAll ? h('span', {}, aiType(c.aiType)) : '',
        h('span', {}, t('world.border')), h('span', {}, nbs.includes(c.id) ? t('ui.yesL') : t('ui.noL'))) : h('p', { class: 'muted' }, t('world.noData')),
      nbs.includes(c.id) ? h('div', { class: 'row' }, h('button', { class: 'small', onclick: () => goTab('army') }, ic('attack', 15), t('world.attackOrders'))) : null);
  })() : null;
  const intel = h('div', { class: 'card intel' }, h('h2', {}, t('world.intel'), h('span', { class: 'sub' }, t('world.intelSub'))),
        h('div', { class: 'scroll-x' }, h('table', { class: 'ctab' },
          h('thead', {}, h('tr', {}, h('th', {}, t('w.country')), h('th', { class: 'num' }, 'km²'), h('th', { class: 'num hide-sm' }, t('w.population')), h('th', {}, t('world.attitude')), h('th', {}, t('w.threat')))),
          h('tbody', {}, ...shown.map(row)))),
        hidden > 0 || intelAll ? h('button', { class: 'chip more', 'aria-expanded': intelAll, onclick: () => { intelAll = !intelAll; render(); } },
          intelAll ? t('world.collapse') : t('world.showAll', { n: fmt(hidden) }), ic('chevron', 14, intelAll ? 'up' : 'down')) : null);
  main.append(h('div', { class: 'layout home world' },
    h('div', { class: 'mapcol stack' }, alertBar(th), mv.wrap,
      h('div', { class: 'card flat' }, h('div', { class: 'kv' },
        h('span', {}, t('world.onMap')), h('span', {}, t('world.of', { a: alive, b: st.settings.nCountries })),
        h('span', {}, t('world.share')), h('span', {}, `${share.toFixed(1)} %`)), bar(share, 'land')),
      detail),
    h('div', { class: 'stack infocol' }, playersCard(), reportSection(), researchModule(), armyModule(th),
      DEBUG && serverDebug && players.length <= 1 ? debugPanel(game!, () => { const r = cmd({ t: 'debug', country: game!.me, generals: generalsOf(game!.state, game!.me.id) }); render(); toast(r.ok ? t('dbg.applied') : (r.error ?? ''), r.ok ? '' : 'bad'); }) : null),
    h('div', { class: 'stack intelcol' }, intel)));
}

function showHelp() {
  sheet(h('div', { html: helpHtml(getLang()) }), true);
}
function showAbout() {
  sheet(h('div', {}, h('div', { html: aboutHtml(getLang()) }),
    h('p', { class: 'muted' }, h('button', { type: 'button', class: 'linkish', onclick: () => showPrivacy() }, t('ui.privacy')))), true);
}
function showPrivacy() {
  sheet(h('div', { html: privacyHtml(getLang()) }), true);
}

// ------------------------------------------------------------------ podsumowanie partii (koniec gry)
type ChartKey = 'territory' | 'pop' | 'peasants' | 'soldiers' | 'scientists' | 'harvest' | 'grain' | 'money' | `sci${0 | 1 | 2 | 3 | 4 | 5}`;
const chartParams = (): { key: ChartKey; label: string; unit: string }[] => [
  { key: 'territory', label: t('w.territory'), unit: 'km²' },
  { key: 'pop', label: t('w.population'), unit: t('w.ppl') },
  { key: 'peasants', label: t('w.peasants'), unit: t('w.ppl') },
  { key: 'soldiers', label: t('w.soldiers'), unit: t('w.ppl') },
  { key: 'scientists', label: t('w.scientists'), unit: t('w.ppl') },
  { key: 'harvest', label: t('chart.harvest'), unit: 't' },
  { key: 'grain', label: t('chart.grain'), unit: 't' },
  { key: 'money', label: t('chart.money'), unit: t('money') },
  ...[0, 1, 2, 3, 4, 5].map((i) => ({ key: `sci${i}` as ChartKey, label: t('chart.level', { name: t('sciShort.' + i).toLowerCase() }), unit: t('chart.lvlUnit') })),
];

function endScreen() {
  document.body.className = '';
  const st = game!.state, me = game!.me;
  app.innerHTML = '';
  const out = !st.over && !me.alive;   // eliminated, the game goes on without me
  const won = st.over && st.winner === me.id;
  const draw = st.over && st.winner === -1;
  const title = won ? t('w.victory') : draw ? t('end.stalemate') : t('end.defeat');
  const deadYear = chronicleOf(st).countries[me.id]?.destroyedYear || st.year;
  const text = out ? t('end.out', { y: deadYear }) : won ? t('end.won', { y: st.year }) : st.winner > 0 && st.winner !== me.id && me.alive
    ? t('end.otherWon', { name: st.countries[st.winner].name }) : draw ? t('end.draw') : t('end.lost', { y: deadYear });
  const ch = chronicleOf(st);
  const mine = ch.countries[me.id];
  const hist = st.stats[me.id] ?? [];
  const lastYear = hist.length ? hist[hist.length - 1].year : st.year - 1;
  const yearsPlayed = mine.destroyedYear || lastYear;
  const sciSum = me.sciences.reduce((a, x) => a + x.level, 0);
  const bestLevels = hist.length ? hist[hist.length - 1].sci : me.sciences.map((x) => x.level);
  const totalHarvest = hist.reduce((a, p) => a + (p.harvest ?? 0), 0) || mine.harvest;
  const fought = mine.battlesWon + mine.battlesLost + mine.battlesDrawn;
  const nickOf = new Map(players.map((pl) => [pl.country, pl.nick]));
  const tile = (lbl: string, v: string | number, sub = '', cls = '') => h('div', { class: 'counter' }, h('span', { class: 'lbl' }, lbl), h('span', { class: `v ${cls}` }, String(v)), sub ? h('span', { class: 'sub' }, sub) : null);

  // --- headline
  const head = h('section', { class: `card brief end-head ${won ? '' : 'lost'}` },
    h('div', { class: 'row' }, h('span', { class: 'bigico' }, ic(won ? 'trophy' : draw ? 'flag' : 'skull', 52)),
      h('div', { class: 'grow' }, h('div', { class: 'lbl' }, t('end.lbl', { name: me.name, y: st.year })), h('h1', {}, title), h('p', {}, text)),
      won ? h('div', { class: 'scorebox' }, h('div', { class: 'lbl' }, t('end.score')), h('div', { class: 'score' }, fmt(score(st, me.id)))) : null),
    stamp(won ? t('end.stampWon') : draw ? t('end.stampDraw') : t('end.stampLost'), won ? 'ok' : draw ? 'order' : 'secret', 'corner'),
    won ? h('p', { class: 'hint' }, `${t('end.formula', { n: st.settings.nCountries, d: me.destroyed, y: st.year, s: sciSum })}${st.saves ? t('end.formulaSaves', { v: st.saves }) : ''}.`) : null);

  // --- my balance
  const balance = h('section', { class: 'card' }, h('h2', {}, t('end.balance')),
    h('div', { class: 'counters endc' },
      tile(t('end.years'), yearsPlayed, mine.destroyedYear ? t('end.destroyedIn', { y: mine.destroyedYear }) : t('end.toEnd')),
      tile(t('end.landEnd'), `${fmt(me.territory)} km²`, t('end.peakLand', { km: fmt(mine.peakTerritory), y: mine.peakTerritoryYear || '-' }), 'c-land'),
      tile(t('end.peakPop'), fmt(mine.peakPop), mine.peakPopYear ? t('w.yearN', { y: mine.peakPopYear }) : ''),
      tile(t('end.peakArmy'), fmt(mine.peakSoldiers), mine.peakSoldiersYear ? t('w.yearN', { y: mine.peakSoldiersYear }) : '', 'c-mil'),
      tile(t('end.harvest'), `${fmt(totalHarvest)} t`, t('end.harvestSub')),
      tile(t('end.sciSum'), bestLevels.reduce((a, x) => a + x, 0), bestLevels.join(' · '), 'c-sci'),
      tile(t('w.battles'), fought, t('end.battles', { w: mine.battlesWon, l: mine.battlesLost, d: mine.battlesDrawn })),
      tile(t('w.battleRate'), fought ? `${Math.round(mine.battlesWon / fought * 100)}%` : '-', t('end.attDef', { a: mine.attacks, d: mine.defences })),
      tile(t('end.landWon'), `${fmt(mine.landWon)} km²`, t('end.landLost', { km: fmt(mine.landLost) }), 'c-land'),
      tile(t('end.ownLosses'), fmt(mine.soldiersLost), t('end.enemies', { n: fmt(mine.enemiesKilled) }), 'c-mil'),
      tile(t('w.destroyed'), me.destroyed),
      tile(t('end.biggest'), mine.biggestBattle ? fmt(mine.biggestBattle) : '-', mine.biggestBattle ? t('end.biggestSub', { y: mine.biggestBattleYear }) : t('end.noBattles'))));

  // --- development charts (like the classic "development graphs": parameter + which countries)
  const chart = makeChart();
  let param: ChartKey = 'territory';
  let filter: 'all' | 'alive' | 'nb' | 'humans' = 'all';
  const nb = new Set(me.alive ? game!.neighbours(me.id) : []);
  const allYears = Array.from(new Set(st.stats.flatMap((r) => (r ?? []).map((p) => p.year)))).sort((x, y) => x - y);
  const valueOf = (p: StatPoint, k: ChartKey): number | null => {
    if (k.startsWith('sci')) return p.sci?.[Number(k.slice(3))] ?? null;
    const v = (p as unknown as Record<string, number | undefined>)[k];
    return v == null ? null : v;
  };
  const paint = () => {
    const meta = chartParams().find((x) => x.key === param)!;
    const series: Series[] = [];
    for (const c of st.countries) {
      if (!c) continue;
      const r = ch.countries[c.id];
      if (filter === 'alive' && !c.alive) continue;
      if (filter === 'nb' && c.id !== me.id && !nb.has(c.id)) continue;
      if (filter === 'humans' && !c.human && c.id !== me.id) continue;
      const byYear = new Map((st.stats[c.id] ?? []).map((p) => [p.year, p]));
      const values = allYears.map((y) => {
        if (r.destroyedYear && y > r.destroyedYear) return null;
        const p = byYear.get(y);
        return p ? valueOf(p, param) : null;
      });
      series.push({ id: c.id, name: pn(c.name) + (nickOf.has(c.id) ? ` (${nickOf.get(c.id)})` : ''), color: c.color, values, me: c.id === me.id, dead: r.destroyedYear || undefined });
    }
    chart.set(series, allYears, meta.unit);
    legend.innerHTML = '';
    for (const s of [...series].sort((a, b) => Number(!!b.me) - Number(!!a.me))) legend.append(h('span', { class: `lg ${s.me ? 'me' : ''} ${s.dead ? 'dead' : ''}` }, h('i', { style: `background:${s.color}` }), s.name));
  };
  const sel = h('select', { 'aria-label': t('chart.param'), onchange: (e: Event) => { param = (e.target as HTMLSelectElement).value as ChartKey; paint(); } },
    ...chartParams().map((x) => h('option', { value: x.key }, x.label))) as HTMLSelectElement;
  const filt = h('div', { class: 'seg' }, ...([['all', t('chart.all')], ['alive', t('chart.alive')], ['nb', t('chart.nb')], ['humans', t('w.players')]] as const)
    .filter(([k]) => (k !== 'nb' || nb.size) && (k !== 'humans' || players.length > 1))
    .map(([k, l]) => h('button', { class: filter === k ? 'on' : '', 'aria-pressed': String(filter === k), onclick: (e: Event) => {
      filter = k; for (const b of (e.currentTarget as HTMLElement).parentElement!.children) { b.classList.toggle('on', b === e.currentTarget); b.setAttribute('aria-pressed', String(b === e.currentTarget)); } paint();
    } }, l)));
  const legend = h('div', { class: 'chart-legend' });
  const charts = h('section', { class: 'card' }, h('h2', {}, t('chart.title')),
    h('div', { class: 'row chart-ctl' }, sel, filt), chart.el, legend,
    allYears.length < 2 ? h('p', { class: 'hint' }, t('chart.tooFew')) : null);

  // --- final table of all countries
  const rows = st.countries.filter((c): c is Country => !!c).map((c) => ({ c, r: ch.countries[c.id] }));
  rows.sort((x, y) => Number(y.c.alive) - Number(x.c.alive) || y.c.territory - x.c.territory || y.r.destroyedYear - x.r.destroyedYear || y.r.peakTerritory - x.r.peakTerritory);
  const table = h('section', { class: 'card' }, h('h2', {}, t('end.table')),
    h('div', { class: 'tablewrap' }, h('table', { class: 'ctab endtab' },
      h('thead', {}, h('tr', {}, h('th', { class: 'num' }, '#'), h('th', {}, t('w.country')), h('th', {}, t('end.fate')), h('th', { class: 'num' }, 'km²'), h('th', { class: 'num' }, t('end.maxKm')),
        h('th', { class: 'num' }, t('end.battlesH')), h('th', { class: 'num' }, t('end.landH')), h('th', { class: 'num' }, t('w.losses')), h('th', { class: 'num' }, t('end.destroyedH')), h('th', { class: 'num' }, t('end.sciH')))),
      h('tbody', {}, ...rows.map(({ c, r }, i) => {
        const fate = c.alive ? (st.winner === c.id ? t('end.winner') : t('end.survived')) : `${t('end.fateDestroyed', { y: r.destroyedYear || '?' })}${r.destroyedBy ? ` – ${pn(st.countries[r.destroyedBy]?.name ?? '?')}` : ''}`;
        const last = (st.stats[c.id] ?? []).filter((p) => p.sci).pop();
        const sci = (last?.sci ?? c.sciences.map((x) => x.level)).reduce((a, x) => a + x, 0);
        return h('tr', { class: `${c.id === me.id ? 'me' : ''} ${c.alive ? '' : 'dead'}` },
          h('td', { class: 'num' }, i + 1),
          h('td', {}, h('span', { class: 'flag', style: `background:${c.color}` }), ' ', pn(c.name), nickOf.has(c.id) ? h('span', { class: 'muted' }, ` · ${nickOf.get(c.id)}`) : c.human ? null : h('span', { class: 'muted' }, t('end.computer'))),
          h('td', {}, fate),
          h('td', { class: 'num' }, fmt(c.territory)), h('td', { class: 'num' }, fmt(r.peakTerritory)),
          h('td', { class: 'num' }, `${r.battlesWon}/${r.battlesLost}/${r.battlesDrawn}`),
          h('td', { class: 'num' }, `+${fmt(r.landWon)} / −${fmt(r.landLost)}`),
          h('td', { class: 'num' }, fmt(r.soldiersLost)), h('td', { class: 'num' }, c.destroyed), h('td', { class: 'num' }, sci));
      })))));

  // --- chronicle of key events
  const evs = [...ch.events].sort((x, y) => x.year - y.year);
  const nm = (id?: number) => (id ? st.countries[id]?.name ?? '?' : '');
  const chron = h('section', { class: 'card' }, h('h2', {}, t('end.chronicle')),
    evs.length ? h('ol', { class: 'chron' }, ...evs.map((e) => h('li', { class: e.a === me.id || e.b === me.id ? 'me' : '' },
      h('span', { class: 'yr' }, t('w.yearN', { y: e.year })),
      h('span', {}, e.kind === 'destroyed' ? (e.b ? t('end.fallBy', { a: nm(e.a), b: nm(e.b) }) : t('end.fall', { a: nm(e.a) }))
        : e.kind === 'bigBattle' ? t('end.bigBattle', { a: nm(e.a), b: nm(e.b), n: fmt(e.n ?? 0) }) : ''))))
      : h('p', { class: 'hint' }, t('end.chronEmpty')));

  const mv = makeMap(game!, { showAll: true, grid: true, frame: true, title: t('end.mapTitle', { y: st.year }) });
  const actions = h('div', { class: 'row' }, h('button', { class: 'primary xl', onclick: () => { closeGame(); lobby(); } }, ic('go'), t('ui.myGames')),
    h('button', { onclick: () => { closeGame(); startScreen(); } }, ic('world'), t('ui.newGame')),
    out ? h('button', { class: 'ghost', onclick: async () => { if (!confirm(t('end.leaveConfirm'))) return; try { await api.leave(gameId); } catch (e) { toast(errMsg(e), 'bad'); } closeGame(); lobby(); } }, t('ui.leave')) : null);
  app.append(h('main', { class: 'game summary' },
    head,
    h('div', { class: 'sum-grid' }, h('div', { class: 'stack' }, balance, charts), h('div', { class: 'stack' }, h('div', { class: 'mapbox' }, mv.wrap), chron)),
    table, actions));
  paint();
}

// ------------------------------------------------------------------ konto: logowanie / rejestracja
function authScreen(note = '') {
  // invitation-only registration: the code comes from a link …/#zaproszenie=<code> or is pasted by hand
  // (read before closeGame(), which clears the address hash)
  const linkCode = /^#zaproszenie=([A-Za-z0-9_-]{16,64})$/.exec(location.hash)?.[1] ?? '';
  document.body.className = '';
  closeGame();
  app.innerHTML = '';
  let mode: 'login' | 'register' = 'login';
  const nick = h('input', { type: 'text', autocomplete: 'username', maxlength: 20, required: true, id: 'a-nick', name: 'nick', autocapitalize: 'off', spellcheck: false }) as HTMLInputElement;
  const pass = h('input', { type: 'password', autocomplete: 'current-password', maxlength: 200, required: true, id: 'a-pass', name: 'password' }) as HTMLInputElement;
  const pass2 = h('input', { type: 'password', autocomplete: 'new-password', maxlength: 200, id: 'a-pass2', name: 'password2' }) as HTMLInputElement;
  const msg = h('p', { class: 'bad', role: 'alert' }, note);
  const rowPass2 = h('div', { class: 'opt', hidden: true }, h('label', { for: 'a-pass2' }, t('auth.pass2')), pass2);
  let inviteOnly = !!linkCode;
  const code = h('input', { type: 'text', autocomplete: 'off', maxlength: 64, id: 'a-code', name: 'code', autocapitalize: 'off', spellcheck: false, value: linkCode }) as HTMLInputElement;
  const rowCode = h('div', { class: 'opt', hidden: true }, h('label', { for: 'a-code' }, t('auth.code')), code);
  const submit = h('button', { class: 'primary xl', type: 'submit' }, ic('go'), t('auth.login')) as HTMLButtonElement;
  const sw = h('button', { type: 'button', class: 'ghost' }, t('auth.toRegister')) as HTMLButtonElement;
  const title = h('h2', {}, t('auth.title.login'));
  const LOGIN_HINT = t('auth.hint.login');
  const hint = h('p', { class: 'hint' }, LOGIN_HINT);
  const setMode = (m: typeof mode) => {
    mode = m; msg.textContent = '';
    title.textContent = m === 'login' ? t('auth.title.login') : t('auth.title.register');
    submit.lastChild!.textContent = m === 'login' ? t('auth.login') : t('auth.register');
    sw.textContent = m === 'login' ? t('auth.toRegister') : t('auth.toLogin');
    rowPass2.hidden = m === 'login';
    rowCode.hidden = m === 'login' || !inviteOnly;
    pass.autocomplete = m === 'login' ? 'current-password' : 'new-password';
    hint.textContent = m === 'login' ? LOGIN_HINT
      : (inviteOnly ? t('auth.hint.invite') : '') + t('auth.hint.register');
  };
  sw.onclick = () => setMode(mode === 'login' ? 'register' : 'login');
  const form = h('form', { class: 'card stack auth', novalidate: true },
    title, hint,
    h('div', { class: 'opt' }, h('label', { for: 'a-nick' }, t('auth.nick')), nick),
    h('div', { class: 'opt' }, h('label', { for: 'a-pass' }, t('auth.pass')), pass),
    rowPass2, rowCode, msg,
    h('div', { class: 'row' }, submit, sw),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'ghost small', onclick: () => showAbout() }, t('auth.about')), h('button', { type: 'button', class: 'ghost small', onclick: () => showPrivacy() }, t('ui.privacy')), langButton())) as HTMLFormElement;
  form.onsubmit = async (e) => {
    e.preventDefault();
    msg.textContent = '';
    if (mode === 'register' && pass.value !== pass2.value) { msg.textContent = t('auth.mismatch'); return; }
    submit.disabled = true;
    try {
      const r = mode === 'login' ? await api.login(nick.value.trim(), pass.value) : await api.register(nick.value.trim(), pass.value, code.value.trim());
      if (linkCode) history.replaceState(null, '', location.pathname);
      myNick = r.nick;
      const m = await api.me(); prefsCache = m.prefs ?? {};
      toast(t(mode === 'login' ? 'auth.welcome' : 'auth.created', { nick: r.nick }));
      lobby();
    } catch (err) { msg.textContent = errMsg(err); submit.disabled = false; }
  };
  app.append(h('div', { class: 'start' },
    h('div', { class: 'hero' }, h('div', { class: 'lbl' }, t('auth.heroLbl')), h('h1', {}, 'Commander'),
      h('p', {}, t('auth.heroText')),
      stamp(t('stamp.secret'), 'secret', 'corner')),
    form));
  if (linkCode) setMode('register');
  api.config().then((cfg) => { inviteOnly = cfg.registration === 'invite'; if (mode === 'register') setMode(mode); }).catch(() => { /* keep defaults */ });
  setTimeout(() => nick.focus(), 0);
}
async function logout() {
  await flush().catch(() => { /* ignore */ });
  try { await api.logout(); } catch { /* ignore */ }
  myNick = ''; prefsCache = {};
  authScreen();
}

// ------------------------------------------------------------------ lobby: moje partie i zaproszenia
function topBar(active: 'lobby' | 'profile' | 'new') {
  return h('header', { class: 'top lobby-top' },
    h('div', { class: 'brand' }, ic('star', 18, 'c-accent'), h('span', { class: 'name' }, 'Commander')),
    h('nav', { class: 'lobby-nav', 'aria-label': t('lobby.navAria') },
      h('button', { class: active === 'lobby' ? 'on' : '', onclick: () => lobby() }, ic('flag', 16), t('ui.myGames')),
      h('button', { class: active === 'profile' ? 'on' : '', onclick: () => profileScreen() }, ic('trophy', 16), t('ui.profile')),
      h('button', { class: active === 'new' ? 'on primary' : 'primary', onclick: () => startScreen() }, ic('world', 16), t('ui.newGame'))),
    h('div', { class: 'hright' }, langButton(),
      h('button', { class: 'small ghost', 'aria-label': t('ui.about'), title: t('ui.about'), onclick: () => showAbout() }, ic('book', 14), h('span', { class: 'txt' }, t('ui.about'))),
      h('span', { class: 'tag nick' }, ic('general', 13), myNick),
      h('button', { class: 'small ghost', 'aria-label': t('ui.logout'), title: t('ui.logout'), onclick: () => logout() }, ic('go', 14), h('span', { class: 'txt' }, t('ui.logout')))));
}
async function lobby() {
  document.body.className = '';
  closeGame();
  app.innerHTML = '';
  const main = h('main', { class: 'game lobby' }, h('p', { class: 'hint' }, t('ui.loading')));
  app.append(topBar('lobby'), main);
  let games: GameListItem[] = [], invites: Invite[] = [];
  try { [games, invites] = await Promise.all([api.games(), api.invites()]); }
  catch (e) { if (e instanceof ApiError && e.code === 401) return authScreen(); main.innerHTML = ''; main.append(h('p', { class: 'bad' }, errMsg(e))); return; }
  main.innerHTML = '';
  const running = games.filter((g) => g.status === 'running'), ended = games.filter((g) => g.status !== 'running');
  if (invites.length) main.append(h('section', { class: 'card invites' }, h('h2', {}, t('lobby.invites'), h('span', { class: 'tag warn' }, invites.length)),
    ...invites.map((i) => h('div', { class: 'gl-row' },
      ic('flag', 18, 'c-accent'),
      h('div', { class: 'grow' }, h('b', {}, t('lobby.invitesYou', { nick: i.from })),
        h('div', { class: 'hint' }, t('lobby.inviteInfo', { y: i.year, n: i.n, size: i.size, players: i.players.map((x) => `${x.nick} (${pn(x.countryName ?? '')})`).join(', ') }))),
      h('button', { class: 'primary small', onclick: () => joinScreen(i) }, t('ui.pickCountry')),
      h('button', { class: 'small ghost', onclick: async () => { try { await api.decline(i.id); toast(t('lobby.declined')); lobby(); } catch (e) { toast(errMsg(e), 'bad'); } } }, t('lobby.decline'))))));
  const row = (g: GameListItem) => {
    const multi = g.players.length > 1;
    const state = g.status === 'abandoned' ? t('outcome.left') : g.over ? (g.won ? t('outcome.won') : g.winner === -1 ? t('outcome.draw') : t('lobby.st.over')) : !g.country.alive ? t('lobby.st.destroyed')
      : g.ready ? (g.waiting.length ? t('lobby.st.waiting', { who: g.waiting.join(', ') }) : t('lobby.st.computing')) : t('lobby.st.yourMove');
    const cls = g.status === 'running' && g.country.alive && !g.ready ? 'yours' : '';
    return h('button', { class: `gl-row game-row ${cls}`, onclick: () => openGame(g.id), 'aria-label': t('lobby.rowAria', { id: g.id, name: g.country.name, y: g.year }) },
      h('span', { class: 'flag', style: `background:${g.country.color}` }),
      h('div', { class: 'grow' },
        h('b', {}, pn(g.country.name), h('span', { class: 'muted' }, t('lobby.rowSub', { y: g.year, km: fmt(g.country.territory) }))),
        h('div', { class: 'hint' }, t('lobby.rowInfo', { n: g.n, size: g.size }) + (multi ? t('lobby.rowPlayers', { players: g.players.map((x) => x.you ? t('ui.you') : x.nick).join(', ') }) : t('lobby.vsComputer')))),
      multi ? h('span', { class: 'tag' }, ic('general', 13), g.players.length) : null,
      h('span', { class: `tag ${cls ? 'good' : g.over && g.won ? 'good' : ''}` }, state),
      ic('chevron', 16, 'chev'));
  };
  main.append(h('section', { class: 'card' }, h('h2', {}, t('lobby.running'), h('span', { class: 'sub' }, `${running.length}`)),
    running.length ? h('div', { class: 'gl' }, ...running.map(row)) : h('p', { class: 'hint' }, t('lobby.empty')),
    h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => startScreen() }, ic('world'), t('ui.newGame')))));
  if (ended.length) main.append(h('details', { class: 'card' }, h('summary', {}, t('lobby.ended', { n: ended.length })), h('div', { class: 'gl' }, ...ended.map(row))));
}

/** Accepting an invitation: pick a free (computer) country on the map. */
async function joinScreen(inv: Invite) {
  let st: GameState;
  try { st = (await api.invite1(inv.id)).state; } catch (e) { toast(errMsg(e), 'bad'); return lobby(); }
  app.innerHTML = '';
  const g = new Game(st, 0);
  let chosen = 0;
  const info = h('div', { class: 'card flat brief' }, h('p', { class: 'hint' }, t('join.hint')));
  const ok = h('button', { class: 'primary xl', disabled: true, onclick: async () => {
    ok.disabled = true;
    try { const r = await api.accept(inv.id, chosen); toast(t('join.joined')); await openGame(r.game); } catch (e) { toast(errMsg(e), 'bad'); ok.disabled = false; }
  } }, ic('flag'), t('join.btn')) as HTMLButtonElement;
  const taken = new Map(inv.players.map((x) => [x.country, x.nick]));
  const mv = makeMap(g, { showAll: true, legend: false, grid: true, frame: true, title: t('join.mapTitle', { nick: inv.from, y: st.year }), onPick: (cid) => {
    const c = st.countries[cid];
    info.innerHTML = '';
    if (!c?.alive || c.human) { chosen = 0; ok.disabled = true; info.append(h('p', { class: 'bad' }, taken.has(cid) ? t('join.takenBy', { name: c?.name ?? t('join.thisCountry'), nick: taken.get(cid) ?? '' }) : t('join.unavailable', { name: c?.name ?? t('join.thisCountry') }))); mv.draw(cid); return; }
    chosen = cid; ok.disabled = false;
    const nb = g.map.neighbourList(cid).length;
    info.append(h('div', { class: 'row' }, h('span', { class: 'flag', style: `background:${c.color}` }), h('b', { class: 'big' }, pn(c.name).toUpperCase()),
      h('span', { class: 'tag' }, `${fmt(c.territory)} km²`), h('span', { class: 'tag' }, tn('n.neighbours', nb)),
      h('span', { class: 'tag' }, t('n.troops', { n: fmt(c.soldiers) })), h('span', { class: 'tag' }, t('n.sciShort', { n: fmt(c.scientists) }))),
      h('p', { class: 'hint' }, t('join.takeover', { y: st.year })));
    ok.textContent = ''; ok.append(ic('flag'), t('join.as', { name: c.name }));
    mv.draw(cid);
  } });
  app.append(h('div', { class: 'start' },
    h('div', { class: 'stack tight' }, h('div', { class: 'lbl' }, t('join.from', { nick: inv.from })), h('h2', {}, t('ui.pickCountry'))),
    mv.wrap, info, h('div', { class: 'row' }, ok, h('button', { class: 'ghost', onclick: () => lobby() }, t('ui.back')))));
}

/** Players of the open game and their readiness (only shown in multiplayer). */
function playersCard() {
  if (players.length <= 1) return h('span', { id: 'pstrip', hidden: true });
  return h('section', { class: 'card players-card', id: 'pstrip', 'aria-label': t('players.aria') },
    h('div', { class: 'rs-head' }, h('h2', {}, t('w.players')), h('span', { class: 'sub' }, t('players.sub')),
      h('button', { class: 'chip', onclick: () => inviteSheet() }, ic('flag', 14), t('players.invite'))),
    h('div', { class: 'pl-rows' }, ...players.map((pl) => h('div', { class: `pl-row ${pl.alive ? '' : 'dead'}` },
      h('span', { class: 'flag', style: `background:${pl.color}` }),
      h('b', {}, pl.you ? t('players.you', { nick: pl.nick }) : pl.nick), h('span', { class: 'muted' }, pn(pl.countryName ?? '')),
      h('span', { class: `tag ${!pl.alive ? 'muted' : pl.ready ? 'good' : 'warn'}` }, !pl.alive ? t('players.defeated') : pl.ready ? t('players.ready') : t('players.busy'))))));
}
function inviteSheet() {
  const inp = h('input', { type: 'text', placeholder: t('invite.ph'), maxlength: 20, autocapitalize: 'off', spellcheck: false, id: 'inv-nick' }) as HTMLInputElement;
  const msg = h('p', { class: 'hint' }, t('invite.hint'));
  let close = () => {};
  const send = h('button', { class: 'primary', onclick: async () => {
    const n = inp.value.trim(); if (!n) return;
    send.disabled = true;
    try { const r = await api.invite(gameId, n); toast(t('invite.sent', { nick: r.nick })); close(); }
    catch (e) { msg.className = 'bad'; msg.textContent = errMsg(e); send.disabled = false; }
  } }, ic('flag'), t('invite.send')) as HTMLButtonElement;
  inp.onkeydown = (e) => { if (e.key === 'Enter') send.click(); };
  close = sheet(h('div', { class: 'stack' }, h('h2', {}, t('invite.title')), h('div', { class: 'opt' }, h('label', { for: 'inv-nick' }, t('auth.nick')), inp), msg, h('div', { class: 'row' }, send)));
  setTimeout(() => inp.focus(), 0);
}

// ------------------------------------------------------------------ player profile and statistics across games
async function profileScreen(nick?: string) {
  document.body.className = '';
  closeGame();
  app.innerHTML = '';
  const main = h('main', { class: 'game lobby' }, h('p', { class: 'hint' }, t('ui.loading')));
  app.append(topBar('profile'), main);
  let pr: Profile;
  try { pr = await api.profile(nick); } catch (e) { if (e instanceof ApiError && e.code === 401) return authScreen(); main.innerHTML = ''; main.append(h('p', { class: 'bad' }, errMsg(e))); return; }
  main.innerHTML = '';
  const k = (lbl: string, v: string | number, cls = '', title = '') => h('div', { class: 'counter', title }, h('span', { class: 'lbl' }, lbl), h('span', { class: `v ${cls}` }, String(v)));
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const since = new Date(pr.since).toLocaleDateString(t('fmt.locale'));
  const search = h('input', { type: 'text', placeholder: t('prof.searchPh'), maxlength: 20, autocapitalize: 'off', spellcheck: false }) as HTMLInputElement;
  search.onkeydown = (e) => { if (e.key === 'Enter' && search.value.trim()) profileScreen(search.value.trim()); };
  const bw = pr.battlesWon + pr.battlesLost;
  main.append(
    h('section', { class: 'card brief profile-head' },
      h('div', { class: 'row' }, h('span', { class: 'avatar big' }, pr.nick.slice(0, 2).toUpperCase()),
        h('div', { class: 'grow' }, h('h2', {}, pr.nick), h('div', { class: 'hint' }, t('prof.since', { since, n: pr.active }))),
        nick && nick.toLowerCase() !== myNick.toLowerCase() ? h('button', { class: 'small ghost', onclick: () => profileScreen() }, t('prof.mine')) : null),
      stamp(rankOf(pr), 'order', 'corner')),
    h('section', { class: 'card' }, h('h2', {}, t('prof.career')),
      h('div', { class: 'counters six' },
        k(t('prof.played'), pr.finished, '', t('prof.playedTitle')),
        k(t('prof.wins'), pr.won, 'c-land'), k(t('prof.losses'), pr.lost, 'c-mil'), k(t('prof.draws'), pr.draw),
        k(t('prof.rate'), pr.finished ? pct(pr.winRate) : '-', pr.winRate >= 0.5 ? 'c-land' : ''),
        k(t('prof.best'), pr.bestScore ? fmt(pr.bestScore) : '-', 'c-accent', t('prof.bestTitle')))),
    h('div', { class: 'grid2' },
      h('section', { class: 'card' }, h('h2', {}, t('prof.war')),
        h('div', { class: 'kv' },
          h('span', {}, t('prof.battles')), h('span', {}, `${fmt(pr.battlesWon)} / ${fmt(pr.battlesLost)}`),
          h('span', {}, t('w.battleRate')), h('span', {}, bw ? pct(pr.battlesWon / bw) : '-'),
          h('span', {}, t('prof.landWon')), h('span', { class: 'good' }, `${fmt(pr.landWon)} km²`),
          h('span', {}, t('prof.landLost')), h('span', { class: 'bad' }, `${fmt(pr.landLost)} km²`),
          h('span', {}, t('w.destroyed')), h('span', {}, fmt(pr.destroyed)))),
      h('section', { class: 'card' }, h('h2', {}, t('prof.records')),
        h('div', { class: 'kv' },
          h('span', {}, t('prof.fastest')), h('span', {}, pr.fastestWin ? t('w.yearN', { y: pr.fastestWin }) : '-'),
          h('span', {}, t('prof.avgYear')), h('span', {}, pr.avgWinYear ? t('w.yearN', { y: Math.round(pr.avgWinYear) }) : '-'),
          h('span', {}, t('prof.multi')), h('span', {}, fmt(pr.multiplayer)),
          h('span', {}, t('prof.allGames')), h('span', {}, fmt(pr.gamesJoined)))),
      h('section', { class: 'card' }, h('h2', {}, t('prof.bySize')),
        Object.keys(pr.bySize).length ? h('table', { class: 'ctab' }, h('thead', {}, h('tr', {}, h('th', {}, t('prof.countries')), h('th', { class: 'num' }, t('prof.games')), h('th', { class: 'num' }, t('prof.won')), h('th', { class: 'num' }, t('prof.rate')))),
          h('tbody', {}, ...Object.entries(pr.bySize).sort((a, b) => Number(a[0]) - Number(b[0])).map(([n, v]) =>
            h('tr', {}, h('td', {}, n), h('td', { class: 'num' }, v.games), h('td', { class: 'num' }, v.won), h('td', { class: 'num' }, pct(v.won / v.games))))))
          : h('p', { class: 'hint' }, t('prof.noFinished'))),
      h('section', { class: 'card' }, h('h2', {}, t('prof.recent')),
        pr.recent.length ? h('div', { class: 'gl' }, ...pr.recent.map((r) => h('div', { class: 'gl-row' },
          h('span', { class: `tag ${r.outcome === 'won' ? 'good' : r.outcome === 'draw' ? '' : 'bad'}` }, t('outcome.' + r.outcome)),
          h('div', { class: 'grow' }, h('b', {}, pn(r.country)), h('div', { class: 'hint' }, t('prof.recentInfo', { y: r.year, km: fmt(r.territory), n: r.n }) + (r.humans > 1 ? t('prof.humans', { n: r.humans }) : ''))),
          r.score ? h('span', { class: 'tag' }, t('prof.pts', { n: fmt(r.score) })) : null)))
          : h('p', { class: 'hint' }, t('prof.recentEmpty')))),
    h('section', { class: 'card flat' }, h('h2', {}, t('prof.other')), h('div', { class: 'row' }, search, h('button', { onclick: () => search.value.trim() && profileScreen(search.value.trim()) }, t('prof.show')))),
    !nick || nick.toLowerCase() === myNick.toLowerCase()
      ? h('section', { class: 'card flat danger-zone' }, h('h2', {}, t('del.title')), h('p', { class: 'hint' }, t('del.lead')),
        h('div', { class: 'row' }, h('button', { class: 'small danger', onclick: () => deleteAccountSheet(pr.nick) }, ic('alert', 15), t('del.button'))))
      : '');
}
/** Account deletion: confirmed by typing the nick. */
function deleteAccountSheet(nick: string) {
  const input = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, maxlength: 20, 'aria-label': t('del.typeNick', { nick }) }) as HTMLInputElement;
  const err = h('p', { class: 'bad', hidden: true });
  const go = h('button', { class: 'danger', disabled: true, onclick: async () => {
    go.disabled = true;
    try {
      await api.deleteAccount(input.value);
      close(); myNick = ''; prefsCache = {}; authScreen(); toast(t('del.done'));
    } catch (e) { err.textContent = errMsg(e); err.hidden = false; go.disabled = false; }
  } }, ic('alert', 16), t('del.confirm')) as HTMLButtonElement;
  input.oninput = () => { go.disabled = input.value.trim().toLowerCase() !== nick.toLowerCase(); };
  const close = sheet(h('div', { class: 'stack' },
    h('h2', {}, t('del.title')),
    h('p', {}, t('del.what')),
    h('label', { class: 'stack' }, h('span', {}, t('del.typeNick', { nick })), input),
    err, h('div', { class: 'row' }, go)));
  setTimeout(() => input.focus(), 50);
}
function rankOf(p: Profile) {
  const pts = p.won * 3 + p.draw + Math.floor(p.battlesWon / 10) + p.destroyed;
  return t('rank.' + (pts >= 60 ? 5 : pts >= 30 ? 4 : pts >= 15 ? 3 : pts >= 6 ? 2 : pts >= 2 ? 1 : 0));
}

// ------------------------------------------------------------------ menu (hamburger in the header)
function menuButton() {
  const wrap = h('div', { class: 'menu' });
  const item = (icon: IconName, label: string, onclick: () => unknown, cls = '') =>
    h('button', { role: 'menuitem', class: cls, onclick }, ic(icon), label);
  const other: Lang = getLang() === 'pl' ? 'en' : 'pl';
  const panel = h('div', { class: 'menu-panel', role: 'menu', hidden: true },
    h('div', { class: 'lbl' }, t('menu.game')),
    h('div', { class: 'menu-row' },
      item('save', t('menu.save'), async () => { close(); await flush(); toast(t('menu.saved')); }),
      item('flag', t('menu.inviteShort'), () => { close(); inviteSheet(); })),
    item('book', t('menu.rules'), () => { close(); showHelp(); }),
    item('close', t('ui.leave'), async () => {
      close();
      if (!confirm(players.length > 1 ? t('menu.leaveMulti') : t('menu.leaveSolo'))) return;
      try { await flush(); await api.leave(gameId); toast(t('menu.left')); } catch (e) { toast(errMsg(e), 'bad'); }
      closeGame(); lobby();
    }, 'danger'),
    h('div', { class: 'lbl' }, t('menu.account', { nick: myNick })),
    item('menu', t('ui.myGames'), () => { close(); closeGame(); lobby(); }),
    item('trophy', t('menu.profile'), () => { close(); closeGame(); profileScreen(); }),
    installButton(),
    h('div', { class: 'menu-foot' },
      h('button', { role: 'menuitem', class: 'small', onclick: () => { close(); showAbout(); } }, ic('star', 14), t('ui.about')),
      h('button', { role: 'menuitem', class: 'small lang', lang: other, 'aria-label': t('lang.switch'), title: t('lang.switch'),
        onclick: async () => { close(); await flush().catch(() => { /* reload anyway */ }); switchLang(); } },
        h('span', { class: getLang() === 'pl' ? 'on' : '' }, 'PL'), h('span', { class: getLang() === 'en' ? 'on' : '' }, 'EN')),
      h('button', { role: 'menuitem', class: 'small', onclick: async () => { close(); await logout(); } }, ic('go', 14), t('menu.logoutShort'))),
    h('p', { class: 'hint hide-sm' }, t('menu.keys'))) as HTMLElement;
  const btn = h('button', { class: 'burger', 'aria-label': t('menu.aria'), 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: t('menu.title'),
    onclick: (e: Event) => { e.stopPropagation(); panel.hidden ? open() : close(); } }, ic('menu', 20)) as HTMLButtonElement;
  const outside = (e: Event) => { if (!wrap.contains(e.target as Node)) close(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { close(); btn.focus(); } };
  function open() { panel.hidden = false; btn.setAttribute('aria-expanded', 'true'); document.addEventListener('click', outside); document.addEventListener('keydown', esc); (panel.querySelector('button:not([hidden])') as HTMLElement | null)?.focus(); }
  function close() { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', outside); document.removeEventListener('keydown', esc); }
  wrap.append(btn, panel);
  return wrap;
}

// ------------------------------------------------------------------ PWA install + keyboard
let installPrompt: any = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; document.querySelectorAll<HTMLElement>('.install').forEach((b) => { b.hidden = false; }); });
function installButton() {
  return h('button', { class: 'install', hidden: !installPrompt, onclick: async () => { if (!installPrompt) return; installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; render(); } }, ic('install'), t('menu.install'));
}
document.addEventListener('keydown', (e) => {
  if (!game || game.state.over || !gameId || document.querySelector('.overlay')) return;
  const el = e.target as HTMLElement;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA')) return;
  const map: Record<string, Tab> = { '1': 'world', '2': 'eco', '3': 'sci', '4': 'army' };
  if (map[e.key]) goTab(map[e.key]);
  else if (e.key === 'Enter' && e.ctrlKey) nextTurn();
});

// ------------------------------------------------------------------ boot
let serverDebug = false;   // the test panel (?debug) is shown only when the server allows it
async function boot() {
  if (DEBUG) { try { serverDebug = !!(await api.config()).debug; } catch { serverDebug = false; } }
  try {
    const m = await api.me();
    myNick = m.nick; prefsCache = m.prefs ?? {};
    const hash = /^#g(\d+)$/.exec(location.hash);
    if (hash) await openGame(Number(hash[1])); else lobby();
  } catch (e) {
    if (e instanceof ApiError && e.code === 401) authScreen();
    else authScreen(errMsg(e));
  }
}
void boot();
(window as any).__commander = { get game() { return game; }, get gameId() { return gameId; }, cmd, flush, reloadGame };
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('sw', e)); });
}
