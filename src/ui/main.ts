// Main UI: login, lobby, profile, game screen (map + panels), turn report. All data lives on the server (see server/main.ts).
// Kierunek wizualny „Sztab operacyjny” – patrz UI_PLAN.md. Mapa jest kotwicą, karty to meldunki.
import './style.css';
import { Game, eco, generalCost, generalsOf, landGain, score, defaultSettings } from '../engine';
import type { Country, GameSettings, GameState, Order, BattleReport, AttackForecast, StatPoint } from '../engine';
import { chronicleOf } from '../engine';
import { makeChart, type Series } from './charts';
import { ORDERS } from '../engine/dimdata';
import { DEFAULT_COUNTRY, STANDARD_MAPS } from '../engine/data';
import { makeMap } from './mapview';
import { HELP_HTML } from './help';
import { aboutHtml } from './about';
import { icon, type IconName } from './icons';
import { threatLevel, THREAT_LABEL, type Threat, type ThreatLevel } from './threat';
import { DEBUG, debugPanel } from './debug';
import { applyCommand, type Command } from '../engine/commands';
import { api, ApiError, type GameListItem, type PlayerView, type Profile, type Invite } from './api';

const YEAR_LAST = 119;
const app = document.getElementById('app')!;
let game: Game | null = null;
let gameId = 0;            // server id of the open game
let rev = 0;               // server revision of the open game (bumps on every processed year, join, leave)
let players: PlayerView[] = [];
let myReady = false;       // I pressed "Koniec tury" and wait for the other players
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
const fmt = (n: number) => Math.round(n).toLocaleString('pl-PL');
const fmt2 = (n: number) => (Math.round(n * 100) / 100).toLocaleString('pl-PL');
const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n));
const plural = (n: number, one: string, few: string, many: string) => {
  const a = Math.abs(n) % 100, b = a % 10;
  return n === 1 ? one : b >= 2 && b <= 4 && (a < 12 || a > 14) ? few : many;
};
function toast(t: string, kind: '' | 'bad' = '') {
  document.querySelectorAll('.toast').forEach((x) => x.remove());
  const d = h('div', { class: `toast ${kind}`, role: 'status' }, t);
  document.body.append(d);
  setTimeout(() => d.remove(), 2800);
}
const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));

// ------------------------------------------------------------------ commands (server is the source of truth)
// Every change is applied locally at once (same engine code) and sent to the server in small batches.
let queue: Command[] = [];
let flushTimer = 0;
let flushing: Promise<void> | null = null;
function cmd(c: Command): { ok: boolean; error?: string } {
  if (!game) return { ok: false, error: 'Brak partii.' };
  if (myReady) return { ok: false, error: 'Czekasz na innych graczy – cofnij gotowość, żeby zmieniać rozkazy.' };
  const r = applyCommand(game.state, game.me.id, c);
  if (r.ok) { queue.push(c); scheduleFlush(); }
  return r;
}
const cmdErr = (c: Command): string | null => { const r = cmd(c); return r.ok ? null : (r.error ?? 'Błąd.'); };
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
      if (bad && gid === gameId) { toast(`Serwer odrzucił rozkaz: ${bad.error}`, 'bad'); await reloadGame(); }
    } catch (e) {
      if (e instanceof ApiError && e.code === 0) { queue = batch.concat(queue); scheduleFlush(3000); toast('Brak połączenia – rozkazy wyślę ponownie.', 'bad'); }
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
      if (st.year !== yearBefore) toast(`Nowy rok ${st.year} – wszyscy gracze zakończyli turę.`);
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
const ORDER_PL: Record<Order, string> = { defence: 'Obrona', attack: 'Atak', rest: 'Odpoczynek', study: 'Nauka', train: 'Trening' };
const ORDER_ICON: Record<Order, IconName> = { defence: 'defence', attack: 'attack', rest: 'rest', study: 'study', train: 'train' };
const AI_TYPES = ['', 'wojowniczy', 'naukowy', 'zrównoważony'];
const SCI_NAMES = ['Gęstość zaludnienia', 'Przyrost ludności', 'Rolnictwo', 'Finanse', 'Wojskowość', 'Potencjał naukowy'];
const SCI_UNITS = ['osób/km²', '% rocznie', 't zboża z km²', 'zł za tonę', 'siła żołnierza', 'wydajność naukowca'];
const SCI_ICON: IconName[] = ['density', 'growth', 'agri', 'finance', 'military', 'research'];
const SCI_DOM = ['var(--pop)', 'var(--pop)', 'var(--land)', 'var(--money)', 'var(--mil)', 'var(--sci)'];
const SCI_SHORT = ['Gęstość', 'Przyrost', 'Rolnictwo', 'Finanse', 'Wojskowość', 'Potencjał'];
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
  const w = h('span', { class: `att l${lvl}`, title: `Nastawienie do ciebie: ${a}/100`, 'aria-label': `nastawienie ${a} na 100` });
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
    h('div', { class: 'row sheet-foot' }, h('button', { class: 'primary', onclick: close }, 'Zamknij'))));
  document.body.append(ov);
  return close;
}
function goTab(t: Tab) { tab = t; render(); window.scrollTo(0, 0); }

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
    sizeInfo.textContent = `Mapa ${size}×${size} km, ${opponents + 1} państw – na start ok. ${fmt(size * size / (opponents + 1))} km² na państwo. ` +
      (opponents + 1 <= 5 ? 'Partia ok. 30–60 min.' : opponents + 1 <= 20 ? 'Partia ok. 1–2 h.' : 'Długa kampania.');
    presets.querySelectorAll('button').forEach((b, i) => { const m = STANDARD_MAPS[i]; b.classList.toggle('on', !custom && m.n === opponents + 1 && m.size === size); });
  };
  const oppInput = numberInput(opponents, 1, 79, (v) => { opponents = Math.max(1, Math.min(79, v | 0)); custom = true; updInfo(); });
  const stepper = h('div', { class: 'stepper' },
    h('button', { 'aria-label': 'mniej', onclick: () => { opponents = Math.max(1, opponents - 1); oppInput.value = String(opponents); custom = true; updInfo(); } }, '−'),
    oppInput,
    h('button', { 'aria-label': 'więcej', onclick: () => { opponents = Math.min(79, opponents + 1); oppInput.value = String(opponents); custom = true; updInfo(); } }, '+'));
  const sizeSlider = slider(size, 50, 200, 5, (v) => { size = v; custom = true; updInfo(); });
  for (const m of STANDARD_MAPS) presets.append(h('button', {
    onclick: () => { opponents = m.n - 1; size = m.size; custom = false; oppInput.value = String(opponents); sizeSlider.value = String(size); updInfo(); },
  }, m.label, h('small', {}, `${m.size}×${m.size} km`)));

  const name = h('input', { type: 'text', value: prefs.playerName, maxlength: 20, autocomplete: 'nickname' }) as HTMLInputElement;

  const startBtn = h('button', { class: 'primary xl', onclick: () => {
    const n = opponents + 1;
    if (custom && n >= 60 && size < 80) size = 80;
    const s: GameSettings = { ...prefs, nCountries: n, mapSize: size, playerName: name.value || 'Gracz', humanCountry: 0 };
    prefsCache = { ...s, humanCountry: 0 };
    void api.savePrefs(prefsCache).catch(() => { /* not critical */ });
    pickCountry(s);
  } }, ic('world'), 'Generuj mapę →');

  const adv = h('details', {}, h('summary', {}, 'Ustawienia zaawansowane'),
    h('div', { class: 'stack' },
      h('div', { class: 'opt' }, h('label', {}, 'Rozmiar mapy (bok w km)'), sizeSlider),
      h('div', { class: 'opt' }, h('label', {}, 'Rodzaj mapy'),
        segBtns([['Płaska', false], ['Cylinder – lewa i prawa krawędź połączone', true]], prefs.cylinder, (v) => { prefs.cylinder = v; })),
      h('div', { class: 'opt' }, h('label', {}, 'Wywiad (widoczność mapy)'),
        segBtns([['Trening – cała mapa', 0], ['Normalny – tylko sąsiedzi', 1], ['Ekspert – zapisy obniżają wynik', 2]], prefs.difficulty, (v) => { prefs.difficulty = v; })),
      h('div', { class: 'opt' }, h('label', {}, 'Dowódcy umierają po turze (wariant klasyczny)'),
        segBtns([['Tak', true], ['Nie', false]], prefs.deadAfterMove, (v) => { prefs.deadAfterMove = v; }))));

  app.append(h('div', { class: 'start' },
    h('div', { class: 'hero' },
      h('div', { class: 'lbl' }, 'Dowództwo naczelne · rozkaz nr 1'),
      h('h1', {}, 'Commander'),
      h('p', {}, 'Turowa strategia o gospodarce, nauce i wojnie. Siej zboże, kształć naukowców, zatrudniaj dowódców i zajmij całą mapę.'),
      stamp('Tajne', 'secret', 'corner')),
    h('div', { class: 'row' }, h('button', { class: 'ghost', onclick: () => lobby() }, '← Moje partie')),
    h('div', { class: 'card' },
      h('h2', {}, 'Rozkaz wyjściowy'),
      h('div', { class: 'opt' }, h('label', {}, 'Teatr działań'), presets),
      h('div', { class: 'opt' }, h('label', {}, 'Liczba przeciwników komputerowych'), h('div', { class: 'row' }, stepper, h('div', { class: 'grow' }, sizeInfo))),
      h('div', { class: 'opt' }, h('label', {}, 'Siła komputera'),
        segBtns([['Łatwy', 0], ['Normalny', 1], ['Trudny', 2]], prefs.aiLevel, (v) => { prefs.aiLevel = v; })),
      h('div', { class: 'opt' }, h('label', {}, 'Nazwisko dowódcy'), name),
      adv,
      h('div', { class: 'row' }, startBtn, h('button', { class: 'ghost', onclick: () => showHelp() }, ic('book'), 'Zasady gry'))),
  ));
  updInfo();
}

function pickCountry(s: GameSettings) {
  const seed = (crypto.getRandomValues(new Uint32Array(1))[0]) >>> 0;
  const g = Game.newGame({ ...s, humanCountry: 0 }, seed);
  app.innerHTML = '';
  let chosen = 0;
  const info = h('div', { class: 'card flat brief' }, h('p', { class: 'hint' }, 'Dotknij państwa na mapie. Wszystkie zaczynają z taką samą ziemią i ludnością; mniej sąsiadów to mniej frontów.'));
  const ok = h('button', { class: 'primary xl', disabled: true, onclick: async () => {
    ok.disabled = true;
    try { const r = await api.createGame(s, seed, chosen); await openGame(r.id); }
    catch (e) { toast(errMsg(e), 'bad'); ok.disabled = false; }
  } }, ic('flag'), 'Gram tym państwem') as HTMLButtonElement;
  const select = (cid: number) => {
    chosen = cid; ok.disabled = false;
    const c = g.state.countries[cid];
    const nb = g.map.neighbourList(cid).length;
    const pos = nb <= 1 ? 'flanka – jeden front' : nb <= 3 ? `środek – ${nb} fronty` : `kocioł – ${nb} ${plural(nb, 'front', 'fronty', 'frontów')}, trudny start`;
    info.innerHTML = '';
    info.append(h('div', { class: 'row' }, h('span', { class: 'flag', style: `background:${c.color}` }), h('b', { class: 'big' }, c.name.toUpperCase()),
      h('span', { class: 'tag' }, `${nb} ${plural(nb, 'sąsiad', 'sąsiadów', 'sąsiadów')}`), h('span', { class: 'tag' }, `${fmt(c.territory)} km²`)),
      h('div', { class: 'hint' }, `Położenie: ${pos}.`));
    ok.textContent = '';
    ok.append(ic('flag'), `Gram jako ${c.name}`);
    mv.draw(cid);
  };
  const mv = makeMap(g, { showAll: true, legend: false, grid: true, frame: true, title: `Przydział dowództwa · ${s.nCountries} państw`, onPick: select });
  const def = g.state.countries.find((c) => c && c.name === DEFAULT_COUNTRY);
  if (def) select(def.id);
  app.append(h('div', { class: 'start' },
    h('div', { class: 'stack tight' }, h('div', { class: 'lbl' }, 'Przydział dowództwa'), h('h2', {}, 'Wybierz swoje państwo')),
    mv.wrap, info,
    h('div', { class: 'row' }, ok,
      h('button', { onclick: () => pickCountry(s) }, ic('dice'), 'Inna mapa'),
      h('button', { class: 'ghost', onclick: () => startScreen() }, 'Wstecz'))));
}

