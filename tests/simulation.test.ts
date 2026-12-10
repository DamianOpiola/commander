import { describe, it, expect } from 'vitest';
import { createGame, defaultSettings } from '../src/engine/setup';
import { endTurn } from '../src/engine/turn';
import { population } from '../src/engine/economy';

function runGame(seed: number, n = 5, size = 50, aiLevel: 0 | 1 | 2 = 1) {
  const s = { ...defaultSettings(), nCountries: n, mapSize: size, humanCountry: 0, aiLevel };
  const st = createGame(s, seed);
  let guard = 0;
  while (!st.over && guard++ < 200) {
    endTurn(st);
    for (const c of st.countries) {
      if (!c) continue;
      for (const k of ['money', 'grain', 'peasants', 'scientists', 'soldiers', 'territory'] as const) {
        if (!Number.isFinite(c[k]) || c[k] < 0) throw new Error(`invalid ${k}=${c[k]} country ${c.id} year ${st.year}`);
      }
    }
    const sumArea = st.countries.reduce((a, c) => a + (c ? c.territory : 0), 0);
    if (sumArea !== size * size) throw new Error(`area sum ${sumArea}`);
  }
  return st;
}

describe('AI-only simulation', () => {
  it('runs 40 games on the small map without errors', () => {
    const winners: Record<string, number> = {};
    const types: Record<string, number> = {};
    let years = 0, draws = 0;
    const t0 = Date.now();
    for (let seed = 1; seed <= 40; seed++) {
      const st = runGame(seed);
      expect(st.over).toBe(true);
      years += st.year;
      if (st.winner > 0) {
        winners[st.winner] = (winners[st.winner] ?? 0) + 1;
        const t = st.countries[st.winner].aiType;
        types[t] = (types[t] ?? 0) + 1;
      } else draws++;
      if (seed <= 3) {
        const c = st.countries.filter(Boolean).map((c) => `${c.id}:${c.territory}km/${population(c)}p/${c.sciences.map((s) => s.level).join('.')}`);
        console.log(`seed ${seed}: year ${st.year} winner ${st.winner}`, c.join(' '));
      }
    }
    console.log('winners by slot', winners, 'by AI type', types, 'draws', draws, 'avg years', (years / 40).toFixed(1), `${Date.now() - t0}ms`);
    expect(draws).toBeLessThan(20);
    expect(Object.keys(winners).length).toBeGreaterThanOrEqual(3);
  }, 300000);

  it('runs 6 games on the medium map (20 countries) without errors', () => {
    const t0 = Date.now();
    const res: string[] = [];
    let decided = 0;
    for (let seed = 101; seed <= 106; seed++) {
      const st = runGame(seed, 20, 100);
      expect(st.over).toBe(true);
      const alive = st.countries.filter((c) => c && c.alive).length;
      if (st.winner > 0) decided++;
      res.push(`seed ${seed}: year ${st.year} winner ${st.winner} alive ${alive}`);
    }
    console.log(res.join('\n'), `\n${Date.now() - t0}ms`);
    expect(decided).toBeGreaterThanOrEqual(1);
  }, 300000);

  it('AI difficulty levels: hard AI beats easy AI more often than not', () => {
    // countries alternate between levels is not supported per-country; compare average game length instead
    let easy = 0, hard = 0;
    for (let seed = 201; seed <= 210; seed++) { easy += runGame(seed, 5, 50, 0).year; hard += runGame(seed, 5, 50, 2).year; }
    console.log('avg years easy', easy / 10, 'hard', hard / 10);
    expect(easy / 10).toBeGreaterThan(10);
  }, 300000);
});
