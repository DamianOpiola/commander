// Computer player.
// Most of the logic follows the original game; parts marked [assumption] are reasonable
// approximations where the rules are not fully specified.
import { dRound, ipow, trunc } from './numeric';
import { randFloat, randInt } from './rng';
import { MapEngine } from './map';
import { Country, GameState, General, Message, SCI_DENSITY, SCI_GROWTH, SCI_RES } from './types';
import { agri, fin, HIRE_COST, population, sowable, research } from './economy';
import { defaultName, dismissGeneral, generalCost, generalsOf, rollDeathAge } from './generals';
import { ORDERS } from './dimdata';

/** power(i) = T*(1 + min(pop/T, 2)/2) */
export function power(c: Country): number {
  const T = c.territory;
  if (T <= 0) return 0;
  let d = population(c) / T;
  if (d > 2) d = 2;
  return T + T * d / 2;
}

const inc5 = (a: number) => (a < 95 ? a + 5 : 100);
const dec2 = (a: number) => (a <= 2 ? 0 : a - 2);

/** Attitude update for one country. */
export function updateAttitude(state: GameState, map: MapEngine, self: Country): void {
  const N = state.settings.nCountries;
  for (let k = 1; k <= N; k++) if (self.grudge[k] > 0) self.grudge[k] -= 1;
  for (let k = 1; k <= N; k++) {
    const other = state.countries[k];
    if (!other.alive || k === self.id) continue;
    const p = ipow(self.grudge[k], 3);
    let att = self.attitude[k];
    att = p > att ? 0 : att - p;
    const nb = map.neighbours(self.id, k);
    const r = power(other) / Math.max(1e-9, power(self));
    if (self.grudge[k] === 0 && other.grudge[self.id] === 0) {
      if (nb && r < 0.7) att = inc5(att);
      if (nb && r < 1.01) att = inc5(att);
    }
    if (nb && r > 1.2) att = dec2(att);
    if (nb && r > 1.6) att = dec2(att);
    if (nb && r > 1.8) att = dec2(att);
    if (!nb) att = inc5(att);
    self.attitude[k] = att;
  }
}

interface Flags { war: boolean; safe: boolean; grow: boolean; dominant: boolean; bigNb: boolean; avg: number; aliveN: number }

/** Situation flags. */
function situation(state: GameState, map: MapEngine, self: Country): Flags {
  const S = state.settings.mapSize, N = state.settings.nCountries;
  const aliveN = state.countries.filter((c) => c && c.alive).length;
  const avg = S * S / aliveN;
  let war = false, safe = true, grow = true;
  const nbs = map.neighbourList(self.id).filter((k) => state.countries[k].alive);
  const th = self.aiType === 1 ? [1.3, 1.2] : self.aiType === 2 ? [1.25, 1.18] : [1.2, 1.15];
  for (const k of nbs) {
    const r = power(state.countries[k]) / Math.max(1e-9, power(self));
    if (r > th[0]) war = true;
    if (r > th[1]) safe = false;
    if (population(state.countries[k]) > 1.3 * population(self)) grow = false;
  }
  const T = self.territory;
  if (state.year < 30 && T < avg && (self.aiMem.attacked ?? 0) > 0) { war = true; safe = false; }
  if (state.year < 30 && T < avg) safe = false;
  if (aliveN / N < 0.2) { war = true; safe = false; }
  if (T * self.sciences[SCI_DENSITY].value < 1.01 * population(self)) grow = true;
  let dominant = true, bigNb = false;
  for (const k of nbs) {
    const Tk = state.countries[k].territory;
    if (T < Tk / 1.1) bigNb = true;
    if (1.1 * Tk > T || T < avg) dominant = false;
  }
  return { war, safe, grow, dominant, bigNb, avg, aliveN };
}

