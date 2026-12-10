// Economy, population, science, wages and player economic actions.
// Economy formulas.
import { dRound, trunc, ipow, f32 } from './numeric';
import {
  Country, GameState, Message, SCI_AGRI, SCI_DENSITY, SCI_FIN, SCI_GROWTH, SCI_RES,
} from './types';

export const HIRE_COST = 100;
export const SCI_WAGE_EXP = 1.6;
export const SOLD_WAGE_EXP = 1.8;
export const MAX_STAFF = 40000;

export const agri = (c: Country) => c.sciences[SCI_AGRI].value;
export const fin = (c: Country) => c.sciences[SCI_FIN].value;
export const density = (c: Country) => c.sciences[SCI_DENSITY].value;
export const growthPct = (c: Country) => c.sciences[SCI_GROWTH].value;
export const research = (c: Country) => c.sciences[SCI_RES].value;
export const population = (c: Country) => c.peasants + c.scientists + c.soldiers;
export const maxPopulation = (c: Country) => dRound(c.territory * density(c));
export const sciWages = (c: Country) => ipow(c.scientists, SCI_WAGE_EXP);
export const soldWages = (c: Country) => ipow(c.soldiers, SOLD_WAGE_EXP);

function msg(out: Message[], c: Country, text: string, kind: Message['kind'] = 'info') {
  out.push({ country: c.id, text, kind });
}

/** km² that can still be sown this turn. */
export function sowable(c: Country): number {
  const a = Math.min(Math.min(c.peasants, c.territory) - c.sown, trunc(c.grain / agri(c)));
  return Math.max(0, a);
}

/** Expected balance shown in the Economy tab. */
export function balance(c: Country): number {
  return dRound(c.sown * agri(c) * fin(c) - sciWages(c) - soldWages(c));
}

export function expectedHarvest(c: Country): number { return dRound(c.sown * agri(c)) * 2; }
export function expectedGrowth(c: Country): number { return dRound(population(c) * growthPct(c) / 100 + 1); }

// ------------------------------------------------------------------ per-turn processing

/** Harvest. */
export function harvest(c: Country, out: Message[]): void {
  c.sown = Math.min(c.sown, c.territory);
  const gain = 2 * trunc(c.sown * agri(c));
  c.grain += gain;
  if (c.human || gain) msg(out, c, `Twoi chłopi zebrali ${gain} t zboża o wartości ${trunc(gain * fin(c))} zł.`, 'good');
  c.sown = 0;
}

/** Population growth. */
export function grow(c: Country, out: Message[]): void {
  const pop = population(c);
  const g = dRound(pop * growthPct(c) / 100 + 1);
  const limit = c.territory * density(c);
  if (pop + g <= limit) {
    c.peasants += g;
    msg(out, c, `Ludność wzrosła o ${g} osób.`, 'good');
  } else {
    if (pop < limit) c.peasants = dRound(c.territory * density(c)) - (c.scientists + c.soldiers);
    msg(out, c, 'Osiągnięto maksymalną liczbę ludności – ludność nie może dalej rosnąć. Rozwijaj gęstość zaludnienia.', 'info');
  }
  if (c.peasants < 0) c.peasants = 0;
}

/** Reserve of grain kept for sowing when wages force grain sales. */
function seedReserve(c: Country): number {
  return trunc(sowable(c) * agri(c) + 1);
}

/** Wages: scientists first, then soldiers. */
export function payWages(state: GameState, c: Country, out: Message[], onSoldiersReleased: () => void): void {
  payGroup(c, 'sci', out, () => { for (const s of c.sciences) { c.freeSci += s.workers; s.workers = 0; } });
  payGroup(c, 'sold', out, onSoldiersReleased);
}