// ------------------------------------------------------------------ game screen
function currentThreat(): Threat {
  const t = todoState();
  return threatLevel(game!.state, game!.me.id, game!.neighbours(game!.me.id), !t.def);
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
    h('div', { class: 'brand' }, h('span', { class: 'flag', style: `background:${me.color}` }), h('span', { class: 'name' }, me.name)),
    h('div', { class: 'res' },
      res(`year ${late ? 'late' : ''}`, 'clock', 'rok', h('span', {}, String(st.year), h('small', {}, `/${YEAR_LAST}`)), undefined,
        late ? `Rok ${st.year} – pozostało ${YEAR_LAST - st.year + 1} lat do remisu` : `Rok gry ${st.year} (remis po ${YEAR_LAST} latach)`),
      res('money', 'money', 'zł', fmt(me.money), undefined, `Stan konta: ${fmt(me.money)} zł`),
      res(`bal ${bal < 0 ? 'neg' : 'pos'}`, 'finance', 'bilans', `${signed(bal)}`, undefined,
        `Bilans roku: ${signed(bal)} zł (przychód ze zbiorów minus pensje). Zbiory: ${fmt(eco.expectedHarvest(me))} t`),
      res('grain', 'grain', 't', fmt(me.grain), undefined, `Zboże: ${fmt(me.grain)} t`),
      res('pop', 'pop', 'ludność', fmt(eco.population(me)), prev ? eco.population(me) - prev.pop : undefined,
        `Ludność: ${fmt(eco.population(me))} z limitu ${fmt(eco.maxPopulation(me))} · przyrost w tym roku +${fmt(eco.expectedGrowth(me))}`),
      res('land', 'land', 'km²', fmt(me.territory), prev ? me.territory - prev.territory : undefined, `Terytorium: ${fmt(me.territory)} km²`)),
    h('div', { class: 'hright' },
      h('div', { class: `threat t${th.level}`, title: th.reasons.join(' · ') || 'Brak zagrożeń', 'aria-label': `Poziom zagrożenia: ${THREAT_LABEL[th.level]}` },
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
  (({ eco: tabEco, sci: tabSci, army: tabArmy, world: tabWorld } as Record<string, (m: HTMLElement, t: Threat) => void>)[tab] ?? tabWorld)(main, th);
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
  const t = todoState();
  const open = Object.values(t).filter((x) => !x).length;
  const armyAlert = !t.def || th.level >= 2;
  const items: [Tab, IconName, string, number | 'alert'][] = [
    ['world', 'world', 'Świat', 0],
    ['eco', 'eco', 'Gospodarka', Number(!t.sow) + Number(!t.sell)],
    ['sci', 'sci', 'Nauka', Number(!t.sci)],
    ['army', 'army', 'Armia', armyAlert ? 'alert' : Number(!t.gens)],
  ];
  return h('nav', { class: 'bottom', 'aria-label': 'Nawigacja', 'data-threat': th.level },
    h('span', { class: 'spacer' }),
    ...items.map(([k, ico, l, badge]) => h('button', { class: tab === k ? 'on' : '', 'aria-label': l, 'aria-current': tab === k ? 'page' : null, onclick: () => goTab(k) },
      ic(ico, 20), h('span', {}, l),
      badge === 'alert' ? h('span', { class: 'badge alert' }, '!') : badge ? h('span', { class: 'badge' }, badge) : null)),
    goButton(open));
}
function goButton(open = Object.values(todoState()).filter((x) => !x).length) {
  if (myReady) {
    const wait = players.filter((p) => p.alive && !p.ready && !p.you).map((p) => p.nick);
    return h('button', { class: 'go waiting', 'aria-label': wait.length ? `Czekam na: ${wait.join(', ')} – kliknij, by cofnąć gotowość` : 'Przeliczam rok', onclick: () => nextTurn(), title: 'Kliknij, żeby cofnąć gotowość i zmienić rozkazy' },
      ic('clock', 20), h('span', {}, wait.length ? `Czekam na: ${wait.join(', ')}` : 'Przeliczam rok…'));
  }
  return h('button', { class: 'go', 'aria-label': 'Koniec tury', onclick: () => nextTurn(), title: open ? `${open} ${plural(open, 'sprawa', 'sprawy', 'spraw')} do załatwienia` : 'Wszystko gotowe' },
    ic('go', 20), h('span', {}, 'Koniec tury'), open ? h('span', { class: 'badge todo-n' }, open) : null);
}

async function nextTurn() {
  if (!game || !gameId) return;
  if (myReady) {
    try { await api.ready(gameId, false); myReady = false; render(); toast('Gotowość cofnięta – możesz zmieniać rozkazy.'); } catch (e) { toast(errMsg(e), 'bad'); }
    return;
  }
  const t = todoState();
  if (!t.sow && !confirm('Nie obsiałeś całej ziemi. Zakończyć turę mimo to?')) return;
  if (!t.def && !confirm('Nikt nie dowodzi obroną – zrobi to Kapral z łapanki. Zakończyć turę mimo to?')) return;
  const btn = document.querySelector('nav .go') as HTMLButtonElement | null;
  const multi = players.filter((p) => p.alive).length > 1;
  if (btn) { btn.disabled = true; btn.classList.add('busy'); btn.textContent = multi ? 'Wysyłam rozkazy…' : 'Komputer myśli…'; }
  try {
    await flush();
    const r = await api.ready(gameId);
    if (r.processed) await reloadGame(true);
    else { myReady = true; players = (await api.status(gameId)).players; render(); toast('Rozkazy wysłane – czekasz na pozostałych graczy.'); }
  } catch (e) { toast(errMsg(e), 'bad'); render(); }
}

// ------------------------------------------------------------------ turn report (papierowy meldunek)
function msgIcon(kind?: string): IconName { return kind === 'good' ? 'check' : kind === 'bad' ? 'alert' : kind === 'battle' ? 'army' : 'radio'; }
function msgList(list: { text: string; kind?: string }[], year?: number) {
  return h('ul', { class: 'msgs' }, ...list.map((m) => h('li', { class: m.kind ?? 'info' }, ic(msgIcon(m.kind), 15),
    year ? h('span', { class: 'yr' }, `R${year}`) : null, h('span', {}, m.text))));
}

/** Raport roczny – sekcja na stronie Świat (papierowy meldunek). */
function reportSection() {
  const st = game!.state, me = game!.me;
  if (!lastReport) {
    return h('section', { class: 'card paper report', id: 'report' },
      h('div', { class: 'report-head' }, h('div', { class: 'lbl' }, `Dowództwo: ${me.name}`), h('h2', {}, 'Odprawa wstępna')),
      stamp('Rozkaz', 'order', 'corner'),
      h('p', {}, 'Każdy chłop obsiewa 1 km², a zboże rośnie ×2. Obsiej całą ziemię, sprzedaj resztę i zatrudnij naukowców – nauka napędza wszystko. Dowódcę zatrudnij zawczasu i każ mu się uczyć.'),
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => goTab('eco') }, ic('eco'), 'Do gospodarki'), h('button', { onclick: () => showHelp() }, ic('book'), 'Pełne zasady')));
  }
  const b = lastReport.before;
  const mine = st.messages.filter((m) => m.country === me.id || m.country === 0);
  const myBattles = st.battles.filter((x) => x.attacker === me.id || x.defender === me.id);
  const lost = myBattles.some((x) => (x.defender === me.id && x.result === 1) || (x.attacker === me.id && x.result === 0));
  const won = myBattles.some((x) => (x.attacker === me.id && x.result === 1) || (x.defender === me.id && x.result === 0));
  const tile = (lbl: string, val: string, d?: number, unit = '') => h('div', { class: 'tile' }, h('div', { class: 'lbl' }, lbl), h('div', { class: 'val' }, val),
    d !== undefined ? h('div', { class: `d ${d > 0 ? 'good' : d < 0 ? 'bad' : 'muted'}` }, d === 0 ? 'bez zmian' : `${signed(d)}${unit}`) : null);
  const sciUp = me.sciences.map((s, i) => s.level - b.sci[i]).map((d, i) => (d > 0 ? `${SCI_NAMES[i]} → poziom ${me.sciences[i].level}` : '')).filter(Boolean);
  return h('section', { class: 'card paper report', id: 'report' },
    h('div', { class: 'report-head' }, h('div', { class: 'lbl' }, `Dowództwo: ${me.name} · klasyfikacja: tajne`), h('h2', {}, `Raport roczny · rok ${lastReport.year}`)),
    stamp('Tajne', 'secret', 'corner'),
    h('div', { class: 'summary' },
      tile('Ziemia', `${fmt(me.territory)} km²`, me.territory - b.territory, ' km²'),
      tile('Żołnierze', fmt(me.soldiers), me.soldiers - b.soldiers),
      tile('Ludność', fmt(eco.population(me)), eco.population(me) - b.pop),
      tile('Pieniądze', fmt(me.money), me.money - b.money, ' zł'),
      tile('Zboże', `${fmt(me.grain)} t`, me.grain - b.grain, ' t')),
    myBattles.length ? h('div', { class: 'stack tight' }, h('h3', {}, 'Działania wojenne'),
      (() => {
        const lostKm = myBattles.filter((x) => x.defender === me.id && x.result === 1).reduce((a, x) => a + x.land, 0);
        const wonKm = myBattles.filter((x) => x.attacker === me.id && x.result === 1).reduce((a, x) => a + x.land, 0);
        const net = wonKm - lostKm;
        return h('div', { class: `landsum ${net < 0 ? 'bad' : net > 0 ? 'good' : 'muted'}` }, ic('land', 15),
          `Bilans ziemi: ${net === 0 ? '0' : signed(net)} km²`, h('span', { class: 'muted' }, ` (zdobyte ${fmt(wonKm)}, stracone ${fmt(lostKm)})`));
      })(),
      h('div', { class: 'row' }, lost ? stamp('Straty', 'secret') : null, won ? stamp('Zwycięstwo', 'ok') : null),
      ...myBattles.map(battleCard)) : h('p', { class: 'muted' }, 'Spokojny rok na froncie.'),
    sciUp.length ? h('div', { class: 'stack tight' }, h('h3', {}, 'Odkrycia'), msgList(sciUp.map((s) => ({ text: s, kind: 'good' })))) : null,
    mine.length ? h('details', { class: 'stack tight', open: mine.length <= 6 }, h('summary', {}, `Meldunki (${mine.length})`), msgList(mine, lastReport.year)) : null);
}

function battleCard(bt: BattleReport) {
  const st = game!.state, me = game!.me;
  const name = (id: number) => st.countries[id]?.name ?? '?';
  const col = (id: number) => st.countries[id]?.color ?? '#888';
  const iAmAtt = bt.attacker === me.id, involved = iAmAtt || bt.defender === me.id;
  const myWin = involved ? (iAmAtt ? bt.result === 1 : bt.result === 0) : null;
  const resCls = bt.result === 0.5 ? 'draw' : involved ? (myWin ? 'win' : 'lose') : '';
  const resTxt = bt.result === 0.5 ? 'remis' : involved ? (myWin ? 'wygrana' : 'przegrana') : bt.result === 1 ? '1 : 0' : '0 : 1';
  const noFight = bt.rounds === 0;
  const side = (id: number, gen: string, before: number, after: number, right: boolean) => h('div', { class: `side ${right ? 'r' : ''}` },
    h('div', { class: 'nm' }, h('span', { class: 'flag', style: `background:${col(id)};width:16px;height:12px` }), h('span', {}, name(id))),
    h('div', { class: 'gn' }, gen), h('div', { class: 'tr' }, before === 0 && after === 0 ? 'bez obrony' : before === after ? `${fmt(before)} żołn.` : `${fmt(before)} → ${fmt(after)} żołn.`));
  // what happened with the land – always stated, also when nothing changed hands
  const attWon = bt.result === 1;
  let landTxt = '', landCls = '', landIco: IconName = 'land';
  if (bt.land) {
    landTxt = `${iAmAtt ? 'Zdobyłeś' : bt.defender === me.id ? 'Straciłeś' : name(bt.attacker) + ' zdobywa'} ${fmt(bt.land)} km²`;
    landCls = bt.defender === me.id ? 'bad' : iAmAtt ? 'good' : '';
  } else if (bt.border && bt.result !== 0.5) {
    const w = attWon ? bt.attacker : bt.defender;
    const other = w === bt.attacker ? bt.defender : bt.attacker;
    landTxt = `Bitwa graniczna – tu ziemia nie zmienia właściciela. ${w === me.id ? 'Twoja zwycięska armia' : `Zwycięska armia (${name(w)})`} uderza dalej na obronę państwa ${name(other)} – wynik i zajęte km² w kolejnym meldunku.`;
    landCls = 'muted'; landIco = 'radio';
  } else if (attWon) {
    landTxt = `0 km² – ${iAmAtt ? 'twojej armii' : 'armii ' + name(bt.attacker)} zostało za mało żołnierzy (${fmt(bt.attAfter)}), by zająć teren.`;
    landCls = 'muted';
  } else if (bt.result === 0.5) {
    landTxt = 'Remis – granice bez zmian.'; landCls = 'muted';
  }
  return h('div', { class: 'battle' },
    side(bt.attacker, `atakuje: ${bt.attGeneral}`, bt.attBefore, bt.attAfter, false),
    h('div', { class: 'vs' }, ic('army', 18), h('div', { class: `outcome ${resCls}` }, noFight ? 'bez walki' : resTxt),
      h('div', { class: 'rounds' }, bt.border ? 'bitwa graniczna' : noFight ? 'zajęcie' : `${bt.rounds} ${plural(bt.rounds, 'runda', 'rundy', 'rund')}`)),
    side(bt.defender, noFight ? 'nikt nie bronił' : `broni: ${bt.defGeneral}`, bt.defBefore, bt.defAfter, true),
    landTxt ? h('div', { class: `land ${landCls}` }, ic(bt.destroyed ? 'skull' : landIco, 15), landTxt, bt.destroyed ? ' – państwo zniszczone!' : '') : null,
    bt.log.length ? h('details', {}, h('summary', {}, 'Przebieg bitwy'),
      h('div', { class: 'battlelog' }, `Umiejętność ${bt.attSkill} vs ${bt.defSkill}, wojskowość ${fmt2(bt.attMil)} vs ${fmt2(bt.defMil)}\n` +
        bt.log.map((r) => `runda ${r.round} ${r.actor === 'att' ? 'atak' : 'obrona'}: ${ORDERS[r.order - 1].name} → ${r.att} vs ${r.def} (morale ${r.attMorale}/${r.defMorale})`).join('\n'))) : null);
}

