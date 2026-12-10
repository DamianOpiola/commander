// Game chronicle: cumulative per-country statistics for the end-of-game summary.
// Pure bookkeeping on top of the rules – it never reads or advances the RNG and never changes the game.
import type { GameState, BattleReport } from './types';

export interface CountryChronicle {
  battlesWon: number; battlesLost: number; battlesDrawn: number;
  attacks: number;            // battles started as the attacker
  defences: number;           // battles fought as the defender
  landWon: number; landLost: number;
  soldiersLost: number;       // own soldiers killed in battles
  enemiesKilled: number;      // enemy soldiers killed in battles
  harvest: number;            // total grain harvested (t)
  peakTerritory: number; peakTerritoryYear: number;
  peakPop: number; peakPopYear: number;
  peakSoldiers: number; peakSoldiersYear: number;
  destroyedYear: number;      // 0 = still alive
  destroyedBy: number;        // country id that took the last km² (0 unknown)
  biggestBattle: number;      // most soldiers on both sides in one battle
  biggestBattleYear: number;
}

export interface ChronicleEvent { year: number; kind: 'destroyed' | 'bigBattle' | 'peak'; a: number; b?: number; n?: number }

export interface Chronicle {
  countries: CountryChronicle[];   // index = country id (0 unused)
  events: ChronicleEvent[];
}

const blank = (): CountryChronicle => ({
  battlesWon: 0, battlesLost: 0, battlesDrawn: 0, attacks: 0, defences: 0, landWon: 0, landLost: 0,
  soldiersLost: 0, enemiesKilled: 0, harvest: 0, peakTerritory: 0, peakTerritoryYear: 0, peakPop: 0, peakPopYear: 0,
  peakSoldiers: 0, peakSoldiersYear: 0, destroyedYear: 0, destroyedBy: 0, biggestBattle: 0, biggestBattleYear: 0,
});

export function chronicleOf(state: GameState): Chronicle {
  if (!state.chronicle) state.chronicle = { countries: state.countries.map(() => blank()), events: [] };
  const ch = state.chronicle;
  while (ch.countries.length < state.countries.length) ch.countries.push(blank());
  return ch;
}

/** Called by endTurn after battles; `harvested[id]` = grain harvested this year. */
export function recordTurn(state: GameState, aliveBefore: boolean[], harvested: number[]): void {
  const ch = chronicleOf(state);
  const year = state.year;
  let biggest: BattleReport | null = null;
  for (const b of state.battles) {
    const A = ch.countries[b.attacker], D = ch.countries[b.defender];
    if (!A || !D) continue;
    A.attacks++; D.defences++;
    if (b.result === 1) { A.battlesWon++; D.battlesLost++; A.landWon += b.land; D.landLost += b.land; }
    else if (b.result === 0) { D.battlesWon++; A.battlesLost++; if (b.border) { D.landWon += b.land; A.landLost += b.land; } }
    else { A.battlesDrawn++; D.battlesDrawn++; }
    const aLost = Math.max(0, b.attBefore - b.attAfter), dLost = Math.max(0, b.defBefore - b.defAfter);
    A.soldiersLost += aLost; D.soldiersLost += dLost; A.enemiesKilled += dLost; D.enemiesKilled += aLost;
    const size = b.attBefore + b.defBefore;
    for (const [c] of [[A], [D]] as const) if (size > c.biggestBattle) { c.biggestBattle = size; c.biggestBattleYear = year; }
    if (b.rounds > 0 && (!biggest || size > biggest.attBefore + biggest.defBefore)) biggest = b;
  }
  if (biggest && biggest.attBefore + biggest.defBefore >= 200) {
    const prev = ch.events.filter((e) => e.kind === 'bigBattle').reduce((m, e) => Math.max(m, e.n ?? 0), 0);
    const size = biggest.attBefore + biggest.defBefore;
    // only real escalations (+25 %), otherwise the chronicle fills up with small records
    if (size > prev * 1.25) ch.events.push({ year, kind: 'bigBattle', a: biggest.attacker, b: biggest.defender, n: size });
  }
  for (const c of state.countries) {
    if (!c) continue;
    const r = ch.countries[c.id];
    r.harvest += harvested[c.id] ?? 0;
    if (aliveBefore[c.id] && !c.alive) {
      r.destroyedYear = year;
      // who took the last land: the winner of a battle against this country this year
      const last = [...state.battles].reverse().find((b) => (b.defender === c.id && b.result === 1) || (b.attacker === c.id && b.result === 0 && b.border));
      r.destroyedBy = last ? (last.defender === c.id ? last.attacker : last.defender) : 0;
      ch.events.push({ year, kind: 'destroyed', a: c.id, b: r.destroyedBy || undefined });
    }
    if (!c.alive) continue;
    const pop = c.peasants + c.scientists + c.soldiers;
    if (c.territory > r.peakTerritory) { r.peakTerritory = c.territory; r.peakTerritoryYear = year; }
    if (pop > r.peakPop) { r.peakPop = pop; r.peakPopYear = year; }
    if (c.soldiers > r.peakSoldiers) { r.peakSoldiers = c.soldiers; r.peakSoldiersYear = year; }
  }
}
