import { describe, expect, it } from 'vitest';
import { Game, defaultSettings } from '../src/engine';
import { attackForecaster } from '../src/engine/forecast';

function setup(soldiers: number, defenders: number) {
  const g = Game.newGame({ ...defaultSettings(), nCountries: 5, mapSize: 50, humanCountry: 1 }, 12345);
  const me = g.me;
  const nb = g.neighbours(me.id)[0];
  me.soldiers = soldiers; me.money = 1e9;
  const t = g.state.countries[nb];
  t.soldiers = defenders; t.money = 1e8; t.peasants = 50; t.scientists = 0; t.freeSci = 0;
  for (const s of t.sciences) s.workers = 0;
  g.hireGeneral({ age: 30, skill: 30, wit: 5, speed: 3 });
  const gen = g.state.generals.find((x) => x.owner === me.id)!;
  g.setOrder(gen.id, 'attack', nb, soldiers);
  return { g, gen, nb };
}

describe('attack forecast', () => {
  it('does not touch the real state', () => {
    const { g, gen } = setup(3000, 10);
    const before = g.serialize();
    attackForecaster(g.state, gen.id, gen.army).run(10);
    expect(g.serialize()).toBe(before);
  });
  it('overwhelming army wins almost always, a tiny one rarely', () => {
    const big = setup(5000, 20);
    const fb = attackForecaster(big.g.state, big.gen.id, big.gen.army).run(30);
    expect(fb.samples).toBe(30);
    expect(fb.win).toBeGreaterThan(0.8);
    expect(fb.landMax).toBeGreaterThan(0);
    const small = setup(5, 3000);
    const fs = attackForecaster(small.g.state, small.gen.id, small.gen.army).run(30);
    expect(fs.win).toBeLessThan(fb.win);
    // a tiny army only wins when the target sent its soldiers elsewhere (empty defence = no fight)
    expect(fs.lose).toBeGreaterThan(0.3);
    expect(fb.win + fb.lose + fb.draw).toBeCloseTo(1, 6);
  });
  it('is fast enough for an interactive estimate', () => {
    const { g, gen } = setup(2000, 500);
    const f = attackForecaster(g.state, gen.id, gen.army);
    const t0 = performance.now();
    f.run(40);
    const ms = performance.now() - t0;
    console.log(`forecast 40 samples: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(4000);
  });
});