// ------------------------------------------------------------------ alarm bar
function alertBar(th: Threat) {
  if (th.level < 2) return null;
  const w = th.worst;
  const st = game!.state;
  const title = th.level === 3 ? 'Alarm' : 'Zagrożenie';
  const who = w ? `${st.countries[w.id].name}: nastawienie ${w.att}${w.ratio >= 1.2 ? `, ${w.ratio >= 2 ? 'ponad dwa razy' : 'wyraźnie'} większe terytorium` : ''}${w.attackedMe ? ', zaatakował cię w zeszłym roku' : ''}` : '';
  const rest = th.reasons.filter((r) => !w || !r.startsWith(st.countries[w.id].name));
  return h('div', { class: `alertbar l${th.level}`, role: 'alert' }, ic('alert', 26),
    h('div', { class: 'txt' }, h('b', {}, title), h('span', {}, [who, ...rest].filter(Boolean).join(' · ') || th.reasons.join(' · '))),
    h('button', { class: 'small', onclick: () => goTab('army') }, 'Do armii'));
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
      head(h('span', { class: 'tag max' }, `maks. ${fmt(max)}`)),
      h('div', { class: 'hint' }, hint), sl,
      h('div', { class: 'controls' }, inp,
        extra ? h('button', { class: 'chip', title: extra[0], onclick: () => setV(extra[1]()) }, extra[0]) : h('button', { class: 'chip', onclick: () => setV(max) }, 'Maks.'),
        h('button', { class: 'primary', disabled: max <= 0, onclick: () => fn(Number(inp.value)) }, btn)));
  };
  const sowMax = eco.sowable(me);
  const keep = Math.ceil(sowMax * eco.agri(me));
  const bal = eco.balance(me);
  const popPct = eco.population(me) / Math.max(1, eco.maxPopulation(me)) * 100;
  main.append(h('div', { class: 'grid2' },
    h('div', { class: 'stack' },
      action('sow', 'c-land', 'Siej zboże', `1 chłop obsiewa 1 km²; zużywasz ${fmt2(eco.agri(me))} t na km², plon = 2×. Zasiane: ${fmt(me.sown)} km².`, sowMax, 'Siej', (n) => act(sowCmd(n), 'Zasiano.'), sowMax, undefined, me.sown > 0 ? 'Wykonano' : 'Brak zasobów'),
      action('sell', 'c-grain', 'Sprzedaj zboże', `Cena ${fmt2(eco.fin(me))} zł/t. Na siew zostaw ok. ${fmt(keep)} t.`, me.grain, 'Sprzedaj', (n) => act(sellCmd(n), 'Sprzedano.'), Math.max(0, me.grain - keep)),
      action('hire-sci', 'c-sci', 'Zatrudnij naukowców', '100 zł za osobę, potem pensje ~n^1,6. Zatrudnienie zabiera chłopa.', eco.maxHire(me, 'sci'), 'Zatrudnij', (n) => act(hireCmd('sci', n), 'Zatrudniono. Przydziel ich w Nauce.'), eco.affordableHire(me, 'sci'), ['Na ile stać', () => eco.affordableHire(me, 'sci')]),
      action('hire-mil', 'c-mil', 'Zwerbuj żołnierzy', '100 zł za osobę, pensje ~n^1,8. Żołnierze walczą tylko pod dowódcą.', eco.maxHire(me, 'sold'), 'Zwerbuj', (n) => act(hireCmd('sold', n), 'Zwerbowano.'), eco.affordableHire(me, 'sold'), ['Na ile stać', () => eco.affordableHire(me, 'sold')]),
      h('details', {}, h('summary', {}, 'Operacje specjalne'),
        h('div', { class: 'stack' },
          action('sell', 'c-grain', 'Kup zboże', 'Gdy sprzedałeś za dużo.', eco.maxBuyGrain(me), 'Kup', (n) => act(buyCmd(n)), 0),
          action('hire-sci', 'c-sci', 'Zwolnij wolnych naukowców', 'Wracają do chłopów, bez kosztów.', me.freeSci, 'Zwolnij', (n) => act(dismissCmd('sci', n, freeSold)), 0),
          action('hire-mil', 'c-mil', 'Zwolnij żołnierzy z koszar', 'Wracają do chłopów, bez kosztów.', freeSold, 'Zwolnij', (n) => act(dismissCmd('sold', n, freeSold)), 0)))),
    h('div', { class: 'stack' },
      h('div', { class: `card ${bal < 0 ? 'warn' : ''}` }, h('h2', {}, 'Kasa sztabu', h('span', { class: `sub ${bal < 0 ? 'bad' : 'good'}` }, `${signed(bal)} zł`)),
        h('div', { class: 'kv' },
          h('span', {}, 'Wartość połowy zbiorów'), h('span', { class: 'good' }, `+${fmt(me.sown * eco.agri(me) * eco.fin(me))}`),
          h('span', {}, 'Pensje naukowców'), h('span', { class: 'bad' }, `−${fmt(eco.sciWages(me))}`),
          h('span', {}, 'Pensje żołnierzy'), h('span', { class: 'bad' }, `−${fmt(eco.soldWages(me))}`)),
        bal < 0 ? h('p', { class: 'warn hint' }, 'Ujemny bilans: brakującą kwotę pokryje sprzedaż zboża, a gdy go zabraknie – ludzie umrą z głodu.') : null),
      h('div', { class: 'card' }, h('h2', {}, 'Stan osobowy', h('span', { class: 'sub' }, `${fmt(eco.population(me))} / ${fmt(eco.maxPopulation(me))}`)),
        bar(popPct, 'pop', 'Ludność względem limitu'),
        h('div', { class: 'kv' },
          h('span', {}, 'Chłopi'), h('span', {}, fmt(me.peasants)),
          h('span', {}, 'Naukowcy'), h('span', {}, fmt(me.scientists), me.freeSci ? h('span', { class: 'tag warn', style: 'margin-left:6px' }, `${fmt(me.freeSci)} wolnych`) : ''),
          h('span', {}, 'Żołnierze'), h('span', {}, fmt(me.soldiers), h('span', { class: 'muted' }, ` (${fmt(freeSold)} w koszarach)`)),
          h('span', {}, 'Przyrost w tym roku'), h('span', { class: 'good' }, `+${fmt(eco.expectedGrowth(me))}`)),
        eco.population(me) >= eco.maxPopulation(me) ? h('p', { class: 'warn hint' }, 'Ludność u limitu. Zdobądź ziemię albo rozwijaj gęstość zaludnienia.') : null),
      h('div', { class: 'card' }, h('h2', {}, 'Rozkazy stałe'),
        h('label', { class: 'row nowrap' }, h('input', { type: 'checkbox', checked: me.autoSow, onchange: (e: Event) => { cmd({ t: 'auto', autoSow: (e.target as HTMLInputElement).checked }); refresh(); } }), h('span', { class: 'grow' }, 'Autosiew na początku roku'),
          numberInput(me.autoSowPct, 0, 100, (v) => { cmd({ t: 'auto', autoSowPct: Math.max(0, Math.min(100, v | 0)) }); }), '%'),
        h('label', { class: 'row nowrap' }, h('input', { type: 'checkbox', checked: me.virtualMoney, onchange: (e: Event) => { cmd({ t: 'auto', virtualMoney: (e.target as HTMLInputElement).checked }); refresh(); } }), h('span', { class: 'grow' }, 'Wirtualne pieniądze – zakupy same sprzedają zboże'))))));
}

// ------------------------------------------------------------------ SCIENCE (biuro badań)
// Krótkie wyjaśnienie kierunku nauki: do czego służy, ile daje teraz i ile da po kolejnym poziomie.
const SCI_WHAT = [
  'Ilu ludzi zmieści 1 km² – wyznacza limit ludności.',
  'Jaki procent ludności przybywa co rok.',
  'Ile ton zboża daje 1 km² zasiewu.',
  'Ile złotych dostajesz za tonę zboża.',
  'Siła każdego żołnierza w bitwie.',
  'Ile badań daje jeden naukowiec rocznie.',
];
function sciInfo(me: Country, s: number) {
  const now = me.sciences[s].value, next = eco.nextScienceValue(me, s);
  const pop = eco.population(me);
  const km = me.sown || Math.min(me.territory, me.peasants);
  const d2 = (v: number) => fmt2(v);
  let unit = SCI_UNITS[s], effNow = '', effNext = '';
  switch (s) {
    case 0: unit = 'os./km²'; effNow = `limit ${fmt(Math.round(me.territory * now))} os.`; effNext = fmt(Math.round(me.territory * next)); break;
    case 1: unit = '%'; effNow = `+${fmt(Math.round(pop * now / 100 + 1))} os./rok`; effNext = `+${fmt(Math.round(pop * next / 100 + 1))}`; break;
    case 2: unit = 't/km²'; effNow = `zbiór z ${fmt(km)} km²: ${fmt(2 * Math.trunc(km * now))} t`; effNext = `${fmt(2 * Math.trunc(km * next))} t`; break;
    case 3: unit = 'zł/t'; effNow = `${fmt(me.grain)} t zboża = ${fmt(Math.round(me.grain * now))} zł`; effNext = `${fmt(Math.round(me.grain * next))} zł`; break;
    case 4: unit = 'pkt'; effNow = `siła armii ×${d2(now / 100)}`; effNext = `×${d2(next / 100)} (+${Math.round((next / now - 1) * 100)}%)`; break;
    case 5: unit = 'r-lat'; effNow = `${fmt(me.scientists)} naukowców: ${fmt(Math.trunc(me.scientists * now))}/rok`; effNext = `${fmt(Math.trunc(me.scientists * next))}/rok`; break;
  }
  return { what: SCI_WHAT[s], now: `${d2(now)} ${unit}`, next: `${d2(next)} ${unit}`, effNow, effNext };
}

// Plansza 3×3: górny rząd = sterowanie (rezerwa, nabór, rozkazy zbiorcze), dwa dolne = 6 kierunków.
// Kafel kierunku pokazuje stan; dotknięcie otwiera arkusz z pełnym przydziałem.
function sciEta(me: Country, s: number, pot: number, workers = me.sciences[s].workers) {
  const sc = me.sciences[s];
  const yearly = Math.trunc(workers * pot);
  return yearly > 0 ? Math.max(1, Math.ceil((sc.cost - sc.acc) / yearly)) : Infinity;
}

