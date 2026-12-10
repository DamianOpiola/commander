// The chronicle is pure bookkeeping: it must not change the course of a game and must add up.
import { describe, it, expect } from 'vitest';
import { Game, defaultSettings, chronicleOf } from '../src/engine';

function play(seed: number, years: number) {
  const g = Game.newGame({ ...defaultSettings(), nCountries: 5, mapSize: 50, humanCountry: 1 }, seed);
  // the human is idle; a computer plays for it would change the rules, so only end turns
  for (let i = 0; i < years && !g.state.over; i++) g.endTurn();
  return g;
}

describe('chronicle', () => {
  // (that the chronicle does not change the rules is covered by the golden-value tests in simulation.test.ts,
  //  which still pass unchanged; here: two runs stay identical, i.e. the bookkeeping is deterministic)
  it('is deterministic', () => {
    const a = play(4242, 40);
    const b = play(4242, 40);
    const strip = (s: any) => { const c = structuredClone(s); delete c.chronicle; for (const row of c.stats) for (const p of row) { delete p.money; delete p.harvest; } return JSON.stringify(c); };
    expect(strip(a.state)).toBe(strip(b.state));
  });

  it('battle counters are consistent across countries', () => {
    const g = play(777, 60);
    const ch = chronicleOf(g.state).countries.slice(1);
    const won = ch.reduce((s, c) => s + c.battlesWon, 0), lost = ch.reduce((s, c) => s + c.battlesLost, 0);
    const att = ch.reduce((s, c) => s + c.attacks, 0), def = ch.reduce((s, c) => s + c.defences, 0);
    expect(won).toBe(lost);
    expect(att).toBe(def);
    expect(ch.reduce((s, c) => s + c.landWon, 0)).toBe(ch.reduce((s, c) => s + c.landLost, 0));
    expect(ch.reduce((s, c) => s + c.soldiersLost, 0)).toBe(ch.reduce((s, c) => s + c.enemiesKilled, 0));
    for (const c of ch) expect(c.peakTerritory).toBeGreaterThan(0);
  });

  it('records destroyed countries with a year', () => {
    const g = play(31337, 119);
    const st = g.state;
    const ch = chronicleOf(st);
    for (const c of st.countries) {
      if (!c) continue;
      const r = ch.countries[c.id];
      if (!c.alive) { expect(r.destroyedYear).toBeGreaterThan(0); expect(ch.events.some((e) => e.kind === 'destroyed' && e.a === c.id)).toBe(true); }
      else expect(r.destroyedYear).toBe(0);
    }
    expect(st.stats[1].every((p) => typeof p.harvest === 'number')).toBe(true);
  });
});