/** Hiring scientists and soldiers. */
function hireStaff(state: GameState, self: Country, f: Flags, sciRatio: number, soldRatio: number): void {
  const T = self.territory;
  const I = self.sown * agri(self) * fin(self);
  const totalCost = self.sciences.reduce((a, s) => a + s.cost, 0);
  if (totalCost < self.scientists * self.sciences[SCI_RES].value) sciRatio = 0;
  const hire1 = (who: 'sci' | 'sold') => {
    self.peasants--; self.money -= HIRE_COST;
    if (who === 'sci') { self.scientists++; self.freeSci++; } else self.soldiers++;
  };
  for (let guard = 0; guard < 100000; guard++) {
    let done = true;
    const P = ipow(self.scientists, 1.6);
    let hireSci = true;
    if (state.year >= 20 && P >= I / 1.5 && self.soldiers <= T / 5) hireSci = false;
    if (hireSci && f.war && P >= I / 4) hireSci = false;
    if (hireSci && f.dominant && self.soldiers <= T / 10 && self.aiType !== 1) hireSci = false;
    const pop = Math.max(1, population(self));
    if (hireSci && self.peasants > 0 && self.scientists / pop < sciRatio && HIRE_COST < self.money) {
      hire1('sci'); done = false;
      for (let k = 0; k < 2; k++) if (self.peasants > 0 && HIRE_COST < self.money) hire1('sci');
    }
    if (self.peasants > 0 && self.soldiers / pop < soldRatio && HIRE_COST < self.money) { hire1('sold'); done = false; }
    const W = ipow(self.scientists, 1.6) + ipow(self.soldiers, 1.8);
    if (!f.war && W > self.money / 3 + I / 1.1) done = true;
    if (f.war && W > self.money + I / 1.01) done = true;
    if (self.peasants * 1.5 < T) done = true;
    if (done) break;
  }
}

/** Ratios schedule by type and year. */
function ratios(state: GameState, self: Country, f: Flags, I: number, W: number): [number, number] {
  const y = state.year;
  const N = state.settings.nCountries;
  if (f.war && !f.dominant) {
    let sold = 0.01;
    if (f.aliveN / N < 0.1 || randFloat(state.rng) < 0.1) sold = 0.5;
    else if (I - W < self.money / 2) sold = 0.5;
    return [0.001, sold];
  }
  const K = self.aiType === 1 ? 3 : 2;
  const v = (f.safe && (self.aiMem.attacked ?? 0) < K) ? 0 : 0.2;
  const T: Record<number, [number, number, number | 'v'][]> = {
    1: [[25, 0.30, 'v'], [34, 0.40, 'v'], [49, 0.40, 0.30], [65, 0.40, 0.30], [120, 0.40, 0.40]],
    2: [[10, 0.25, 'v'], [20, 0.30, 'v'], [31, 0.35, 'v'], [42, 0.40, 0.30], [62, 0.40, 0.30], [120, 0.30, 0.40]],
    3: [[15, 0.25, 0], [24, 0.30, 0.20], [35, 0.35, 0.30], [49, 0.40, 0.30], [70, 0.40, 0.40], [120, 0.30, 0.50]],
  };
  for (const [maxY, s, d] of T[self.aiType]) if (y <= maxY) return [s, d === 'v' ? v : d];
  return [0, 0];     // after year 120 the reference model hires nobody
}

/** Cumulative thresholds t0..t5 for the random science pick. */
function sciThresholds(state: GameState, self: Country, f: Flags): number[] {
  if (f.war) return [5, 15, 35, 55, 90, 100];
  const y = state.year;
  const rows: Record<number, [number, number[]][]> = {
    1: [[25, [20, 40, 60, 80, 1, 100]], [34, [10, 20, 70, 80, 1, 100]], [49, [10, 20, 50, 70, 80, 100]], [999, [5, 15, 40, 65, 90, 100]]],
    2: [[20, [20, 40, 60, 80, 1, 100]], [31, [10, 30, 60, 80, 1, 100]], [42, [10, 25, 55, 85, 95, 100]], [999, [10, 20, 40, 60, 90, 100]]],
    3: [[15, [10, 30, 55, 80, 1, 100]], [35, [10, 20, 45, 70, 80, 100]], [999, [5, 20, 40, 60, 90, 100]]],
  };
  for (const [maxY, t] of rows[self.aiType]) if (y <= maxY) return t;
  return [5, 20, 40, 60, 90, 100];
}