/** Pasek postępu badania: pełny kolor = już zebrane, blady = przyrost z obecnego przydziału w tym roku. */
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
    const t = `postęp do poziomu ${sc.level + 1}: ${Math.round(have)}%` + (add > 0 ? ` · w tym roku +${Math.max(1, Math.round(addPct))}% (${fmt(add)} z ${fmt(sc.cost - sc.acc)} brakujących)` + (sc.acc + add >= sc.cost ? ' – odkrycie!' : '') : '');
    el.title = t; el.setAttribute('aria-valuenow', String(Math.round(have))); el.setAttribute('aria-valuetext', t);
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
    left.textContent = `po przydziale wolnych: ${fmt(n)}`;
    const y = sciEta(me, s, pot, v);
    eta.textContent = `${fmt(sc.acc)} / ${fmt(sc.cost)} · ` + (isFinite(y) ? (y === 1 ? 'odkrycie w tym roku' : `odkrycie za ${y} ${plural(y, 'rok', 'lata', 'lat')}`) : 'nikt nad tym nie pracuje');
  };
  const inp = numberInput(sc.workers, 0, max) as HTMLInputElement;
  const sl = slider(sc.workers, 0, max, 1, (v) => { inp.value = String(v); show(v); });
  inp.oninput = () => { sl.value = inp.value; show(Math.min(max, Math.max(0, Number(inp.value) || 0))); };
  show(sc.workers);
  const body = h('div', { class: 'sci sheet-sci stack', style: `--dom:${SCI_DOM[s]}` },
    h('div', { class: 'r1' }, h('span', { class: 'lvl', title: 'poziom' }, sc.level),
      h('div', { class: 'stack tight', style: 'gap:2px;min-width:0' }, h('div', { class: 'name' }, ic(SCI_ICON[s], 18), h('span', {}, SCI_NAMES[s])),
        h('div', { class: 'eff' }, (() => { const inf = sciInfo(me, s); return `${inf.what} Teraz ${inf.now}, po poziomie ${sc.level + 1}: ${inf.next}.`; })())),
      h('span', { class: 'tag', title: 'przydzieleni naukowcy' }, ic('pop', 14), fmt(sc.workers))),
    pbar.el, eta);
  if (max > 0) {
    body.append(sl,
      h('div', { class: 'r5' }, inp, h('button', { class: 'small primary', onclick: () => set(Number(inp.value)) }, 'Ustaw'), left),
      h('div', { class: 'quick' },
        h('button', { class: 'chip ghost', onclick: () => set(0) }, 'Zero'),
        h('button', { class: 'chip ghost', onclick: () => set(max) }, `Wszyscy (${fmt(max)})`),
        h('button', { class: 'chip', disabled: need1 > max, title: `tylu (${fmt(need1)}), by odkryć w rok`, onclick: () => set(need1) }, `1 rok · ${fmt(need1)}`),
        h('button', { class: 'chip', disabled: need2 > max, title: `tylu (${fmt(need2)}), by odkryć w 2 lata`, onclick: () => set(need2) }, `2 lata · ${fmt(need2)}`)));
  } else body.append(h('p', { class: 'hint' }, 'Brak wolnych naukowców. Zatrudnij ich w kaflu „Nabór” albo zdejmij z innego kierunku.'));
  close = sheet(h('div', { class: 'stack' }, h('h2', {}, 'Przydział naukowców'), body));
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
    h('div', { class: 'th' }, ic('sci', 16, 'c-sci'), h('span', { class: 'lbl' }, 'Rezerwa')),
    h('div', { class: 'big', 'aria-live': 'polite' }, fmt(me.freeSci)),
    h('div', { class: 'sub' }, me.scientists ? `${plural(me.freeSci, 'wolny', 'wolnych', 'wolnych')} z ${fmt(me.scientists)}` : 'brak naukowców'),
    me.scientists ? bar(assigned / Math.max(1, me.scientists) * 100, 'accent', `przydzieleni ${Math.round(assigned / Math.max(1, me.scientists) * 100)}%`) : null);

  // 2. Nabór
  const aff = eco.affordableHire(me, 'sci');
  const hInp = numberInput(Math.max(0, aff), 0, eco.maxHire(me, 'sci')) as HTMLInputElement;
  const tHire = h('div', { class: 'tile' },
    h('div', { class: 'th' }, ic('hire-sci', 16, 'c-sci'), h('span', { class: 'lbl' }, 'Nabór')),
    hInp,
    h('button', { class: 'small primary', disabled: aff <= 0, onclick: () => {
      const r = hireCmd('sci', Number(hInp.value));
      if (!r.ok) toast(r.error ?? 'Błąd.', 'bad'); else { toast('Zatrudniono – przydziel ich do kierunków.'); refresh(); }
    } }, 'Zatrudnij'),
    h('div', { class: 'sub' }, aff > 0 ? `stać cię na ${fmt(aff)}` : 'brak środków'));

  // 3. Rozkazy zbiorcze
  const tOrders = h('div', { class: 'tile' },
    h('div', { class: 'th' }, ic('stamp', 16, 'c-accent'), h('span', { class: 'lbl' }, 'Rozkazy')),
    h('button', { class: 'small', disabled: !me.scientists, title: 'Każdemu kierunkowi tylu, by odkryć w rok – dopóki starczy', onclick: () => {
      for (let s = 0; s < 6; s++) { const n = eco.scientistsNeeded(me, s, 1); if (n <= me.freeSci + me.sciences[s].workers) sciSet(s, n); } refresh(); } }, 'Wszystko w 1 rok'),
    h('button', { class: 'small', disabled: !me.freeSci, title: 'Rozdziel wolnych po równo między 6 kierunków', onclick: () => {
      const per = Math.floor(me.freeSci / 6); let rest = me.freeSci - per * 6;
      for (let s = 0; s < 6; s++) sciSet(s, me.sciences[s].workers + per + (rest-- > 0 ? 1 : 0)); refresh(); } }, 'Po równo'),
    h('button', { class: 'small ghost', disabled: !assigned, onclick: () => { for (let s = 0; s < 6; s++) sciSet(s, 0); refresh(); } }, 'Zdejmij'));

  const box = h('div', { class: 'scigrid g3' }, tReserve, tHire, tOrders);
  const updaters: (() => void)[] = [];
  // in-place refresh while a +/- button is held (full render only on release)
  const liveUpdate = () => {
    const as = me.scientists - me.freeSci;
    tReserve.className = `tile reserve-tile ${me.scientists === 0 ? 'none' : me.freeSci > 0 ? '' : 'ok'}`;
    tReserve.querySelector('.big')!.textContent = fmt(me.freeSci);
    const sub = tReserve.querySelector('.sub'); if (sub && me.scientists) sub.textContent = `${plural(me.freeSci, 'wolny', 'wolnych', 'wolnych')} z ${fmt(me.scientists)}`;
    const bi = tReserve.querySelector<HTMLElement>('.bar-inner'); if (bi) bi.style.width = `${Math.round(as / Math.max(1, me.scientists) * 100)}%`;
    updaters.forEach((u) => u());
  };
  me.sciences.forEach((sc, s) => {
    const pbar = sciBar(me, s, pot);
    const set = (n: number) => { sciSet(s, n); refresh(); };
    const wEl = h('span', { class: 'w', title: 'przydzieleni naukowcy' });
    const etaEl = h('span', { class: 'eta' });
    const b1 = h('button', { class: 'chip y1', onclick: () => set(eco.scientistsNeeded(me, s, 1)) }, '1 rok') as HTMLButtonElement;
    const b2 = h('button', { class: 'chip y2', onclick: () => set(eco.scientistsNeeded(me, s, 2)) }, '2 lata') as HTMLButtonElement;
    const step = (d: number) => { sciSet(s, me.sciences[s].workers + d); liveUpdate(); };
    const bPlus = holdButton('+', `Więcej: ${SCI_NAMES[s]}`, (k) => step(k), refresh);
    const bMinus = holdButton('−', `Mniej: ${SCI_NAMES[s]}`, (k) => step(-k), refresh);
    const bAll = h('button', { class: 'chip all', 'aria-label': `Wszyscy: ${SCI_NAMES[s]}`, onclick: () => set(me.sciences[s].workers + me.freeSci) }, h('span', { class: 'full' }, 'Wszyscy'), h('span', { class: 'short', 'aria-hidden': true }, 'Wsz.')) as HTMLButtonElement;
    const b0 = h('button', { class: 'chip', 'aria-label': `Zero: ${SCI_NAMES[s]}`, title: 'zdejmij wszystkich z tego kierunku', onclick: () => set(0) }, '0') as HTMLButtonElement;
    const tile = h('div', { class: 'tile sci', style: `--dom:${SCI_DOM[s]}` },
      h('button', { class: 'open', 'aria-label': `${SCI_NAMES[s]}: szczegóły przydziału`, title: `${SCI_NAMES[s]} – ${fmt2(sc.value)} ${SCI_UNITS[s]} · dotknij, by wpisać dokładną liczbę`, onclick: () => sciSheet(s) },
        h('span', { class: 'th' }, ic(SCI_ICON[s], 16), h('span', { class: 'lvl', title: 'poziom' }, sc.level)),
        h('span', { class: 'name' }, SCI_NAMES[s])),
      (() => { const inf = sciInfo(me, s); return h('div', { class: 'info' },
        h('p', { class: 'what' }, inf.what),
        h('div', { class: 'vals' }, h('span', { class: 'now', title: 'teraz' }, inf.now), ic('chevron', 12, 'arr'), h('span', { class: 'nx', title: `po poziomie ${sc.level + 1}` }, inf.next)),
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
      etaEl.textContent = isFinite(yrs) ? (yrs === 1 ? 'w tym roku' : `${yrs} ${plural(yrs, 'rok', 'lata', 'lat')}`) : '—';
      b1.disabled = n1 > avail; b1.title = `ustaw ${fmt(n1)} – odkrycie w tym roku${n1 > avail ? ' (za mało wolnych)' : ''}`; b1.classList.toggle('on', w > 0 && w === n1);
      b2.disabled = n2 > avail; b2.title = `ustaw ${fmt(n2)} – odkrycie w 2 lata${n2 > avail ? ' (za mało wolnych)' : ''}`; b2.classList.toggle('on', w > 0 && w === n2 && n2 !== n1);
      bPlus.disabled = me.freeSci <= 0; bMinus.disabled = w <= 0; b0.disabled = w <= 0;
      bAll.disabled = me.freeSci <= 0; bAll.title = me.freeSci > 0 ? `przydziel wszystkich wolnych: +${fmt(me.freeSci)} (razem ${fmt(avail)})` : 'brak wolnych naukowców';
      bAll.classList.toggle('on', w > 0 && w === me.scientists);
    };
    upd(); updaters.push(upd);
    box.append(tile);
  });
  main.append(box,
    h('p', { class: 'hint' }, me.scientists ? `Każdy naukowiec daje ${fmt2(pot)} roboczolat rocznie; odkrycie działa od razu. „1 rok” / „2 lata” ustawia tylu naukowców, ilu trzeba, „Wszyscy” („Wsz.”) dokłada wszystkich wolnych; + i − działają po jednym (przytrzymaj, by przyspieszyć). Dotknij nazwy, by wpisać dokładną liczbę.` : 'Zatrudnij naukowców w kaflu „Nabór” (100 zł za osobę), a potem przydziel ich do kierunków.'));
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

// ------------------------------------------------------------------ ARMY (dowództwo frontu)
function frontsList(th: Threat) {
  const st = game!.state;
  const ids = [...th.per.keys()].sort((a, b) => th.per.get(b)!.level - th.per.get(a)!.level || th.per.get(a)!.att - th.per.get(b)!.att);
  if (!ids.length) return h('p', { class: 'hint' }, 'Brak sąsiadów.');
  return h('div', { class: 'fronts' }, ...ids.map((id) => {
    const n = th.per.get(id)!, c = st.countries[id];
    return h('div', { class: `front l${n.level}` }, h('span', { class: 'flag', style: `background:${c.color}` }), h('span', { class: 'nm' }, c.name), threatTag(n.level),
      h('div', { class: 'meta' }, attWidget(n.att), h('span', {}, `${fmt(c.territory)} km²`), n.attackedMe ? h('span', { class: 'bad' }, 'zaatakował cię') : null, n.grew ? h('span', { class: 'warn' }, 'rośnie') : null));
  }));
}

// Prognoza bitwy: wiele symulacji tury na kopiach stanu (ruchy komputera są losowe), liczone w tle porcjami.
const FORECAST_SAMPLES = 200;
function forecastBox(gid: number) {
  const pctEl = h('b', { class: 'fc-pct' }, '…');
  const bar3 = h('div', { class: 'fc-bar', 'aria-hidden': true }, h('i', { class: 'w' }), h('i', { class: 'd' }), h('i', { class: 'l' }));
  const det = h('div', { class: 'fc-det' });
  const note = h('div', { class: 'fc-note' });
  const el = h('div', { class: 'forecast', 'aria-live': 'polite' },
    h('div', { class: 'row between nowrap' }, h('span', { class: 'lbl' }, 'Szansa zwycięstwa'), pctEl), bar3, det, note) as HTMLElement;
  let job = 0, timer = 0;
  const paint = (f: AttackForecast, done: boolean) => {
    const w = Math.round(f.win * 100), l = Math.round(f.lose * 100), d = Math.max(0, 100 - w - l);
    pctEl.textContent = f.samples ? `${done ? '' : '~'}${w}%` : '—';
    el.className = `forecast ${w >= 75 ? 'good' : w >= 45 ? 'warn' : 'bad'} ${done ? '' : 'busy'}`;
    const [bw, bd, bl] = Array.from(bar3.children) as HTMLElement[];
    bw.style.width = `${w}%`; bd.style.width = `${d}%`; bl.style.width = `${l}%`;
    bw.title = `wygrana ${w}%`; bd.title = `remis / bez rozstrzygnięcia ${d}%`; bl.title = `porażka ${l}%`;
    det.textContent = '';
    const parts: HTMLElement[] = [
      h('span', { class: 'good' }, `wygrana ${w}%`), h('span', { class: 'muted' }, `remis ${d}%`), h('span', { class: 'bad' }, `porażka ${l}%`)];
    if (f.win > 0) parts.push(h('span', {}, `zdobycz ${f.landMin === f.landMax ? fmt(f.landMin) : `${fmt(f.landMin)}–${fmt(f.landMax)}`} km² (śr. ${fmt(Math.round(f.landAvg))})`));
    parts.push(h('span', {}, `straty ok. ${fmt(Math.round(f.lossAvg))} żołn.`));
    if (f.counter > 0.05) parts.push(h('span', { class: 'warn' }, `kontratak w ${Math.round(f.counter * 100)}% prób`));
    det.append(...parts);
    note.textContent = done ? `Szacunek z ${f.samples} symulacji tury – ruchy komputera są losowe, wynik może być inny.` : `liczę… ${f.samples}/${FORECAST_SAMPLES}`;
  };
  const update = (army: number) => {
    clearTimeout(timer);
    const my = ++job;
    if (army <= 0) { pctEl.textContent = '—'; det.textContent = ''; note.textContent = 'Armia jest pusta.'; el.className = 'forecast'; return; }
    timer = window.setTimeout(() => {
      const fc = game!.forecastAttack(gid, army);
      const step = () => {
        if (my !== job || !el.isConnected) return;               // stale (slider moved / re-render)
        const f = fc.run(10);
        const done = f.samples >= FORECAST_SAMPLES;
        paint(f, done);
        if (!done) setTimeout(step, 0);
      };
      step();
    }, 200);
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
    h('h2', {}, 'Stan armii', h('span', { class: 'sub' }, `${fmt(me.soldiers)} ${plural(me.soldiers, 'żołnierz', 'żołnierzy', 'żołnierzy')}`)),
    h('div', { class: 'counters' },
      counter('hire-mil', 'c-pop', 'Koszary', fmt(barracks)),
      counter('attack', 'c-mil', 'W natarciu', fmt(game!.attackTotal())),
      counter('military', 'c-accent', 'Wojskowość', fmt2(me.sciences[4].value))),
    noDef ? h('p', { class: 'bad row nowrap' }, ic('alert', 18), 'Nikt nie dowodzi obroną – bronić będzie Kapral z łapanki (umiejętność 0). Daj komuś rozkaz „Obrona”.') : null,
    me.soldiers === 0 ? h('div', { class: 'row' }, h('span', { class: 'hint grow' }, 'Nie masz żołnierzy.'), h('button', { class: 'chip', onclick: () => goTab('eco') }, ic('hire-mil', 15), 'Zwerbuj w Gospodarce')) : null);
  const fronts = h('div', { class: 'card' }, h('h2', {}, 'Fronty', h('span', { class: 'sub' }, `${nbs.length} ${plural(nbs.length, 'granica', 'granice', 'granic')}`)), frontsList(th));
  const list = h('div', { class: 'stack' });
  const initial = (n: string) => n.trim().split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
  for (const g of gens) {
    const stat = (v: Node | number | string, l: string, cls = '') => h('span', { class: cls }, h('b', {}, v), h('i', {}, l));
    const orderBtn = (o: Order) => h('button', { class: `chip ${g.order === o ? `on ${o}` : ''}`, 'aria-pressed': g.order === o, onclick: () => { const e = orderCmd(g.id, o); if (e) toast(e, 'bad'); refresh(); } }, ic(ORDER_ICON[o], 15), ORDER_PL[o]);
    const card = h('div', { class: `gen ${g.order === 'attack' ? 'active attack' : g.order === 'defence' ? 'active' : ''}` },
      h('div', { class: 'who' },
        h('span', { class: 'avatar', style: `background:${me.color}` }, initial(g.name)),
        h('div', { class: 'grow' }, h('b', {}, g.name), h('div', { class: 'lbl' }, `${g.age} lat · rozkaz: ${ORDER_PL[g.order]}${g.order === 'attack' ? ` na ${st.countries[g.target]?.name}` : ''}`)),
        h('button', { class: 'small ghost', title: 'Zwolnij', 'aria-label': `Zwolnij ${g.name}`, onclick: () => { if (confirm(`Zwolnić dowódcę ${g.name}?`)) { fireCmd(g.id); refresh(); } } }, ic('close', 16))),
      h('div', { class: 'stats' },
        stat(g.skill, 'umiej.'), stat(g.speed, 'szybk.'), stat(g.wit, 'intel.'), stat(g.morale, 'morale', g.morale < 50 ? 'bad' : ''),
        stat(g.age >= 60 ? ic('alert', 16, 'c-mil') : ic('check', 16, 'c-land'), g.age >= 60 ? 'stary' : 'zdrowy')),
      h('div', { class: 'orders' }, h('span', { class: 'lbl' }, 'Rozkaz'), orderBtn('study'), orderBtn('train'), orderBtn('rest'), orderBtn('defence')),
      nbs.length ? h('div', { class: 'orders' }, h('span', { class: 'lbl' }, 'Natarcie na'),
        ...nbs.map((k) => {
          const lvl = th.per.get(k)?.level ?? 0;
          return h('button', { class: `chip ${g.order === 'attack' && g.target === k ? 'on attack' : ''}`, 'aria-pressed': g.order === 'attack' && g.target === k, title: `zagrożenie: ${THREAT_LABEL[lvl as ThreatLevel]}`,
            onclick: () => { const e = orderCmd(g.id, 'attack', k, g.order === 'attack' ? g.army : Math.floor(game!.barracks() / 2)); if (e) toast(e, 'bad'); refresh(); } },
            ic('attack', 15), st.countries[k].name);
        })) : null);
    if (g.order === 'attack') {
      const max = barracks + g.army;
      const tgt = st.countries[g.target];
      const lbl = h('div', { class: 'hint' });
      const fc = forecastBox(g.id);
      const upd = (n: number) => { lbl.textContent = `Jeśli wygra, zajmie do ${fmt(landGain(g.speed, n))} km² z ${fmt(tgt.territory)} km² państwa ${tgt.name}.`; fc.update(n); };
      const inp = numberInput(g.army, 0, max) as HTMLInputElement;
      const sl = slider(g.army, 0, max, 1, (v) => { inp.value = String(v); upd(v); });
      inp.oninput = () => { sl.value = inp.value; upd(Number(inp.value)); };
      const apply = (n: number) => { orderCmd(g.id, 'attack', g.target, n); refresh(); };
      upd(g.army);
      card.append(h('div', { class: 'army' },
        h('div', { class: 'row between' }, h('span', { class: 'lbl' }, `Plan natarcia: ${tgt.name}`), h('span', { class: 'tag' }, `maks. ${fmt(max)}`)), sl,
        h('div', { class: 'row' }, inp, h('button', { class: 'small primary', onclick: () => apply(Number(inp.value)) }, 'Ustaw'),
          h('button', { class: 'small', title: 'Ilu trzeba, by zająć całe państwo', onclick: () => apply(Math.min(max, game!.soldiersToTake(g.id, g.target, 0))) }, ic('skull', 15), 'Zabij'),
          h('button', { class: 'small', title: 'Ilu trzeba, by zostawić 1 km²', onclick: () => apply(Math.min(max, game!.soldiersToTake(g.id, g.target, 1))) }, 'Minimalizuj')), lbl, fc.el));
    }
    list.append(card);
  }
  if (!gens.length) list.append(h('div', { class: 'card flat' }, h('div', { class: 'row nowrap' }, ic('general', 28, 'c-accent'), h('p', {}, 'Nie masz dowódców. Żołnierze walczą tylko pod dowódcą – zatrudnij go zawczasu i każ mu się uczyć.'))));
  if (gens.length > 1) list.append(h('div', { class: 'row' }, h('button', { class: 'small ghost', onclick: () => { for (const g of gens) if (g.order !== 'defence') orderCmd(g.id, 'rest'); refresh(); } }, ic('rest', 15), 'Wszyscy poza obrońcą odpoczywają')));

  // hiring
  const p = { age: 20, skill: 1, wit: 5, speed: 1, name: '' };
  const costEl = h('b', { class: 'big' });
  const upd = () => {
    const c = generalCost(st, p.age, p.skill, p.wit, p.speed);
    const have = eco.spendable(me);
    costEl.textContent = c > have ? `${fmt(c)} zł (brakuje ${fmt(c - have)})` : `${fmt(c)} zł`;
    costEl.className = `big ${c > have ? 'bad' : 'good'}`;
  };
  const param = (label: string, key: 'age' | 'skill' | 'wit' | 'speed', min: number, max: number, hint: string) => {
    const val = h('b', { class: 'big' }, String(p[key]));
    return h('div', { class: 'opt' }, h('label', { class: 'row between' }, h('span', {}, label), val), slider(p[key], min, max, 1, (v) => { p[key] = v; val.textContent = String(v); upd(); }), h('div', { class: 'hint' }, hint));
  };
  const nameInp = h('input', { type: 'text', placeholder: 'nazwisko (opcjonalnie)', maxlength: 20 }) as HTMLInputElement;
  const err = game!.canHire();
  const hire = h('details', { open: gens.length === 0 }, h('summary', {}, `Zatrudnij dowódcę (${gens.length}/${st.maxGenerals})`),
    h('div', { class: 'stack' },
      h('div', { class: 'lbl' }, 'Ankieta kandydata'),
      param('Wiek', 'age', 15, 60, 'Starszy jest tańszy; po 60. roku może umrzeć w każdej chwili.'),
      param('Umiejętność', 'skill', 1, 30, 'Zna więcej manewrów. Rośnie przez naukę i w bitwach.'),
      param('Inteligencja', 'wit', 2, 5, 'O tyle rośnie umiejętność za każdy rok nauki.'),
      param('Szybkość', 'speed', 1, 20, 'Działa wcześniej, okopuje się w obronie, zdobywa więcej ziemi.'),
      nameInp,
      h('div', { class: 'row between' }, h('span', { class: 'lbl' }, 'Koszt'), costEl),
      h('div', { class: 'hint' }, `Masz ${fmt(eco.spendable(me))} zł${me.virtualMoney ? ' z wirtualnymi' : ''}.`),
      err ? h('p', { class: 'bad' }, err) : null,
      h('button', { class: 'primary', disabled: !!err, onclick: () => {
        const e = hireGenCmd({ ...p, name: nameInp.value });
        if (e) toast(e, 'bad'); else toast('Dowódca zatrudniony – zaczyna naukę.');
        refresh();
      } }, ic('general'), 'Zatrudnij')));
  main.append(h('div', { class: 'grid2' }, h('div', { class: 'stack' }, summary, list), h('div', { class: 'stack' }, fronts, h('div', { class: 'card' }, hire))));
  upd();
}

// ------------------------------------------------------------------ moduł „Stan badań” (ekran główny)
function researchModule() {
  const me = game!.me;
  const pot = eco.research(me);
  const soon = me.sciences.filter((_, s) => sciEta(me, s, pot) === 1).length;
  const sub = me.scientists === 0 ? h('span', { class: 'tag muted' }, 'brak naukowców')
    : me.freeSci > 0 ? h('span', { class: 'tag warn' }, ic('sci', 13), `${fmt(me.freeSci)} ${plural(me.freeSci, 'wolny', 'wolnych', 'wolnych')}`)
      : h('span', { class: 'tag' }, ic('sci', 13), `${fmt(me.scientists)} przy pracy`);
  const rows = me.sciences.map((sc, s) => {
    const yrs = sciEta(me, s, pot);
    return h('button', { class: `rs-row ${sc.workers ? '' : 'idle'}`, style: `--dom:${SCI_DOM[s]}`, title: `${SCI_NAMES[s]}: poziom ${sc.level}, ${fmt(sc.workers)} naukowców · przejdź do Nauki`,
      'aria-label': `${SCI_NAMES[s]}, poziom ${sc.level}`, onclick: () => goTab('sci') },
      ic(SCI_ICON[s], 15, 'ico'), h('span', { class: 'nm' }, SCI_SHORT[s]), h('span', { class: 'lv' }, sc.level),
      sciBar(me, s, pot).el,
      h('span', { class: `eta ${yrs === 1 ? 'good' : ''}` }, isFinite(yrs) ? (yrs === 1 ? 'w tym roku' : `${yrs} ${plural(yrs, 'rok', 'lata', 'lat')}`) : '—'));
  });
  return h('section', { class: 'card research-mod', 'aria-label': 'Stan badań' },
    h('div', { class: 'rs-head' }, h('h2', {}, 'Stan badań'), sub,
      soon ? h('span', { class: 'tag good' }, `${soon} ${plural(soon, 'odkrycie', 'odkrycia', 'odkryć')} w tym roku`) : null,
      h('button', { class: 'chip', onclick: () => goTab(me.scientists ? 'sci' : 'eco') }, me.scientists ? 'Do nauki' : 'Zatrudnij', ic('chevron', 14))),
    h('div', { class: 'rs-rows' }, ...rows));
}

// ------------------------------------------------------------------ moduł „Armia i dowództwo” (ekran główny)
function armyModule(th: Threat) {
  const st = game!.state, me = game!.me;
  const gens = generalsOf(st, me.id);
  const barracks = game!.barracks(), inAttack = game!.attackTotal();
  const defG = gens.find((g) => g.order === 'defence');
  const noDef = gens.length > 0 && !defG && me.soldiers > 0;
  const cnt = (ico: IconName, cls: string, lbl: string, v: string, title: string) => h('div', { class: 'am-c', title }, h('span', { class: 'lbl' }, lbl), h('b', { class: cls }, ic(ico, 15), v));
  const genRow = (g: typeof gens[number]) => {
    const tgt = g.order === 'attack' ? st.countries[g.target] : null;
    return h('button', { class: `am-gen ${g.order}`, onclick: () => goTab('army'), title: `${g.name}: umiejętność ${g.skill}, szybkość ${g.speed}, inteligencja ${g.wit}, morale ${g.morale}, ${g.age} lat`,
      'aria-label': `${g.name}, rozkaz ${ORDER_PL[g.order]}${tgt ? ` na ${tgt.name}` : ''}` },
      h('span', { class: 'av', style: `background:${me.color}` }, g.name.trim().split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase()),
      h('span', { class: 'nm' }, g.name),
      h('span', { class: `ord ${g.order}` }, ic(ORDER_ICON[g.order], 14), tgt ? `${ORDER_PL[g.order]}: ${tgt.name}` : ORDER_PL[g.order]),
      h('span', { class: 'st' }, tgt ? `${fmt(g.army)} żołn.` : `umiej. ${g.skill}`),
      h('span', { class: `mo ${g.morale < 50 ? 'bad' : ''}`, title: 'morale' }, `${g.morale}`));
  };
  const lvl = th.level;
  return h('section', { class: `card army-mod ${noDef ? 'alert' : ''}`, 'aria-label': 'Armia i dowództwo' },
    h('div', { class: 'rs-head' }, h('h2', {}, 'Armia i dowództwo'),
      lvl >= 2 ? threatTag(lvl) : null,
      h('span', { class: 'tag' }, ic('general', 13), `${gens.length} ${plural(gens.length, 'dowódca', 'dowódców', 'dowódców')}`),
      h('button', { class: 'chip', onclick: () => goTab('army') }, 'Do armii', ic('chevron', 14))),
    h('div', { class: 'am-counters' },
      cnt('hire-mil', 'c-pop', 'Żołnierze', fmt(me.soldiers), 'Wszyscy żołnierze państwa'),
      cnt('defence', 'c-land', 'Koszary', fmt(barracks), 'Żołnierze, którzy nie idą do ataku – bronią kraju'),
      cnt('attack', 'c-mil', 'W natarciu', fmt(inAttack), 'Żołnierze w armiach ataku'),
      cnt('military', 'c-accent', 'Wojskowość', fmt2(me.sciences[4].value), 'Siła każdego żołnierza (100 = bazowa)')),
    gens.length ? h('div', { class: 'am-gens' }, ...gens.map(genRow))
      : h('p', { class: 'hint' }, me.soldiers ? 'Brak dowódców – żołnierze nie zaatakują, a obroną dowodzi Kapral z łapanki.' : 'Brak dowódców i żołnierzy.'),
    noDef ? h('p', { class: 'bad row nowrap am-warn' }, ic('alert', 16), 'Nikt nie dowodzi obroną – wyznacz dowódcę z rozkazem „Obrona”.')
      : defG ? h('p', { class: 'hint am-warn' }, ic('defence', 14), `Obroną dowodzi ${defG.name} (szybkość ${defG.speed}).`) : null);
}

// ------------------------------------------------------------------ WORLD (wywiad)
function tabWorld(main: HTMLElement, th: Threat) {
  const st = game!.state, me = game!.me;
  const nbs = game!.neighbours(me.id);
  const showAll = st.settings.difficulty === 0;
  const others = st.countries.filter((c): c is Country => !!c && c.alive && c.id !== me.id);
  others.sort((a, b) => Number(nbs.includes(b.id)) - Number(nbs.includes(a.id)) || b.territory - a.territory);
  const trend = (d: number) => (d ? h('span', { class: `trend ${d > 0 ? 'good' : 'bad'}` }, signed(d)) : '');
  const unknown = () => h('span', { class: 'muted', title: 'poza zasięgiem wywiadu' }, '—');
  const row = (c: Country) => {
    const vis = c.id === me.id || nbs.includes(c.id) || showAll;
    const lvl = th.per.get(c.id)?.level;
    return h('tr', { class: `${selCountry === c.id ? 'sel' : ''} clickable`, onclick: () => { selCountry = c.id; render(); } },
      h('td', {}, h('span', { class: 'cell' }, c.id === me.id ? ic('flag', 15, 'c-accent') : h('span', { class: 'swatch', style: `background:${c.color}` }), h('span', {}, c.name))),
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
  const mv = makeMap(game!, { showAll, legend: true, grid: true, frame: true, threat: threatIds(th), title: `Mapa operacyjna · ${alive} ${plural(alive, 'państwo', 'państwa', 'państw')}`, onPick: (cid) => { selCountry = cid; render(); } });
  if (selCountry) mv.draw(selCountry);
  const total = st.map.w * st.map.h;
  const share = me.territory / total * 100;
  const detail = selCountry && selCountry !== me.id && st.countries[selCountry]?.alive ? (() => {
    const c = st.countries[selCountry];
    const known = nbs.includes(c.id) || showAll;
    const lvl = th.per.get(c.id)?.level;
    return h('div', { class: 'card brief' }, h('h2', {}, `Teczka: ${c.name}`, h('span', { class: 'sub' }, known ? `${fmt(c.territory)} km²` : '')),
      !known ? stamp('Tajne', 'secret', 'corner') : null,
      known ? h('div', { class: 'kv' },
        h('span', {}, 'Ludność'), h('span', {}, fmt(eco.population(c))),
        h('span', {}, 'Nastawienie do ciebie'), h('span', {}, attWidget(c.attitude[me.id] ?? 100)),
        lvl !== undefined ? h('span', {}, 'Zagrożenie') : '', lvl !== undefined ? h('span', {}, threatTag(lvl)) : '',
        h('span', {}, 'Zniszczone państwa'), h('span', {}, c.destroyed),
        showAll ? h('span', {}, 'Charakter') : '', showAll ? h('span', {}, AI_TYPES[c.aiType]) : '',
        h('span', {}, 'Wspólna granica'), h('span', {}, nbs.includes(c.id) ? 'tak' : 'nie')) : h('p', { class: 'muted' }, 'Brak wspólnej granicy – wywiad nie ma danych.'),
      nbs.includes(c.id) ? h('div', { class: 'row' }, h('button', { class: 'small', onclick: () => goTab('army') }, ic('attack', 15), 'Rozkazy ataku')) : null);
  })() : null;
  const intel = h('div', { class: 'card intel' }, h('h2', {}, 'Wywiad', h('span', { class: 'sub' }, 'wskaźnik = nastawienie do ciebie')),
        h('div', { class: 'scroll-x' }, h('table', { class: 'ctab' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Państwo'), h('th', { class: 'num' }, 'km²'), h('th', { class: 'num hide-sm' }, 'Ludność'), h('th', {}, 'Nastawienie'), h('th', {}, 'Zagrożenie'))),
          h('tbody', {}, ...shown.map(row)))),
        hidden > 0 || intelAll ? h('button', { class: 'chip more', 'aria-expanded': intelAll, onclick: () => { intelAll = !intelAll; render(); } },
          intelAll ? 'Zwiń do 5 państw' : `Pokaż wszystkie (${fmt(hidden)} więcej)`, ic('chevron', 14, intelAll ? 'up' : 'down')) : null);
  main.append(h('div', { class: 'layout home world' },
    h('div', { class: 'mapcol stack' }, alertBar(th), mv.wrap,
      h('div', { class: 'card flat' }, h('div', { class: 'kv' },
        h('span', {}, 'Państw na mapie'), h('span', {}, `${alive} z ${st.settings.nCountries}`),
        h('span', {}, 'Twój udział w mapie'), h('span', {}, `${share.toFixed(1)} %`)), bar(share, 'land')),
      detail),
    h('div', { class: 'stack infocol' }, playersCard(), reportSection(), researchModule(), armyModule(th),
      DEBUG && players.length <= 1 ? debugPanel(game!, () => { const r = cmd({ t: 'debug', country: game!.me, generals: generalsOf(game!.state, game!.me.id) }); render(); toast(r.ok ? 'Panel testowy: zastosowano.' : (r.error ?? ''), r.ok ? '' : 'bad'); }) : null),
    h('div', { class: 'stack intelcol' }, intel)));
}

function showHelp() {
  sheet(h('div', { html: HELP_HTML }), true);
}
function showAbout() {
  sheet(h('div', { html: aboutHtml() }), true);
}

// ------------------------------------------------------------------ podsumowanie partii (koniec gry)
type ChartKey = 'territory' | 'pop' | 'peasants' | 'soldiers' | 'scientists' | 'harvest' | 'grain' | 'money' | `sci${0 | 1 | 2 | 3 | 4 | 5}`;
const CHART_PARAMS: { key: ChartKey; label: string; unit: string }[] = [
  { key: 'territory', label: 'Terytorium', unit: 'km²' },
  { key: 'pop', label: 'Ludność', unit: 'os.' },
  { key: 'peasants', label: 'Chłopi', unit: 'os.' },
  { key: 'soldiers', label: 'Żołnierze', unit: 'os.' },
  { key: 'scientists', label: 'Naukowcy', unit: 'os.' },
  { key: 'harvest', label: 'Zbiory', unit: 't' },
  { key: 'grain', label: 'Zapas zboża', unit: 't' },
  { key: 'money', label: 'Skarbiec', unit: 'zł' },
  ...SCI_NAMES.map((n, i) => ({ key: `sci${i}` as ChartKey, label: `Poziom: ${SCI_SHORT[i].toLowerCase()}`, unit: 'poz.' })),
];

function endScreen() {
  document.body.className = '';
  const st = game!.state, me = game!.me;
  app.innerHTML = '';
  const out = !st.over && !me.alive;   // eliminated, the game goes on without me
  const won = st.over && st.winner === me.id;
  const draw = st.over && st.winner === -1;
  const title = won ? 'Zwycięstwo' : draw ? 'Pat' : 'Porażka';
  const text = out ? `Twoje państwo zostało zniszczone w roku ${chronicleOf(st).countries[me.id]?.destroyedYear || st.year}. Partia toczy się dalej bez ciebie.` : won ? `Zjednoczyłeś całą mapę w roku ${st.year}.` : st.winner > 0 && st.winner !== me.id && me.alive
    ? `Państwo ${st.countries[st.winner].name} zajęło całą mapę.` : draw ? 'Minęło 119 lat bez rozstrzygnięcia.' :
      `Twoje państwo zostało zniszczone w roku ${chronicleOf(st).countries[me.id]?.destroyedYear || st.year}. Minuta ciszy dla poległych…`;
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
      h('div', { class: 'grow' }, h('div', { class: 'lbl' }, `Raport końcowy · ${me.name} · rok ${st.year}`), h('h1', {}, title), h('p', {}, text)),
      won ? h('div', { class: 'scorebox' }, h('div', { class: 'lbl' }, 'Wynik'), h('div', { class: 'score' }, fmt(score(st, me.id)))) : null),
    stamp(won ? 'Operacja zakończona' : draw ? 'Rozejm' : 'Państwo utracone', won ? 'ok' : draw ? 'order' : 'secret', 'corner'),
    won ? h('p', { class: 'hint' }, `Wynik = ((liczba państw ${st.settings.nCountries} + zniszczone ${me.destroyed})² × (150 − rok ${st.year}) + suma poziomów nauk ${sciSum})${st.saves ? ` ÷ (zapisy ${st.saves} + 1)` : ''}.`) : null);

  // --- my balance
  const balance = h('section', { class: 'card' }, h('h2', {}, 'Bilans twojego państwa'),
    h('div', { class: 'counters endc' },
      tile('Lata rządów', yearsPlayed, mine.destroyedYear ? `zniszczone w roku ${mine.destroyedYear}` : 'do końca partii'),
      tile('Ziemia na koniec', `${fmt(me.territory)} km²`, `najwięcej ${fmt(mine.peakTerritory)} km² (rok ${mine.peakTerritoryYear || '—'})`, 'c-land'),
      tile('Ludność – szczyt', fmt(mine.peakPop), mine.peakPopYear ? `rok ${mine.peakPopYear}` : ''),
      tile('Armia – szczyt', fmt(mine.peakSoldiers), mine.peakSoldiersYear ? `rok ${mine.peakSoldiersYear}` : '', 'c-mil'),
      tile('Zebrane zboże', `${fmt(totalHarvest)} t`, 'łącznie przez całą partię'),
      tile('Suma poziomów nauk', bestLevels.reduce((a, x) => a + x, 0), bestLevels.join(' · '), 'c-sci'),
      tile('Bitwy', fought, `wygrane ${mine.battlesWon} · przegrane ${mine.battlesLost} · remisy ${mine.battlesDrawn}`),
      tile('Skuteczność w bitwach', fought ? `${Math.round(mine.battlesWon / fought * 100)}%` : '—', `ataki ${mine.attacks} · obrony ${mine.defences}`),
      tile('Ziemia zdobyta', `${fmt(mine.landWon)} km²`, `stracona ${fmt(mine.landLost)} km²`, 'c-land'),
      tile('Straty własne', fmt(mine.soldiersLost), `pokonanych wrogów ${fmt(mine.enemiesKilled)}`, 'c-mil'),
      tile('Zniszczone państwa', me.destroyed),
      tile('Największa bitwa', mine.biggestBattle ? fmt(mine.biggestBattle) : '—', mine.biggestBattle ? `żołnierzy po obu stronach, rok ${mine.biggestBattleYear}` : 'bez bitew')));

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
    const meta = CHART_PARAMS.find((x) => x.key === param)!;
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
      series.push({ id: c.id, name: c.name + (nickOf.has(c.id) ? ` (${nickOf.get(c.id)})` : ''), color: c.color, values, me: c.id === me.id, dead: r.destroyedYear || undefined });
    }
    chart.set(series, allYears, meta.unit);
    legend.innerHTML = '';
    for (const s of [...series].sort((a, b) => Number(!!b.me) - Number(!!a.me))) legend.append(h('span', { class: `lg ${s.me ? 'me' : ''} ${s.dead ? 'dead' : ''}` }, h('i', { style: `background:${s.color}` }), s.name));
  };
  const sel = h('select', { 'aria-label': 'Parametr wykresu', onchange: (e: Event) => { param = (e.target as HTMLSelectElement).value as ChartKey; paint(); } },
    ...CHART_PARAMS.map((x) => h('option', { value: x.key }, x.label))) as HTMLSelectElement;
  const filt = h('div', { class: 'seg' }, ...([['all', 'Wszystkie'], ['alive', 'Żywe'], ['nb', 'Sąsiedzi'], ['humans', 'Gracze']] as const)
    .filter(([k]) => (k !== 'nb' || nb.size) && (k !== 'humans' || players.length > 1))
    .map(([k, l]) => h('button', { class: filter === k ? 'on' : '', 'aria-pressed': String(filter === k), onclick: (e: Event) => {
      filter = k; for (const b of (e.currentTarget as HTMLElement).parentElement!.children) { b.classList.toggle('on', b === e.currentTarget); b.setAttribute('aria-pressed', String(b === e.currentTarget)); } paint();
    } }, l)));
  const legend = h('div', { class: 'chart-legend' });
  const charts = h('section', { class: 'card' }, h('h2', {}, 'Wykresy rozwoju'),
    h('div', { class: 'row chart-ctl' }, sel, filt), chart.el, legend,
    allYears.length < 2 ? h('p', { class: 'hint' }, 'Za mało lat na wykres.') : null);

  // --- final table of all countries
  const rows = st.countries.filter((c): c is Country => !!c).map((c) => ({ c, r: ch.countries[c.id] }));
  rows.sort((x, y) => Number(y.c.alive) - Number(x.c.alive) || y.c.territory - x.c.territory || y.r.destroyedYear - x.r.destroyedYear || y.r.peakTerritory - x.r.peakTerritory);
  const table = h('section', { class: 'card' }, h('h2', {}, 'Tabela końcowa'),
    h('div', { class: 'tablewrap' }, h('table', { class: 'ctab endtab' },
      h('thead', {}, h('tr', {}, h('th', { class: 'num' }, '#'), h('th', {}, 'Państwo'), h('th', {}, 'Los'), h('th', { class: 'num' }, 'km²'), h('th', { class: 'num' }, 'Max km²'),
        h('th', { class: 'num' }, 'Bitwy W/P/R'), h('th', { class: 'num' }, 'Ziemia +/−'), h('th', { class: 'num' }, 'Straty'), h('th', { class: 'num' }, 'Zniszczył'), h('th', { class: 'num' }, 'Nauki Σ'))),
      h('tbody', {}, ...rows.map(({ c, r }, i) => {
        const fate = c.alive ? (st.winner === c.id ? 'zwycięzca' : 'przetrwało') : `zniszczone r. ${r.destroyedYear || '?'}${r.destroyedBy ? ` – ${st.countries[r.destroyedBy]?.name}` : ''}`;
        const last = (st.stats[c.id] ?? []).filter((p) => p.sci).pop();
        const sci = (last?.sci ?? c.sciences.map((x) => x.level)).reduce((a, x) => a + x, 0);
        return h('tr', { class: `${c.id === me.id ? 'me' : ''} ${c.alive ? '' : 'dead'}` },
          h('td', { class: 'num' }, i + 1),
          h('td', {}, h('span', { class: 'flag', style: `background:${c.color}` }), ' ', c.name, nickOf.has(c.id) ? h('span', { class: 'muted' }, ` · ${nickOf.get(c.id)}`) : c.human ? null : h('span', { class: 'muted' }, ' · komputer')),
          h('td', {}, fate),
          h('td', { class: 'num' }, fmt(c.territory)), h('td', { class: 'num' }, fmt(r.peakTerritory)),
          h('td', { class: 'num' }, `${r.battlesWon}/${r.battlesLost}/${r.battlesDrawn}`),
          h('td', { class: 'num' }, `+${fmt(r.landWon)} / −${fmt(r.landLost)}`),
          h('td', { class: 'num' }, fmt(r.soldiersLost)), h('td', { class: 'num' }, c.destroyed), h('td', { class: 'num' }, sci));
      })))));

  // --- chronicle of key events
  const evs = [...ch.events].sort((x, y) => x.year - y.year);
  const nm = (id?: number) => (id ? st.countries[id]?.name ?? '?' : '');
  const chron = h('section', { class: 'card' }, h('h2', {}, 'Kronika wojny'),
    evs.length ? h('ol', { class: 'chron' }, ...evs.map((e) => h('li', { class: e.a === me.id || e.b === me.id ? 'me' : '' },
      h('span', { class: 'yr' }, `rok ${e.year}`),
      h('span', {}, e.kind === 'destroyed' ? `Upadek państwa ${nm(e.a)}${e.b ? ` – ostatnią ziemię zajęło ${nm(e.b)}` : ''}.`
        : e.kind === 'bigBattle' ? `Największa bitwa dotąd: ${nm(e.a)} atakuje ${nm(e.b)} (${fmt(e.n ?? 0)} żołnierzy).` : ''))))
      : h('p', { class: 'hint' }, 'Kronika jest prowadzona od tej wersji gry – w starszych partiach może być pusta.'));

  const mv = makeMap(game!, { showAll: true, grid: true, frame: true, title: `Stan końcowy · rok ${st.year}` });
  const actions = h('div', { class: 'row' }, h('button', { class: 'primary xl', onclick: () => { closeGame(); lobby(); } }, ic('go'), 'Moje partie'),
    h('button', { onclick: () => { closeGame(); startScreen(); } }, ic('world'), 'Nowa partia'),
    out ? h('button', { class: 'ghost', onclick: async () => { if (!confirm('Opuścić tę partię na stałe?')) return; try { await api.leave(gameId); } catch (e) { toast(errMsg(e), 'bad'); } closeGame(); lobby(); } }, 'Opuść partię') : null);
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
  const rowPass2 = h('div', { class: 'opt', hidden: true }, h('label', { for: 'a-pass2' }, 'Powtórz hasło'), pass2);
  let inviteOnly = !!linkCode;
  const code = h('input', { type: 'text', autocomplete: 'off', maxlength: 64, id: 'a-code', name: 'code', autocapitalize: 'off', spellcheck: false, value: linkCode }) as HTMLInputElement;
  const rowCode = h('div', { class: 'opt', hidden: true }, h('label', { for: 'a-code' }, 'Kod zaproszenia'), code);
  const submit = h('button', { class: 'primary xl', type: 'submit' }, ic('go'), 'Zaloguj') as HTMLButtonElement;
  const sw = h('button', { type: 'button', class: 'ghost' }, 'Nie masz konta? Załóż je') as HTMLButtonElement;
  const title = h('h2', {}, 'Logowanie');
  const LOGIN_HINT = 'Partie, profil i statystyki są zapisane na serwerze, więc zalogujesz się z każdego urządzenia.';
  const hint = h('p', { class: 'hint' }, LOGIN_HINT);
  const setMode = (m: typeof mode) => {
    mode = m; msg.textContent = '';
    title.textContent = m === 'login' ? 'Logowanie' : 'Nowe konto';
    submit.lastChild!.textContent = m === 'login' ? 'Zaloguj' : 'Załóż konto';
    sw.textContent = m === 'login' ? 'Nie masz konta? Załóż je' : 'Masz już konto? Zaloguj się';
    rowPass2.hidden = m === 'login';
    rowCode.hidden = m === 'login' || !inviteOnly;
    pass.autocomplete = m === 'login' ? 'current-password' : 'new-password';
    hint.textContent = m === 'login' ? LOGIN_HINT
      : `${inviteOnly ? 'Konta zakłada się na razie tylko z zaproszeniem. ' : ''}Nick: 3–20 znaków (litery, cyfry, _ lub -). Po nim inni gracze mogą cię zaprosić do partii. Hasło: co najmniej 6 znaków.`;
  };
  sw.onclick = () => setMode(mode === 'login' ? 'register' : 'login');
  const form = h('form', { class: 'card stack auth', novalidate: true },
    title, hint,
    h('div', { class: 'opt' }, h('label', { for: 'a-nick' }, 'Nick'), nick),
    h('div', { class: 'opt' }, h('label', { for: 'a-pass' }, 'Hasło'), pass),
    rowPass2, rowCode, msg,
    h('div', { class: 'row' }, submit, sw),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'ghost small', onclick: () => showAbout() }, 'O grze i autorach oryginału'))) as HTMLFormElement;
  form.onsubmit = async (e) => {
    e.preventDefault();
    msg.textContent = '';
    if (mode === 'register' && pass.value !== pass2.value) { msg.textContent = 'Hasła się różnią.'; return; }
    submit.disabled = true;
    try {
      const r = mode === 'login' ? await api.login(nick.value.trim(), pass.value) : await api.register(nick.value.trim(), pass.value, code.value.trim());
      if (linkCode) history.replaceState(null, '', location.pathname);
      myNick = r.nick;
      const m = await api.me(); prefsCache = m.prefs ?? {};
      toast(mode === 'login' ? `Witaj, ${r.nick}!` : `Konto ${r.nick} utworzone.`);
      lobby();
    } catch (err) { msg.textContent = errMsg(err); submit.disabled = false; }
  };
  app.append(h('div', { class: 'start' },
    h('div', { class: 'hero' }, h('div', { class: 'lbl' }, 'Dowództwo naczelne · kontrola dostępu'), h('h1', {}, 'Commander'),
      h('p', {}, 'Turowa strategia o gospodarce, nauce i wojnie. Graj przeciw komputerowi albo zaproś innych dowódców na tę samą mapę.'),
      stamp('Tajne', 'secret', 'corner')),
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
const OUTCOME_PL: Record<string, string> = { won: 'zwycięstwo', lost: 'porażka', draw: 'remis', left: 'opuszczona' };
function topBar(active: 'lobby' | 'profile' | 'new') {
  return h('header', { class: 'top lobby-top' },
    h('div', { class: 'brand' }, ic('star', 18, 'c-accent'), h('span', { class: 'name' }, 'Commander')),
    h('nav', { class: 'lobby-nav', 'aria-label': 'Konto' },
      h('button', { class: active === 'lobby' ? 'on' : '', onclick: () => lobby() }, ic('flag', 16), 'Moje partie'),
      h('button', { class: active === 'profile' ? 'on' : '', onclick: () => profileScreen() }, ic('trophy', 16), 'Profil'),
      h('button', { class: active === 'new' ? 'on primary' : 'primary', onclick: () => startScreen() }, ic('world', 16), 'Nowa partia')),
    h('div', { class: 'hright' }, h('button', { class: 'small ghost', onclick: () => showAbout() }, 'O grze'),
      h('span', { class: 'tag' }, ic('general', 13), myNick),
      h('button', { class: 'small ghost', onclick: () => logout() }, 'Wyloguj')));
}
async function lobby() {
  document.body.className = '';
  closeGame();
  app.innerHTML = '';
  const main = h('main', { class: 'game lobby' }, h('p', { class: 'hint' }, 'Ładuję…'));
  app.append(topBar('lobby'), main);
  let games: GameListItem[] = [], invites: Invite[] = [];
  try { [games, invites] = await Promise.all([api.games(), api.invites()]); }
  catch (e) { if (e instanceof ApiError && e.code === 401) return authScreen(); main.innerHTML = ''; main.append(h('p', { class: 'bad' }, errMsg(e))); return; }
  main.innerHTML = '';
  const running = games.filter((g) => g.status === 'running'), ended = games.filter((g) => g.status !== 'running');
  if (invites.length) main.append(h('section', { class: 'card invites' }, h('h2', {}, 'Zaproszenia', h('span', { class: 'tag warn' }, invites.length)),
    ...invites.map((i) => h('div', { class: 'gl-row' },
      ic('flag', 18, 'c-accent'),
      h('div', { class: 'grow' }, h('b', {}, `${i.from} zaprasza cię do partii`),
        h('div', { class: 'hint' }, `rok ${i.year} · ${i.n} państw · mapa ${i.size}×${i.size} · gracze: ${i.players.map((x) => `${x.nick} (${x.countryName})`).join(', ')}`)),
      h('button', { class: 'primary small', onclick: () => joinScreen(i) }, 'Wybierz państwo'),
      h('button', { class: 'small ghost', onclick: async () => { try { await api.decline(i.id); toast('Zaproszenie odrzucone.'); lobby(); } catch (e) { toast(errMsg(e), 'bad'); } } }, 'Odrzuć')))));
  const row = (g: GameListItem) => {
    const multi = g.players.length > 1;
    const state = g.status === 'abandoned' ? 'opuszczona' : g.over ? (g.won ? 'zwycięstwo' : g.winner === -1 ? 'remis' : 'koniec') : !g.country.alive ? 'twoje państwo zniszczone'
      : g.ready ? (g.waiting.length ? `czekasz na: ${g.waiting.join(', ')}` : 'przeliczanie…') : 'twój ruch';
    const cls = g.status === 'running' && g.country.alive && !g.ready ? 'yours' : '';
    return h('button', { class: `gl-row game-row ${cls}`, onclick: () => openGame(g.id), 'aria-label': `Partia ${g.id}: ${g.country.name}, rok ${g.year}` },
      h('span', { class: 'flag', style: `background:${g.country.color}` }),
      h('div', { class: 'grow' },
        h('b', {}, `${g.country.name}`, h('span', { class: 'muted' }, ` · rok ${g.year} · ${fmt(g.country.territory)} km²`)),
        h('div', { class: 'hint' }, `${g.n} państw · mapa ${g.size}×${g.size}` + (multi ? ` · gracze: ${g.players.map((x) => x.you ? 'ty' : x.nick).join(', ')}` : ' · przeciw komputerowi'))),
      multi ? h('span', { class: 'tag' }, ic('general', 13), g.players.length) : null,
      h('span', { class: `tag ${cls ? 'good' : g.over && g.won ? 'good' : ''}` }, state),
      ic('chevron', 16, 'chev'));
  };
  main.append(h('section', { class: 'card' }, h('h2', {}, 'Trwające partie', h('span', { class: 'sub' }, `${running.length}`)),
    running.length ? h('div', { class: 'gl' }, ...running.map(row)) : h('p', { class: 'hint' }, 'Nie masz trwających partii.'),
    h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => startScreen() }, ic('world'), 'Nowa partia'))));
  if (ended.length) main.append(h('details', { class: 'card' }, h('summary', {}, `Zakończone (${ended.length})`), h('div', { class: 'gl' }, ...ended.map(row))));
}

