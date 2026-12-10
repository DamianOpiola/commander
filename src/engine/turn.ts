// Turn processing (main game loop).
import { MapEngine } from './map';
import { GameState, Message } from './types';
import { autoSowTurnStart, grow, harvest, payWages, population, research_ } from './economy';
import { processGeneralsAfterBattle, processGeneralsBeforeBattle } from './generals';
import { conflictPhase, defencePool } from './battle';
import { aiTurn } from './ai';
import { randInt } from './rng';
import { recordTurn } from './chronicle';

export function mapEngine(state: GameState): MapEngine {
  return MapEngine.fromData(state.map);
}

/** Called at the start of the human's turn (auto-sow etc). */
export function beginHumanTurn(state: GameState): void {
  for (const h of state.countries) if (h && h.human && h.alive) autoSowTurnStart(h);
}

/** Validate attack orders against current borders and soldiers (UI may have left stale data). */
export function normaliseOrders(state: GameState, map: MapEngine): void {
  for (const c of state.countries) {
    if (!c) continue;
    let pool = c.soldiers;
    for (const g of state.generals.filter((x) => x.owner === c.id)) {
      if (g.order !== 'attack') { g.army = 0; g.target = 0; continue; }
      if (!state.countries[g.target]?.alive || !map.neighbours(c.id, g.target)) {
        g.order = 'rest'; g.target = 0; g.army = 0; continue;
      }
      g.army = Math.max(0, Math.min(g.army, pool));
      pool -= g.army;
    }
  }
}

/** Process a full turn after the human pressed "Next" (AI moves, science, battles, economy). */
export function endTurn(state: GameState): void {
  if (state.over) return;
  const out: Message[] = [];
  state.battles = [];
  const aliveBefore = state.countries.map((c) => !!c && c.alive);
  const harvested: number[] = state.countries.map(() => 0);
  let map = mapEngine(state);
  // snapshot for "transferred land" display
  state.map.prev = state.map.owner.slice();
  // 2. AI turns. Snapshot of soldiers at turn start so that AI estimates do not depend on processing
  // order; order is shuffled each turn (DECISIONS: reference goes 1..N, which here biased country 1).
  for (const c of state.countries) if (c) c.aiMem.soldiersStart = c.soldiers;
  const order = state.countries.filter((c) => c && c.alive).map((c) => c.id);
  for (let i = order.length - 1; i > 0; i--) { const j = randInt(state.rng, i + 1); [order[i], order[j]] = [order[j], order[i]]; }
  for (const id of order) aiTurn(state, map, state.countries[id], out);
  normaliseOrders(state, map);
  // 4/5. stats, science
  for (const c of state.countries) {
    if (!c || !c.alive) continue;
    c.prevTerritory = c.territory;
    c.prevPop = population(c);
    c.captured = 0;
    research_(state, c, out);
  }
  // 6. generals and battles
  const attackers = processGeneralsBeforeBattle(state, out);
  conflictPhase(state, map, attackers, out);
  processGeneralsAfterBattle(state, out);
  state.map.owner = map.toOwnerArray();
  for (const c of state.countries) if (c) { c.territory = map.area[c.id]; if (c.alive && c.territory === 0) c.alive = false; }
  normaliseOrders(state, map);
  // 7. harvest, growth, wages
  for (const c of state.countries) {
    if (!c || !c.alive) continue;
    const g0 = c.grain;
    harvest(c, out);
    harvested[c.id] = c.grain - g0;
    grow(c, out);
    payWages(state, c, out, () => {
      for (const g of state.generals) if (g.owner === c.id) { g.army = 0; if (g.order === 'attack') { g.order = 'rest'; g.target = 0; } }
    });
    void defencePool;
  }
  // stats
  recordTurn(state, aliveBefore, harvested);
  for (const c of state.countries) {
    if (!c) continue;
    state.stats[c.id].push({
      year: state.year, territory: c.territory, pop: population(c), peasants: c.peasants, scientists: c.scientists,
      soldiers: c.soldiers, grain: c.grain, sci: c.sciences.map((s) => s.level), money: c.money, harvest: harvested[c.id],
    });
  }
  state.year++;
  state.messages = out;
  checkEnd(state);
  if (!state.over) beginHumanTurn(state);
}

export const YEAR_LIMIT = 120;

export function checkEnd(state: GameState): void {
  const alive = state.countries.filter((c) => c && c.alive);
  if (alive.length === 1) { state.over = true; state.winner = alive[0].id; return; }
  if (alive.length === 0) { state.over = true; state.winner = -1; return; }
  // all human players destroyed -> game over (single player: the human lost)
  const humans = state.countries.filter((c) => c && c.human);
  if (humans.length && !humans.some((c) => c.alive)) { state.over = true; state.winner = 0; return; }
  if (state.year >= YEAR_LIMIT) { state.over = true; state.winner = -1; }
}

/** Score (original help, Hall of Fame). */
export function score(state: GameState, cid: number): number {
  const c = state.countries[cid];
  const sumSci = c.sciences.reduce((a, s) => a + s.level, 0);
  const saves = state.settings.difficulty === 2 ? state.saves : 0;
  return Math.trunc(((state.settings.nCountries + c.destroyed) ** 2 * (150 - state.year) + sumSci) / (saves + 1));
}