/** assign(j): give science j the scientists needed to finish in one turn. */
function assign(self: Country, j: number): void {
  const sc = self.sciences[j];
  if (sc.workers !== 0 || self.freeSci <= 0) return;
  const need = trunc((sc.cost - sc.acc) / research(self)) + 1;
  if (need <= self.freeSci) { sc.workers = need; self.freeSci -= need; }
  else { sc.workers += self.freeSci; self.freeSci = 0; }
}

/** Scientist distribution. */
function distributeScientists(state: GameState, self: Country, f: Flags): void {
  const R = () => randFloat(state.rng);
  const t = sciThresholds(state, self, f);
  const L = (j: number) => self.sciences[j].level;
  const T = self.territory, pop = population(self), y = state.year;
  const aliveFrac = f.aliveN / state.settings.nCountries;
  const fill = pop / Math.max(1, T * self.sciences[SCI_DENSITY].value);
  for (const s of self.sciences) { self.freeSci += s.workers; s.workers = 0; }
  const pot = research(self);
  for (let j = 0; j < 6; j++) if (pot < self.sciences[j].acc) assign(self, j);
  let m = 1;
  for (let j = 2; j <= 5; j++) if (L(j) < L(m)) m = j;
  if (y > 20 && (R() < 0.2 || (aliveFrac < 0.7 && R() < 0.5))) assign(self, m);
  if (f.war || (aliveFrac < 0.5 && R() < 0.5) || (!f.safe && R() < 0.2)) {
    if (L(4) < L(5) - 2) assign(self, 4);
    if (L(1) < L(5) - 2 && pop < 2 * T) assign(self, 1);
  }
  if (L(4) < L(5) - 5) assign(self, 4);
  if (L(1) < L(5) - 5 && pop < 2 * T) assign(self, 1);
  if (L(2) < L(5) - 5) assign(self, 2);
  if (L(3) < L(5) - 5) assign(self, 3);
  for (let j = 0; j <= 3; j++) if (L(j) >= L(5)) assign(self, 5);
  const ty = self.aiType;
  const densOk = (thr: number) => fill > thr &&
    ((y < 25 && R() < 0.6 && L(0) < 6) || (y >= 25 && y <= 60 && R() < 0.2 && L(0) < 8));
  if (ty === 1) {
    const k = aliveFrac <= 0.7 ? 5 : 6;
    if (L(5) < L(2) + k && L(5) < L(3) + k &&
      ((R() < 0.9 && aliveFrac > 0.8) || (R() < 0.7 && aliveFrac < 0.9) || (f.safe && R() < 0.6))) assign(self, 5);
    if (densOk(0.95)) assign(self, 0);
    if (pop < 2 * T && fill < 0.85 && L(1) + 3 < L(5) && y > 25) assign(self, 1);
    if (L(2) < L(5) || L(3) < L(5)) { if (L(3) < L(2)) assign(self, 3); else if (R() < 0.8) assign(self, 2); }
    else assign(self, 5);
    if (L(4) < L(5) - 6) assign(self, 4);
  } else {
    const k = ty === 3 ? 4 : (aliveFrac <= 0.7 ? 4 : 5);
    if (((R() < 0.7 && aliveFrac > 0.8) || (R() < 0.6 && aliveFrac < 0.8)) && L(5) < L(2) + k && L(5) < L(3) + k) assign(self, 5);
    if (densOk(0.9)) assign(self, 0);
    const lim = ty === 3 ? 2.5 : 2, fl = ty === 3 ? 0.95 : 0.9, yr = ty === 3 ? 15 : 20;
    if (pop < lim * T && fill < fl && L(1) + 2 < L(5) && y > yr) assign(self, 1);
    if (L(2) < L(5) || L(3) < L(5)) { if (L(3) < L(2)) assign(self, 3); else if (R() < (ty === 3 ? 0.8 : 0.95)) assign(self, 2); }
    else assign(self, 5);
    if (L(4) < L(5) - (ty === 3 ? 4 : 5)) assign(self, 4);
  }
  for (let i = 0; i < 1001 && self.freeSci > 0; i++) {
    const r = randInt(state.rng, 100);
    let j = 5;
    for (let q = 0; q < 6; q++) if (r < t[q]) { j = q; break; }
    assign(self, j);
  }
  for (const j of [4, 1, 2, 3, 5, 0]) assign(self, j);
}