/** Accepting an invitation: pick a free (computer) country on the map. */
async function joinScreen(inv: Invite) {
  let st: GameState;
  try { st = (await api.invite1(inv.id)).state; } catch (e) { toast(errMsg(e), 'bad'); return lobby(); }
  app.innerHTML = '';
  const g = new Game(st, 0);
  let chosen = 0;
  const info = h('div', { class: 'card flat brief' }, h('p', { class: 'hint' }, 'Wybierz państwo sterowane teraz przez komputer. Państwa graczy są zajęte.'));
  const ok = h('button', { class: 'primary xl', disabled: true, onclick: async () => {
    ok.disabled = true;
    try { const r = await api.accept(inv.id, chosen); toast('Dołączyłeś do partii.'); await openGame(r.game); } catch (e) { toast(errMsg(e), 'bad'); ok.disabled = false; }
  } }, ic('flag'), 'Dołącz') as HTMLButtonElement;
  const taken = new Map(inv.players.map((x) => [x.country, x.nick]));
  const mv = makeMap(g, { showAll: true, legend: false, grid: true, frame: true, title: `Partia gracza ${inv.from} · rok ${st.year}`, onPick: (cid) => {
    const c = st.countries[cid];
    info.innerHTML = '';
    if (!c?.alive || c.human) { chosen = 0; ok.disabled = true; info.append(h('p', { class: 'bad' }, `${c?.name ?? 'To państwo'} ${taken.has(cid) ? `należy do gracza ${taken.get(cid)}` : 'nie jest dostępne'}.`)); mv.draw(cid); return; }
    chosen = cid; ok.disabled = false;
    const nb = g.map.neighbourList(cid).length;
    info.append(h('div', { class: 'row' }, h('span', { class: 'flag', style: `background:${c.color}` }), h('b', { class: 'big' }, c.name.toUpperCase()),
      h('span', { class: 'tag' }, `${fmt(c.territory)} km²`), h('span', { class: 'tag' }, `${nb} ${plural(nb, 'sąsiad', 'sąsiadów', 'sąsiadów')}`),
      h('span', { class: 'tag' }, `${fmt(c.soldiers)} żołn.`), h('span', { class: 'tag' }, `${fmt(c.scientists)} nauk.`)),
      h('p', { class: 'hint' }, `Przejmujesz państwo w obecnym stanie (rok ${st.year}).`));
    ok.textContent = ''; ok.append(ic('flag'), `Dołącz jako ${c.name}`);
    mv.draw(cid);
  } });
  app.append(h('div', { class: 'start' },
    h('div', { class: 'stack tight' }, h('div', { class: 'lbl' }, `Zaproszenie od ${inv.from}`), h('h2', {}, 'Wybierz państwo')),
    mv.wrap, info, h('div', { class: 'row' }, ok, h('button', { class: 'ghost', onclick: () => lobby() }, 'Wstecz'))));
}