function payGroup(c: Country, who: 'sci' | 'sold', out: Message[], release: () => void) {
  const N = who === 'sci' ? c.scientists : c.soldiers;
  const label = who === 'sci' ? 'naukowcom' : 'żołnierzom';
  const cost = ipow(N, who === 'sci' ? SCI_WAGE_EXP : SOLD_WAGE_EXP);
  if (cost <= 0) return;
  if (c.money >= cost) { c.money -= cost; msg(out, c, `Wypłacono ${cost} zł ${label}.`); return; }
  let paid = c.money; c.money = 0;
  let sell = trunc((cost - paid) / fin(c)) + 1;
  const seed = seedReserve(c);
  if (c.grain - sell < seed) sell = c.grain - seed;
  if (c.grain <= seed) sell = 0;
  if (sell > 0) {
    c.money = trunc(sell * fin(c)); c.grain -= sell;
    msg(out, c, `Zabrakło pieniędzy na pensje (${label}) – sprzedano nadwyżkę zboża za ${c.money} zł.`, 'bad');
  }
  if (c.money + paid >= cost) { c.money = c.money + paid - cost; msg(out, c, `Wypłacono ${cost} zł ${label}.`); return; }
  release();
  paid += c.money; c.money = 0;
  const die = trunc((1 - paid / cost) * N) + 1;
  const name = who === 'sci' ? 'naukowców' : 'żołnierzy';
  if (die < N) {
    if (who === 'sci') { c.scientists -= die; c.freeSci = c.scientists; } else { c.soldiers -= die; }
    msg(out, c, `Bez pensji zmarło z głodu ${die} ${name}.`, 'bad');
  } else {
    if (who === 'sci') { c.scientists = 0; c.freeSci = 0; } else { c.soldiers = 0; }
    msg(out, c, `Bez pensji wszyscy twoi ${who === 'sci' ? 'naukowcy' : 'żołnierze'} zmarli z głodu.`, 'bad');
  }
}

/** Effect value after reaching `newLevel`, given the value before it. */
export const valueAtLevel = (value: number, inc: number, newLevel: number) => f32(value + inc + newLevel * inc / 5);
/** Effect value the science will have after its next discovery. */
export const nextScienceValue = (c: Country, s: number) => { const sc = c.sciences[s]; return valueAtLevel(sc.value, sc.inc, sc.level + 1); };

/** Science research for one country. */
export function research_(state: GameState, c: Country, out: Message[]): void {
  const names = ['gęstości zaludnienia', 'przyrostu ludności', 'rolnictwa', 'finansów', 'wojskowości', 'potencjału naukowego'];
  for (let s = 0; s < 6; s++) {
    const sc = c.sciences[s];
    sc.acc = trunc(sc.workers * research(c) + sc.acc);
    if (sc.acc >= sc.cost) {
      sc.level += 1;
      sc.acc -= sc.cost;
      const g = state.sciCostStep;
      sc.cost = dRound(sc.cost + g + sc.level * g / 1.2);
      sc.value = valueAtLevel(sc.value, sc.inc, sc.level);
      msg(out, c, `Odkryto ${sc.level}. poziom ${names[s]}.`, 'good');
    }
  }
}

/** Scientists needed for a discovery in `years` turns (UI "W 1 rok"/"W 2 lata"). */
export function scientistsNeeded(c: Country, s: number, years = 1): number {
  const sc = c.sciences[s];
  const pot = research(c);
  const rem = sc.cost - sc.acc;
  if (rem <= 0) return 0;
  let need = trunc(rem / pot / years);
  if (trunc(need * pot * years + sc.acc) < sc.cost) need++;
  return need;
}

// ------------------------------------------------------------------ player actions (validated)

export type ActionResult = { ok: true } | { ok: false, error: string };
const OK: ActionResult = { ok: true };
const fail = (error: string): ActionResult => ({ ok: false, error });

export function sow(c: Country, km: number): ActionResult {
  km = trunc(km);
  if (km <= 0) return fail('Podaj liczbę km².');
  if (km > sowable(c)) return fail('Nie możesz obsiać tyle ziemi (brak chłopów, ziemi lub zboża).');
  c.grain -= trunc(km * agri(c));
  c.sown += km;
  return OK;
}

export function sellGrain(c: Country, t: number): ActionResult {
  t = trunc(t);
  if (t <= 0 || t > c.grain) return fail('Nieprawidłowa ilość zboża.');
  c.money += dRound(t * fin(c));
  c.grain -= t;
  return OK;
}