// ---------------------------------------------------------------- generals

const maxGenSlots = 20;

/** Buying a general: skill 1, speed 1, wit/age by year. */
function aiBuyGeneral(state: GameState, self: Country): void {
  if (generalsOf(state, self.id).length >= maxGenSlots) return;
  const y = state.year, R = () => randFloat(state.rng);
  let wit = 5, age = 15;
  if (y <= 20) {
    if (R() < 0.1) { wit = 5; age = 14 + randInt(state.rng, 10); }
    else if (R() < 0.3) { wit = 4; age = 14 + randInt(state.rng, 5); }
    else if (R() < 0.6) { wit = 3; age = 14 + randInt(state.rng, 3); }
    else { wit = 2; age = 15; }
  } else if (y <= 40) {
    if (R() < 0.3) { wit = 5; age = 14 + randInt(state.rng, 6); }
    else if (R() < 0.6) { wit = 4; age = 14 + randInt(state.rng, 3); }
    else { wit = 3; age = 15; }
  } else if (y <= 60) {
    if (R() < 0.7) { wit = 5; age = 14 + randInt(state.rng, 10); } else { wit = 4; age = 15; }
  }
  age = Math.max(14, age);
  const price = generalCost(state, age, 1, wit, 1);
  if (price > self.money) return;
  self.money -= price;
  const id = state.nextGeneralId++;
  state.generals.push({
    id, owner: self.id, name: defaultName(state, id), age, deathAge: rollDeathAge(state.rng),
    skill: 1, speed: 1, morale: 100, wit, hireYear: state.year, order: 'rest', target: 0, army: 0,
  });
}

/** Saving for / buying a general. Returns money set aside. */
function generalPurchase(state: GameState, map: MapEngine, self: Country, f: Flags, I: number): number {
  const R = () => randFloat(state.rng);
  const y = state.year, ty = self.aiType;
  const have = () => generalsOf(state, self.id).length;
  const nbs = map.neighbourList(self.id).filter((k) => state.countries[k].alive);
  const P = ipow(self.scientists, 1.6), W = P + ipow(self.soldiers, 1.8);
  if (have() < 3) {
    let cnt = 0;
    for (const k of nbs) if (self.attitude[k] < 50 || power(state.countries[k]) / Math.max(1e-9, power(self)) > 1.2) cnt++;
    if (have() < cnt) aiBuyGeneral(state, self);
  }
  const canBuy = () => have() < nbs.length + state.genBorderBonus && have() < state.maxGenerals;
  const saving = () => (self.aiMem.saving ?? 0) === 1;
  const stash = () => { const m = self.money; self.money = 0; self.aiMem.saving = 1; return m; };
  if (y >= 2 && canBuy() && y < 85 && !f.war && !saving()) {
    if ((R() < 0.1 || W < I / 1.5) && (y > 20 || (have() <= ty && R() < 0.5)) && P < I / 4) return stash();
  }
  if (!f.war && !f.bigNb && saving()) {
    if ((R() < 0.5 && generalCost(state, 20, 1, 4, 1) <= self.money) || (R() < 0.5 && self.peasants < self.territory && y > 20)) return stash();
  }
  const m = self.money;
  const c = (a: number, wit: number) => generalCost(state, a, 1, wit, 1);
  if (c(30, 4) < m && (y > 20 || (have() < ty && R() < 0.5) || saving()) && (have() < 4 || y > 20) &&
    (have() < 4 || (m <= I && ((y <= 40 && c(30, 5) < m) || (y >= 41 && y <= 61 && c(20, 5) < m) || c(15, 3) < m || R() < 0.01))) &&
    !f.war && canBuy()) aiBuyGeneral(state, self);
  self.aiMem.saving = 0;
  return 0;
}