/** Players of the open game and their readiness (only shown in multiplayer). */
function playersCard() {
  if (players.length <= 1) return h('span', { id: 'pstrip', hidden: true });
  return h('section', { class: 'card players-card', id: 'pstrip', 'aria-label': 'Gracze w partii' },
    h('div', { class: 'rs-head' }, h('h2', {}, 'Gracze'), h('span', { class: 'sub' }, 'rok przelicza się, gdy wszyscy zakończą turę'),
      h('button', { class: 'chip', onclick: () => inviteSheet() }, ic('flag', 14), 'Zaproś')),
    h('div', { class: 'pl-rows' }, ...players.map((pl) => h('div', { class: `pl-row ${pl.alive ? '' : 'dead'}` },
      h('span', { class: 'flag', style: `background:${pl.color}` }),
      h('b', {}, pl.you ? `${pl.nick} (ty)` : pl.nick), h('span', { class: 'muted' }, pl.countryName ?? ''),
      h('span', { class: `tag ${!pl.alive ? 'muted' : pl.ready ? 'good' : 'warn'}` }, !pl.alive ? 'pokonany' : pl.ready ? 'gotowy' : 'wydaje rozkazy')))));
}
function inviteSheet() {
  const inp = h('input', { type: 'text', placeholder: 'nick gracza', maxlength: 20, autocapitalize: 'off', spellcheck: false, id: 'inv-nick' }) as HTMLInputElement;
  const msg = h('p', { class: 'hint' }, 'Zaproszony zobaczy zaproszenie po zalogowaniu i sam wybierze wolne państwo (sterowane dotąd przez komputer). Tury są równoczesne: rok przelicza się, gdy wszyscy gracze klikną „Koniec tury”.');
  let close = () => {};
  const send = h('button', { class: 'primary', onclick: async () => {
    const n = inp.value.trim(); if (!n) return;
    send.disabled = true;
    try { const r = await api.invite(gameId, n); toast(`Zaproszenie wysłane do ${r.nick}.`); close(); }
    catch (e) { msg.className = 'bad'; msg.textContent = errMsg(e); send.disabled = false; }
  } }, ic('flag'), 'Wyślij zaproszenie') as HTMLButtonElement;
  inp.onkeydown = (e) => { if (e.key === 'Enter') send.click(); };
  close = sheet(h('div', { class: 'stack' }, h('h2', {}, 'Zaproś gracza do tej partii'), h('div', { class: 'opt' }, h('label', { for: 'inv-nick' }, 'Nick'), inp), msg, h('div', { class: 'row' }, send)));
  setTimeout(() => inp.focus(), 0);
}

