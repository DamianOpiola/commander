// Generals: hiring cost, limits, aging/death, non-combat orders.
// Commanders ("generals" in the original game): hiring cost, hiring, yearly reset and processing.
import { dRound, ipow, trunc } from './numeric';
import { RngState, randFloat, randInt } from './rng';
import { Country, GameState, General, Message } from './types';
import { payWithVirtual, spendable } from './economy';

export const GEN_AGE = [15, 60] as const;
export const GEN_SKILL = [1, 30] as const;
export const GEN_WIT = [2, 5] as const;
export const GEN_SPEED = [1, 20] as const;
const WIT_FACTOR: Record<number, number> = { 2: 6, 3: 10, 4: 15, 5: 20 };

/** Default commander names: invented, not real people. */
export const COMMANDER_NAMES = ['Adam Wrzos', 'Ewa Kalina', 'Marek Sokół', 'Lena Brzask', 'Igor Malwa',
  'Zofia Grań', 'Tomasz Jodła', 'Nina Szron', 'Olaf Kruk', 'Hanna Wierzba', 'Karol Burza', 'Maja Rosa',
  'Leon Zawieja', 'Iga Świt', 'Witold Kamień', 'Ada Mgła', 'Feliks Grom', 'Ula Jarzębina', 'Bruno Wydma',
  'Jagna Iskra', 'Szymon Lipa', 'Ola Turnia', 'Emil Wichura', 'Rita Zorza'];

/** Hiring cost. */
export function generalCost(state: GameState, age: number, skill: number, wit: number, speed: number): number {
  const area = state.settings.mapSize * state.settings.mapSize / state.settings.nCountries;
  return dRound(ipow(speed, 1.08) * area * ((skill + 1) / 4) * (WIT_FACTOR[wit] ?? 6) / (age / 15));
}

/** Generals limits by number of countries. */
export function generalLimits(n: number): [number, number] {
  if (n <= 5) return [7, 1];
  if (n <= 20) return [10, 2];
  if (n <= 44) return [12, 3];
  if (n <= 60) return [15, 4];
  return [20, 5];
}

export function rollDeathAge(rng: RngState): number {
  let c = randInt(rng, 40);
  if (randFloat(rng) < 0.5) c = trunc(c / 3);
  else if (randFloat(rng) < 0.5) c = trunc(c / 2);
  return 60 + c;
}

export function generalsOf(state: GameState, cid: number): General[] {
  return state.generals.filter((g) => g.owner === cid);
}

export function neighbourCount(state: GameState, cid: number, nbs: (c: number) => number[]): number {
  return nbs(cid).filter((j) => state.countries[j]?.alive).length;
}

export function canHireGeneral(state: GameState, c: Country, borders: number): string | null {
  const have = generalsOf(state, c.id).length;
  if (have >= state.maxGenerals) return `Maksymalna liczba dowódców: ${state.maxGenerals}.`;
  if (borders + state.genBorderBonus <= have)
    return 'Chcesz mieć zbyt wielu dowódców przy zbyt małej liczbie granic. Zwiększ liczbę granic albo poprzestań na tym, co masz.';
  return null;
}

export function hireGeneral(state: GameState, c: Country, borders: number,
  p: { name?: string; age: number; skill: number; wit: number; speed: number }): string | null {
  const err = canHireGeneral(state, c, borders);
  if (err) return err;
  const age = clampInt(p.age, GEN_AGE[0], GEN_AGE[1]);
  const skill = clampInt(p.skill, GEN_SKILL[0], GEN_SKILL[1]);
  const wit = clampInt(p.wit, GEN_WIT[0], GEN_WIT[1]);
  const speed = clampInt(p.speed, GEN_SPEED[0], GEN_SPEED[1]);
  const cost = generalCost(state, age, skill, wit, speed);
  if (!payWithVirtual(c, cost)) return 'Nie masz dość pieniędzy na ten zakup.';
  const id = state.nextGeneralId++;
  const name = (p.name && p.name.trim()) ? p.name.trim().slice(0, 20) : defaultName(state, id);
  state.generals.push({
    id, owner: c.id, name, age, deathAge: rollDeathAge(state.rng), skill, speed, morale: 100, wit,
    hireYear: state.year, order: 'study', target: 0, army: 0,
  });
  return null;
}

export function defaultName(state: GameState, id: number): string {
  const n = COMMANDER_NAMES.length;
  return `${COMMANDER_NAMES[(id - 1) % n]} ${Math.floor((id - 1) / n) + 1}`;
}

export function dismissGeneral(state: GameState, gid: number): void {
  state.generals = state.generals.filter((g) => g.id !== gid);
}

function clampInt(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, Math.round(v))); }

/** Sorting for the turn: speed desc, age asc, hireYear asc, id asc. */
export function generalOrder(a: General, b: General): number {
  return b.speed - a.speed || a.age - b.age || a.hireYear - b.hireYear || a.id - b.id;
}

export const NITWIT = (owner: number): General => ({
  id: 0, owner, name: 'Kapral z łapanki', age: 60, deathAge: 99, skill: 0, speed: 1, morale: 100, wit: 2,
  hireYear: 120, order: 'defence', target: 0, army: 0,
});

/**
 * Pre-battle per-general processing (aging, death, rest/study/train/defence).
 * Returns ids of generals that are attacking this turn (in speed order).
 */
export function processGeneralsBeforeBattle(state: GameState, out: Message[]): General[] {
  const sorted = state.generals.slice().sort(generalOrder);
  const attackers: General[] = [];
  const dead = new Set<number>();
  for (const g of sorted) {
    const c = state.countries[g.owner];
    if (!c || !c.alive) { dead.add(g.id); continue; }
    if (g.age > g.deathAge) {
      if (state.settings.deadAfterMove) g.dying = true;
      else {
        out.push({ country: g.owner, text: `Twój dowódca ${g.name} zmarł ze starości.`, kind: 'bad' });
        dead.add(g.id); continue;
      }
    }
    g.age += 1;
    if (g.order === 'rest' && g.morale === 100 && g.skill < 100) g.order = 'study';
    switch (g.order) {
      case 'study': g.skill += g.wit; break;
      case 'train': g.speed = Math.min(255, g.speed + 1); break;
      case 'rest':
        if (g.morale <= 95) g.morale += 5; else { g.morale = 100; g.order = 'study'; }
        break;
      case 'defence': g.morale = Math.max(0, g.morale - 3); break;
      case 'attack': if (!g.dying || state.settings.deadAfterMove) attackers.push(g); break;
    }
  }
  state.generals = state.generals.filter((g) => !dead.has(g.id));
  return attackers;
}

export function processGeneralsAfterBattle(state: GameState, out: Message[]): void {
  const keep: General[] = [];
  for (const g of state.generals) {
    if (g.dying) {
      out.push({ country: g.owner, text: g.order === 'attack'
        ? `Twój dowódca ${g.name} zmarł od ran odniesionych w bitwie.`
        : `Twój dowódca ${g.name} zmarł ze starości.`, kind: 'bad' });
      continue;
    }
    keep.push(g);
  }
  state.generals = keep;
}

export { spendable };