// ---------------------------------------------------------------- targets

const PROTECT_LAST_YEAR: [number, number][] = [[5, 18], [10, 19], [20, 20], [30, 21], [40, 22], [50, 24], [70, 25], [80, 27]];

/** Last year in which humans are shielded from the AI, by number of countries. */
export function immunityYears(n: number): number {
  for (const [mx, y] of PROTECT_LAST_YEAR) if (n <= mx) return y;
  return 27;
}

function isProtected(state: GameState, k: number): boolean {
  const c = state.countries[k];
  return randFloat(state.rng) < 0.85 && c.human && (c.aiMem.attacked ?? 0) === 0 &&
    state.year <= immunityYears(state.settings.nCountries);
}

/** Number of fronts the country must fight on. */
function fronts(state: GameState, map: MapEngine, k: number): number {
  const n = map.neighbourList(k).filter((j) => state.countries[j].alive).length;
  const w = map.w, h = map.h;
  const corners = [0, w - 1, (h - 1) * w, h * w - 1];
  return corners.some((p) => map.owner[p] === k) ? Math.trunc(n / 2) + 1 : n;
}

const f32 = Math.fround;

/** Main enemy D and attack target Tg. */
function chooseTargets(state: GameState, map: MapEngine, self: Country): { D: number; Tg: number } {
  const R = () => randFloat(state.rng);
  const nbs = map.neighbourList(self.id).filter((k) => state.countries[k].alive);
  const N = state.settings.nCountries;
  const aliveN = state.countries.filter((c) => c && c.alive).length;
  const att = (k: number) => self.attitude[k], gr = (k: number) => self.grudge[k];
  const cnt = (k: number) => state.countries[k].aiMem.attacked ?? 0;
  const fr = new Map<number, number>();
  for (const k of nbs) fr.set(k, fronts(state, map, k));
  // main enemy
  let D = 0, bestD = -1;
  for (const k of nbs) {
    if (isProtected(state, k)) continue;
    const sc = (power(state.countries[k]) / Math.max(1e-9, power(self))) / (att(k) / 100 + 1) /
      (fr.get(k)! / 20 + 1) * (state.countries[k].destroyed + 1);
    if (sc > bestD) { bestD = sc; D = k; }
  }
  const ok = nbs.filter((k) => !isProtected(state, k));
  let Tg = 0;
  if (state.year < 35 && R() < 0.3) {
    let best = self.aiMem.attacked ?? 0;
    for (const k of ok) if (cnt(k) <= best && R() < 0.7) { best = cnt(k); Tg = k; }
  }
  if (Tg === 0 && aliveN / N > 0.2) {
    let best = 100;
    for (const k of ok) if (att(k) < self.aiType * 10) {
      const v = att(k) - gr(k) * gr(k);
      if (v <= best) { best = v; Tg = k; }
    }
  }
  const small = (k: number) => f32((f32(att(k) / 200) + 1) * f32(state.countries[k].territory * f32(fr.get(k)! / 30 + 1)) / (gr(k) + 2));
  if (Tg === 0) {
    let best = 200000;
    for (const k of ok) if (state.countries[k].territory < self.territory / 2) { const v = small(k); if (v <= best) { best = v; Tg = k; } }
  }
  if (Tg === 0) {
    let best = 0;
    for (const k of ok) {
      const o = state.countries[k];
      if (population(o) / Math.max(1, o.territory) < 1.4) {
        const v = (gr(k) + 2) * (o.territory / Math.max(1, population(o))) / (att(k) / 200 + 1);
        if (v > best) { best = v; Tg = k; }
      }
    }
  }
  if (Tg === 0) {
    let best = 200000;
    for (const k of ok) { const v = small(k); if (v <= best) { best = v; Tg = k; } }
  }
  return { D, Tg };
}