// ------------------------------------------------------------------ profil gracza i statystyki międzypartyjne
async function profileScreen(nick?: string) {
  document.body.className = '';
  closeGame();
  app.innerHTML = '';
  const main = h('main', { class: 'game lobby' }, h('p', { class: 'hint' }, 'Ładuję…'));
  app.append(topBar('profile'), main);
  let pr: Profile;
  try { pr = await api.profile(nick); } catch (e) { if (e instanceof ApiError && e.code === 401) return authScreen(); main.innerHTML = ''; main.append(h('p', { class: 'bad' }, errMsg(e))); return; }
  main.innerHTML = '';
  const k = (lbl: string, v: string | number, cls = '', title = '') => h('div', { class: 'counter', title }, h('span', { class: 'lbl' }, lbl), h('span', { class: `v ${cls}` }, String(v)));
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const since = new Date(pr.since).toLocaleDateString('pl-PL');
  const search = h('input', { type: 'text', placeholder: 'nick innego gracza', maxlength: 20, autocapitalize: 'off', spellcheck: false }) as HTMLInputElement;
  search.onkeydown = (e) => { if (e.key === 'Enter' && search.value.trim()) profileScreen(search.value.trim()); };
  const bw = pr.battlesWon + pr.battlesLost;
  main.append(
    h('section', { class: 'card brief profile-head' },
      h('div', { class: 'row' }, h('span', { class: 'avatar big' }, pr.nick.slice(0, 2).toUpperCase()),
        h('div', { class: 'grow' }, h('h2', {}, pr.nick), h('div', { class: 'hint' }, `w służbie od ${since} · ${pr.active} ${plural(pr.active, 'trwająca partia', 'trwające partie', 'trwających partii')}`)),
        nick && nick.toLowerCase() !== myNick.toLowerCase() ? h('button', { class: 'small ghost', onclick: () => profileScreen() }, 'Mój profil') : null),
      stamp(rankOf(pr), 'order', 'corner')),
    h('section', { class: 'card' }, h('h2', {}, 'Bilans kariery'),
      h('div', { class: 'counters six' },
        k('Rozegrane', pr.finished, '', 'zakończone partie (wygrane, przegrane, remisy, opuszczone)'),
        k('Zwycięstwa', pr.won, 'c-land'), k('Porażki', pr.lost, 'c-mil'), k('Remisy', pr.draw),
        k('Skuteczność', pr.finished ? pct(pr.winRate) : '—', pr.winRate >= 0.5 ? 'c-land' : ''),
        k('Najlepszy wynik', pr.bestScore ? fmt(pr.bestScore) : '—', 'c-accent', 'punkty za zwycięstwo'))),
    h('div', { class: 'grid2' },
      h('section', { class: 'card' }, h('h2', {}, 'Wojna'),
        h('div', { class: 'kv' },
          h('span', {}, 'Bitwy wygrane / przegrane'), h('span', {}, `${fmt(pr.battlesWon)} / ${fmt(pr.battlesLost)}`),
          h('span', {}, 'Skuteczność w bitwach'), h('span', {}, bw ? pct(pr.battlesWon / bw) : '—'),
          h('span', {}, 'Zdobyta ziemia'), h('span', { class: 'good' }, `${fmt(pr.landWon)} km²`),
          h('span', {}, 'Stracona ziemia'), h('span', { class: 'bad' }, `${fmt(pr.landLost)} km²`),
          h('span', {}, 'Zniszczone państwa'), h('span', {}, fmt(pr.destroyed)))),
      h('section', { class: 'card' }, h('h2', {}, 'Rekordy'),
        h('div', { class: 'kv' },
          h('span', {}, 'Najszybsze zwycięstwo'), h('span', {}, pr.fastestWin ? `rok ${pr.fastestWin}` : '—'),
          h('span', {}, 'Średni rok zwycięstwa'), h('span', {}, pr.avgWinYear ? `rok ${Math.round(pr.avgWinYear)}` : '—'),
          h('span', {}, 'Zakończone partie z innymi graczami'), h('span', {}, fmt(pr.multiplayer)),
          h('span', {}, 'Wszystkie partie (z trwającymi)'), h('span', {}, fmt(pr.gamesJoined)))),
      h('section', { class: 'card' }, h('h2', {}, 'Według wielkości mapy'),
        Object.keys(pr.bySize).length ? h('table', { class: 'ctab' }, h('thead', {}, h('tr', {}, h('th', {}, 'Państw'), h('th', { class: 'num' }, 'Partie'), h('th', { class: 'num' }, 'Wygrane'), h('th', { class: 'num' }, 'Skuteczność'))),
          h('tbody', {}, ...Object.entries(pr.bySize).sort((a, b) => Number(a[0]) - Number(b[0])).map(([n, v]) =>
            h('tr', {}, h('td', {}, n), h('td', { class: 'num' }, v.games), h('td', { class: 'num' }, v.won), h('td', { class: 'num' }, pct(v.won / v.games))))))
          : h('p', { class: 'hint' }, 'Brak zakończonych partii.')),
      h('section', { class: 'card' }, h('h2', {}, 'Ostatnie partie'),
        pr.recent.length ? h('div', { class: 'gl' }, ...pr.recent.map((r) => h('div', { class: 'gl-row' },
          h('span', { class: `tag ${r.outcome === 'won' ? 'good' : r.outcome === 'draw' ? '' : 'bad'}` }, OUTCOME_PL[r.outcome] ?? r.outcome),
          h('div', { class: 'grow' }, h('b', {}, r.country), h('div', { class: 'hint' }, `rok ${r.year} · ${fmt(r.territory)} km² · ${r.n} państw${r.humans > 1 ? ` · ${r.humans} graczy` : ''}`)),
          r.score ? h('span', { class: 'tag' }, `${fmt(r.score)} pkt`) : null)))
          : h('p', { class: 'hint' }, 'Tu pojawią się zakończone partie.'))),
    h('section', { class: 'card flat' }, h('h2', {}, 'Profil innego gracza'), h('div', { class: 'row' }, search, h('button', { onclick: () => search.value.trim() && profileScreen(search.value.trim()) }, 'Pokaż'))));
}
function rankOf(p: Profile) {
  const pts = p.won * 3 + p.draw + Math.floor(p.battlesWon / 10) + p.destroyed;
  return pts >= 60 ? 'Marszałek' : pts >= 30 ? 'Generał armii' : pts >= 15 ? 'Pułkownik' : pts >= 6 ? 'Major' : pts >= 2 ? 'Kapitan' : 'Porucznik';
}