export function buyGrain(c: Country, t: number): ActionResult {
  t = trunc(t);
  if (t <= 0) return fail('Nieprawidłowa ilość zboża.');
  const price = dRound(t * fin(c));
  if (price > c.money) return fail('Za mało pieniędzy.');
  c.money -= price;
  c.grain += t;
  return OK;
}

export const maxBuyGrain = (c: Country) => trunc(c.money / fin(c));

/** Pay `cost`, optionally converting grain (virtual money). Returns false when impossible. */
export function payWithVirtual(c: Country, cost: number): boolean {
  if (c.money >= cost) { c.money -= cost; return true; }
  if (!c.virtualMoney) return false;
  if (cost > c.money + dRound(c.grain * fin(c))) return false;
  const sell = trunc((cost - c.money) / fin(c)) + 1;
  if (sell > c.grain) return false;
  c.grain -= sell;
  c.money += dRound(sell * fin(c)) - cost;
  if (c.money < 0) c.money = 0;
  return true;
}

export function spendable(c: Country): number {
  return c.virtualMoney ? c.money + dRound(c.grain * fin(c)) : c.money;
}

/** Maximum hire count for slider. */
export function maxHire(c: Country, who: 'sci' | 'sold'): number {
  let n = trunc(spendable(c) / HIRE_COST);
  const cur = who === 'sci' ? c.scientists : c.soldiers;
  if (cur + n > MAX_STAFF) n = MAX_STAFF - cur;
  const income = c.sown * agri(c) * fin(c);
  while (n > 0) {
    const s = who === 'sci' ? c.scientists + n : c.scientists;
    const d = who === 'sold' ? c.soldiers + n : c.soldiers;
    if (ipow(s, SCI_WAGE_EXP) + ipow(d, SOLD_WAGE_EXP) > spendable(c) + income - HIRE_COST * n) n--;
    else break;
  }
  return Math.max(0, Math.min(n, c.peasants));
}

/** ">" button: largest n such that hire + one turn of wages is covered by current money. */
export function affordableHire(c: Country, who: 'sci' | 'sold'): number {
  const max = maxHire(c, who);
  for (let n = max; n > 0; n--) {
    const s = who === 'sci' ? c.scientists + n : c.scientists;
    const d = who === 'sold' ? c.soldiers + n : c.soldiers;
    if (spendable(c) - HIRE_COST * n - ipow(s, SCI_WAGE_EXP) - ipow(d, SOLD_WAGE_EXP) >= 0) return n;
  }
  return 0;
}

export function hire(c: Country, who: 'sci' | 'sold', n: number): ActionResult {
  n = trunc(n);
  if (n <= 0) return fail('Podaj liczbę osób.');
  if (n > c.peasants) return fail('Za mało chłopów.');
  const cur = who === 'sci' ? c.scientists : c.soldiers;
  if (cur + n > MAX_STAFF) return fail('Przekroczony limit.');
  if (!payWithVirtual(c, n * HIRE_COST)) return fail('Za mało pieniędzy!');
  c.peasants -= n;
  if (who === 'sci') { c.scientists += n; c.freeSci += n; } else c.soldiers += n;
  return OK;
}

/** Dismiss idle scientists or soldiers in barracks back to peasants (free). */
export function dismiss(c: Country, who: 'sci' | 'sold', n: number, freeSoldiers: number): ActionResult {
  n = trunc(n);
  if (n <= 0) return fail('Podaj liczbę osób.');
  if (who === 'sci') {
    if (n > c.freeSci) return fail('Możesz zwolnić tylko wolnych naukowców.');
    c.scientists -= n; c.freeSci -= n;
  } else {
    if (n > freeSoldiers) return fail('Możesz zwolnić tylko żołnierzy w koszarach.');
    c.soldiers -= n;
  }
  c.peasants += n;
  return OK;
}

export function setScienceWorkers(c: Country, s: number, n: number): ActionResult {
  n = Math.max(0, trunc(n));
  const sc = c.sciences[s];
  const avail = c.freeSci + sc.workers;
  if (n > avail) n = avail;
  c.freeSci = avail - n;
  sc.workers = n;
  return OK;
}

export function autoSowTurnStart(c: Country): void {
  if (!c.autoSow) return;
  const km = trunc(c.autoSowPct / 100 * sowable(c));
  if (km > 0) sow(c, km);
}