// ---------------------------------------------------------------- deployment

const nOrd = (g: General) => ORDERS.reduce((a, o) => a + (g.skill >= o.minSkill && g.morale >= o.minGenMorale ? 1 : 0) +
  (g.skill >= o.minSkill && g.morale >= o.minArmyMorale ? 1 : 0), 0);

function deploy(state: GameState, map: MapEngine, self: Country, f: Flags, I: number, D: number, Tg: number): void {
  const R = () => randFloat(state.rng);
  const gens = generalsOf(state, self.id);
  for (const g of gens) { g.order = 'rest'; g.target = 0; g.army = 0; }
  const ty = self.aiType, T = self.territory, pop = population(self);
  const alloc = new Map<number, number>();
  let free = self.soldiers;
  const on = (k: number) => alloc.get(k) ?? 0;
  const put = (k: number, n: number) => {
    const old = on(k);
    const nw = Math.max(0, Math.min(old + free, old + n));
    free -= nw - old; alloc.set(k, nw);
  };
  const S18 = (x: number) => ipow(x, 1.8);
  const sold = self.soldiers;
  const noEnemy = D === 0 && Tg === 0;
  if (noEnemy) { put(self.id, free); }
  else if (f.war && !f.dominant) {
    const W = ipow(self.scientists, 1.6) + S18(sold) + 1;
    if (I / W < 1.3 || ty === 3) put(D, free); else put(Tg, trunc(0.9 * free));
    put(D, free);
  } else if (f.war && f.dominant) {
    if (S18(sold) <= I / 2 || (ty !== 1 && ty !== 2) || R() >= 0.6) put(Tg, free);
    else { put(D, trunc(free * 0.5)); put(Tg, free); }
  } else if (f.bigNb) {
    if (S18(sold) <= I / (ty + 2)) put(self.id, free); else put(D, free);
  } else if (!f.dominant) {
    if ((pop / T > 1.5 || ty === 3) && (I / (2 * ty) < S18(sold) || T / 10 < sold)) put(Tg, free);
    else put(self.id, free);
  } else {
    if (S18(sold) >= I / 1.5 || sold >= T / 2 || R() >= 0.8) {
      if (ty === 2 || ty === 3) put(D, trunc(0.9 * free)); else put(Tg, trunc(0.7 * free));
      put(self.id, free);
    } else put(self.id, free);
  }
  // generals
  const unassigned = () => gens.filter((g) => g.target === 0 && g.order === 'rest' && !g.dying);
  const pick = (score: (g: General) => number, start = -Infinity): General | null => {
    let best: General | null = null, bs = start;
    for (const g of unassigned()) { const v = score(g); if (v > bs) { bs = v; best = g; } }
    return best;
  };
  const bestA = () => pick((g) => g.morale / 10 + g.age / 30 + g.speed / 20 + nOrd(g));
  const bestB = () => pick((g) => g.morale / 10 + g.age / 40 + g.speed / 5 + nOrd(g));
  const worst = () => pick((g) => g.age / 5 - g.speed / 5 - nOrd(g), -100);
  const lvl = state.settings.aiLevel;
  const assigned = new Set<General>();
  const attack = (g: General, k: number) => { g.order = 'attack'; g.target = k; g.army = on(k); assigned.add(g); };
  const skip = lvl === 0 && R() < 0.3;      // web-version easy level: sometimes does not attack
  if (!noEnemy && !skip) {
    if (D !== 0 && on(D) > 0) {
      if (S18(on(D)) >= I / 6) { const g = bestA(); if (g) attack(g, D); }
      else if (!f.war) { put(D, -on(D)); if (on(Tg) === 0) put(self.id, free); else put(Tg, free); }
      else { const g = worst(); if (g) attack(g, D); }
    }
    if (Tg !== 0 && (Tg !== D || !gens.some((g) => g.order === 'attack' && g.target === D))) {
      if (on(Tg) <= state.countries[Tg].territory / 20 + 1) { put(Tg, -on(Tg)); put(self.id, free); }
      else { const g = bestB(); if (g) attack(g, Tg); }
    }
  }
  // armies that got no general stay at home
  for (const [k, n] of alloc) if (k !== self.id && n > 0 && ![...assigned].some((g) => g.target === k)) { alloc.set(k, 0); free += n; }
  put(self.id, free);
  const home = on(self.id);
  if (I / (ty + 3) < S18(home) || home > pop * self.sciences[SCI_GROWTH].value / 100 || (gens.length > 5 && home > 0)) {
    const g = bestB(); if (g) { g.order = 'defence'; assigned.add(g); }
  }
  for (const g of assigned) if (g.order === 'attack') g.army = on(g.target);
  // remaining generals: rest / study / train, or dismissal [§M]
  const borders = map.neighbourList(self.id).filter((k) => state.countries[k].alive).length;
  const TH: Record<number, [number, number, number, number]> = { 2: [-1, 17, 13, 0.4], 3: [15, 24, 30, 0.6], 4: [17, 24, 32, 0.7], 5: [26, 35, 50, 0.8] };
  for (const g of gens) {
    if (assigned.has(g)) continue;
    if (g.age < 55 || g.morale + g.skill + g.speed > 200 || gens.length < borders + state.genBorderBonus || state.year > 90) {
      if (g.morale < 90 + randInt(state.rng, 5)) { g.order = 'rest'; continue; }
      const t = TH[g.wit];
      if (!t) continue;
      if (g.skill < t[0]) g.order = 'study';
      else if ((g.skill > t[1] || R() >= 0.8) && (g.skill > t[2] || R() >= 0.6)) g.order = R() >= t[3] ? 'train' : 'study';
      else g.order = 'study';
    } else dismissGeneral(state, g.id);
  }
}

