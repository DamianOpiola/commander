// Battle forecast: Monte Carlo over the real turn logic on throw-away copies of the state.
// The battle itself is deterministic once both sides are known; the uncertainty is what the
// computer countries do in their turn (defence pool, defence general, counter attacks, own attacks).
// Each sample replays the whole turn with a different random seed, never the real one, so the
// forecast is an estimate and not a preview of the actual next turn.
import { GameState } from './types';
import { endTurn } from './turn';

export interface AttackForecast {
  samples: number;
  win: number;          // share 0..1 of samples where the attack took land from the target
  lose: number;         // share where the attacking army was beaten
  draw: number;         // remaining share (draw, no battle, general died before the battle…)
  landMin: number; landMax: number; landAvg: number;   // km² over winning samples
  lossAvg: number;      // average soldiers lost by this army
  counter: number;      // share of samples with a border battle (target counter-attacked)
}

/** Prepare a forecaster for one attack order; `run(n)` adds n more samples and returns the running result. */
export function attackForecaster(state: GameState, gid: number, army: number) {
  const g0 = state.generals.find((g) => g.id === gid);
  const json = JSON.stringify(state);
  const base = state.rng.seed >>> 0;
  let i = 0, win = 0, lose = 0, counter = 0, lossSum = 0;
  const lands: number[] = [];
  const result = (): AttackForecast => {
    const n = Math.max(1, i);
    return {
      samples: i, win: win / n, lose: lose / n, draw: (i - win - lose) / n,
      landMin: lands.length ? Math.min(...lands) : 0, landMax: lands.length ? Math.max(...lands) : 0,
      landAvg: lands.length ? lands.reduce((a, b) => a + b, 0) / lands.length : 0,
      lossAvg: lossSum / n, counter: counter / n,
    };
  };
  const run = (n: number): AttackForecast => {
    if (!g0 || g0.order !== 'attack' || !g0.target) return result();
    for (let k = 0; k < n; k++) {
      i++;
      const st = JSON.parse(json) as GameState;
      // a seed derived from the real one, but never equal to it
      st.rng.seed = (Math.imul(base ^ 0x9e3779b9, i * 2 + 1) + i * 0x6d2b79f5) >>> 0;
      if (st.rng.seed === base) st.rng.seed = (st.rng.seed + 1) >>> 0;
      const g = st.generals.find((x) => x.id === gid)!;
      g.army = army;
      const me = g.owner, target = g.target, name = g.name;
      endTurn(st);
      const mine = st.battles.filter((b) => b.attacker === me && b.attGeneral === name);
      const vsTarget = mine.filter((b) => b.defender === target);
      if (st.battles.some((b) => b.border && ((b.attacker === me && b.defender === target) || (b.attacker === target && b.defender === me)))) counter++;
      const land = vsTarget.reduce((a, b) => a + (b.result === 1 ? b.land : 0), 0);
      const beaten = vsTarget.some((b) => b.result === 0);
      if (land > 0 || vsTarget.some((b) => !b.border && b.result === 1)) { win++; lands.push(land); }
      else if (beaten) lose++;
      lossSum += mine.reduce((a, b) => a + (b.attBefore - b.attAfter), 0);
    }
    return result();
  };
  return { run, result };
}