// ------------------------------------------------------------------ eksport danych wszystkich państw (do analizy)
function exportText(): string {
  const st = game!.state;
  const r = (n: number) => Math.round(n * 100) / 100;
  const lines = [`COMMANDER rok ${st.year} | ${st.settings.nCountries} państw, mapa ${st.map.w}x${st.map.h}, trudność ${st.settings.difficulty}, poziom AI ${st.settings.aiLevel}`,
    'kraj|typ|km2|ludn|limit|chłopi|obsiane|nauk|wolni|żołn|zł|zboże|bilans|dowódcy|nauki poz/val/prac (gęst,przyr,roln,fin,wojsk,pot)|zniszczył'];
  for (const c of st.countries) {
    if (!c || !c.alive) continue;
    const gens = st.generals.filter((g) => g.owner === c.id).map((g) => `${g.order}${g.order === 'attack' ? '>' + g.target + ':' + g.army : ''} u${g.skill} s${g.speed} i${g.wit} m${g.morale} w${g.age}`).join('; ');
    const sci = c.sciences.map((x) => `${x.level}/${r(x.value)}/${x.workers}`).join(',');
    lines.push([`${c.name}${c.human ? '*' : ''}`, c.human ? 'gracz' : `AI${c.aiType}`, c.territory, eco.population(c), eco.maxPopulation(c), c.peasants, c.sown,
      c.scientists, c.freeSci, c.soldiers, c.money, c.grain, eco.balance(c), gens || '-', sci, c.destroyed].join('|'));
  }
  lines.push('uwaga: komputer sieje i sprzedaje zboże w swojej turze – u AI „obsiane” i „bilans” to stan przed jego ruchem; * = gracz');
  const dead = st.countries.filter((c) => c && !c.alive).map((c) => c!.name);
  if (dead.length) lines.push(`zniszczone: ${dead.join(', ')}`);
  return lines.join('\n');
}
function showExport() {
  const txt = exportText();
  const ta = h('textarea', { class: 'export', readonly: true, rows: 14, spellcheck: false }) as HTMLTextAreaElement;
  ta.value = txt;
  const copy = h('button', { class: 'primary', onclick: async () => {
    let ok = false;
    try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(txt); ok = true; } } catch { /* fall back */ }
    if (!ok) { ta.focus(); ta.select(); try { ok = document.execCommand('copy'); } catch { ok = false; } }
    toast(ok ? 'Skopiowano – wklej w rozmowie.' : 'Zaznaczone – skopiuj ręcznie (Ctrl+C / przytrzymaj).', ok ? '' : 'bad');
  } }, ic('save'), 'Kopiuj');
  sheet(h('div', { class: 'stack' }, h('h2', {}, 'Dane do analizy'),
    h('p', { class: 'hint' }, 'Bieżący stan wszystkich państw w zwięzłej formie (także tych poza zasięgiem wywiadu). Skopiuj i wklej w rozmowie, żeby dostać analizę.'),
    ta, h('div', { class: 'row' }, copy)));
  setTimeout(() => { ta.focus(); ta.select(); }, 0);
}

// ------------------------------------------------------------------ menu (hamburger w nagłówku)
function menuButton() {
  const wrap = h('div', { class: 'menu' });
  const panel = h('div', { class: 'menu-panel', role: 'menu', hidden: true },
    h('div', { class: 'lbl' }, 'Kancelaria'),
    h('button', { role: 'menuitem', onclick: async () => { close(); await flush(); toast('Zapisano na serwerze.'); } }, ic('save'), 'Zapisz'),
    h('button', { role: 'menuitem', onclick: () => { close(); inviteSheet(); } }, ic('flag'), 'Zaproś gracza'),
    players.length <= 1 ? h('button', { role: 'menuitem', onclick: () => { close(); showExport(); } }, ic('radio'), 'Dane do analizy') : null,
    h('button', { role: 'menuitem', onclick: () => { close(); showHelp(); } }, ic('book'), 'Zasady'),
    h('button', { role: 'menuitem', onclick: () => { close(); showAbout(); } }, ic('star'), 'O grze'),
    installButton(),
    h('button', { role: 'menuitem', onclick: () => { close(); closeGame(); lobby(); } }, ic('menu'), 'Moje partie'),
    h('button', { role: 'menuitem', onclick: () => { close(); closeGame(); profileScreen(); } }, ic('trophy'), 'Profil i statystyki'),
    h('button', { role: 'menuitem', onclick: async () => {
      close();
      if (!confirm(players.length > 1 ? 'Opuścić partię? Twoje państwo przejmie komputer, a partia zapisze się w profilu jako opuszczona.' : 'Opuścić i zakończyć tę partię? Zapisze się w profilu jako opuszczona.')) return;
      try { await flush(); await api.leave(gameId); toast('Opuściłeś partię.'); } catch (e) { toast(errMsg(e), 'bad'); }
      closeGame(); lobby();
    } }, ic('close'), 'Opuść partię'),
    h('button', { role: 'menuitem', onclick: async () => { close(); await logout(); } }, ic('close'), `Wyloguj (${myNick})`),
    h('p', { class: 'hint hide-sm' }, 'Klawisze: 1–4 zakładki, Ctrl+Enter koniec tury.')) as HTMLElement;
  const btn = h('button', { class: 'burger', 'aria-label': 'Menu', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: 'Kancelaria: zapis, zasady, menu',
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
  return h('button', { class: 'install', hidden: !installPrompt, onclick: async () => { if (!installPrompt) return; installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; render(); } }, ic('install'), 'Zainstaluj aplikację');
}
document.addEventListener('keydown', (e) => {
  if (!game || game.state.over || !gameId || document.querySelector('.overlay')) return;
  const t = e.target as HTMLElement;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
  const map: Record<string, Tab> = { '1': 'world', '2': 'eco', '3': 'sci', '4': 'army' };
  if (map[e.key]) goTab(map[e.key]);
  else if (e.key === 'Enter' && e.ctrlKey) nextTurn();
});

// ------------------------------------------------------------------ boot
async function boot() {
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