/** Full AI turn for one country. Attitude is updated for every country (also human). */
export function aiTurn(state: GameState, map: MapEngine, self: Country, out: Message[]): void {
  void out;
  updateAttitude(state, map, self);
  if (self.human || !self.alive) return;
  if (self.peasants + self.soldiers + self.scientists <= 0) return;
  const f = situation(state, map, self);
  // emergency scientist firing
  if (self.territory < f.avg) {
    let iter = 0;
    while (f.war && f.bigNb) {
      if (ipow(self.scientists, 1.6) <= sowable(self) * agri(self) * fin(self) / 2 || iter >= 10) break;
      for (const s of self.sciences) { self.freeSci += s.workers; s.workers = 0; }
      iter++;
      const x = trunc(self.freeSci / 10);
      self.freeSci -= x; self.scientists = self.freeSci; self.peasants += x;
    }
  }
  // sow all and sell the rest of the grain
  const n = sowable(self);
  self.sown += n; self.grain -= trunc(n * agri(self));
  self.money += dRound(self.grain * fin(self)); self.grain = 0;
  const I = trunc(self.sown * agri(self) * fin(self));
  const saved = generalPurchase(state, map, self, f, I);
  const W = ipow(self.scientists, 1.6) + ipow(self.soldiers, 1.8);
  const [sr, dr] = ratios(state, self, f, I, W);
  const lvl = state.settings.aiLevel;
  hireStaff(state, self, f, sr, lvl === 0 ? dr * 0.7 : lvl === 2 ? Math.min(0.6, dr * 1.15) : dr);
  self.money += saved;
  distributeScientists(state, self, f);
  const { D, Tg } = chooseTargets(state, map, self);
  deploy(state, map, self, f, I, D, Tg);
}
