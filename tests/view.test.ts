import { describe, expect, it } from 'vitest';
import { Game, defaultSettings, generalsOf } from '../src/engine';
import { playerView } from '../src/engine/view';
import { applyCommand } from '../src/engine/commands';
import { population } from '../src/engine/economy';

function played(difficulty: 0 | 1 = 1) {
  const g = Game.newGame({ ...defaultSettings(), nCountries: 8, mapSize: 60, humanCountry: 1, difficulty }, 4242);
  for (let i = 0; i < 6; i++) g.endTurn();   // computer countries hire commanders, fight, write reports
  return g;
}

describe('player view', () => {
  it('hides other countries’ economy, army and science', () => {
    const g = played();
    const v = playerView(g.state, 1);
    for (const c of v.countries) {
      if (!c || c.id === 1) continue;
      expect(c.soldiers).toBe(0);
      expect(c.scientists).toBe(0);
      expect(c.money).toBe(0);
      expect(c.grain).toBe(0);
      expect(c.sciences.every((s) => s.level === 0 && s.workers === 0)).toBe(true);
      expect(c.aiMem).toEqual({});
    }
    expect(v.countries[1]).toEqual(g.state.countries[1]);
  });

  it('shows population and attitude only for neighbours on normal difficulty', () => {
    const g = played();
    const nbs = g.neighbours(1);
    const v = playerView(g.state, 1);
    for (const c of v.countries) {
      if (!c || c.id === 1 || !c.alive) continue;
      const real = g.state.countries[c.id];
      if (nbs.includes(c.id)) {
        expect(population(c)).toBe(population(real));
        expect(c.attitude[1]).toBe(real.attitude[1]);
      } else {
        expect(population(c)).toBe(0);
        expect(c.attitude.every((a) => a === 100)).toBe(true);
      }
      expect(c.territory).toBe(real.territory);
    }
  });

  it('shows every country’s population on the training difficulty', () => {
    const g = played(0);
    const v = playerView(g.state, 1);
    for (const c of v.countries) if (c && c.alive) expect(population(c)).toBe(population(g.state.countries[c.id]));
  });

  it('keeps only own commanders, without their death age', () => {
    const g = played();
    expect(g.state.generals.some((x) => x.owner !== 1)).toBe(true);
    const v = playerView(g.state, 1);
    expect(v.generals.every((x) => x.owner === 1 && x.deathAge === 0)).toBe(true);
    expect(v.generals.length).toBe(generalsOf(g.state, 1).length);
  });

  it('filters reports, battles and statistics, and drops the random state', () => {
    const g = played();
    const v = playerView(g.state, 1);
    expect(v.messages.every((m) => m.country === 1 || m.country === 0)).toBe(true);
    expect(v.battles.every((b) => b.attacker === 1 || b.defender === 1)).toBe(true);
    v.stats.forEach((rows, i) => { if (i !== 1) expect(rows ?? []).toEqual([]); });
    expect(v.stats[1]).toEqual(g.state.stats[1]);
    expect(v.rng.seed).toBe(0);
  });

  it('does not change the real state', () => {
    const g = played();
    const before = JSON.stringify(g.state);
    playerView(g.state, 1);
    expect(JSON.stringify(g.state)).toBe(before);
  });

  it('returns a finished game unchanged', () => {
    const g = played();
    g.state.over = true;
    expect(playerView(g.state, 1)).toBe(g.state);
  });

  it('commands applied in the browser give the same result as on the server', () => {
    const g = played();
    g.state.countries[1].money = 1e6;
    const v = playerView(g.state, 1);
    const cmds = [
      { t: 'hire', who: 'sold', n: 50 },
      { t: 'hireGen', p: { age: 30, skill: 20, wit: 4, speed: 3 } },
      { t: 'sow', n: 10 },
    ] as const;
    for (const c of cmds) {
      expect(applyCommand(v, 1, c as never).ok).toBe(true);
      expect(applyCommand(g.state, 1, c as never).ok).toBe(true);
    }
    const strip = (x: object) => JSON.parse(JSON.stringify(x, (k, val) => (k === 'deathAge' ? undefined : val)));
    expect(v.countries[1]).toEqual(g.state.countries[1]);
    expect(strip(generalsOf(v, 1))).toEqual(strip(generalsOf(g.state, 1)));
    expect(v.nextGeneralId).toBe(g.state.nextGeneralId);
  });
});
