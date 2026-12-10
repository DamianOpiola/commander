// Unit tests of the game formulas.
import { describe, it, expect } from 'vitest';
import { dRound, ipow, trunc } from '../src/engine/numeric';
import { makeRng, randInt, randFloat } from '../src/engine/rng';
import { createGame, defaultSettings } from '../src/engine/setup';
import * as eco from '../src/engine/economy';
import { generalCost, generalLimits, processGeneralsBeforeBattle, hireGeneral } from '../src/engine/generals';
import { chooseOrder, landGain, resolveMove, soldiersForLand, splitTroops, fight, sum3 } from '../src/engine/battle';
import { ORDERS, COEF } from '../src/engine/dimdata';
import { power, updateAttitude } from '../src/engine/ai';
import { MapEngine } from '../src/engine/map';
import { score } from '../src/engine/turn';
import type { Country, General, Message } from '../src/engine/types';

const game = (n = 5, size = 50) => createGame({ ...defaultSettings(), nCountries: n, mapSize: size, humanCountry: 1 }, 42);
const out: Message[] = [];

describe('Numerics', () => {
  it('Round is banker\'s rounding', () => {
    expect([dRound(0.5), dRound(1.5), dRound(2.5), dRound(2.6), dRound(-1.5)]).toEqual([0, 2, 2, 3, -2]);
  });
  it('Trunc toward zero', () => { expect([trunc(2.9), trunc(-2.9)]).toEqual([2, -2]); });
  it('ipow = Trunc(x^p), 0 for 0', () => {
    expect(ipow(0, 1.6)).toBe(0);
    expect(ipow(100, 1.6)).toBe(1584);
    expect(ipow(100, 1.8)).toBe(3981);
  });
  it('LCG', () => {
    const r = makeRng(0);
    expect(randInt(r, 100)).toBe(0);          // seed becomes 1 -> (1*100)>>32 = 0
    expect(r.seed).toBe(1);
    const r2 = makeRng(1);
    randFloat(r2);
    expect(r2.seed).toBe((0x08088405 + 1) >>> 0);
  });
});

describe('New game', () => {
  it('standard maps give 500 km², base 455 peasants, grain 910, money 0', () => {
    for (const [n, s] of [[5, 50], [20, 100]]) {
      const g = game(n, s);
      const c = g.countries[1];
      expect(c.territory).toBe(500);
      expect(c.peasants).toBe(dRound(500 / 1.1));
      expect(c.peasants).toBe(455);
      expect(c.grain).toBe(910);
      expect(c.money).toBe(0);
      expect(c.sciences.map((x) => x.cost)).toEqual([100, 100, 100, 100, 100, 100]);
      expect(g.sciCostStep).toBe(20);
    }
  });
  it('science base values', () => {
    const c = game().countries[2];
    expect(c.sciences.map((s) => Math.round(s.value * 100) / 100)).toEqual([1, 3, 1, 10, 100, 1]);
  });
  it('AI types cycle 1..3', () => {
    const g = game(20, 100);
    for (let i = 2; i <= 20; i++) expect(g.countries[i].aiType).toBe(g.countries[i - 1].aiType % 3 + 1);
  });
  it('general limits by number of countries', () => {
    expect(generalLimits(5)).toEqual([7, 1]);
    expect(generalLimits(20)).toEqual([10, 2]);
    expect(generalLimits(45)).toEqual([15, 4]);
    expect(generalLimits(80)).toEqual([20, 5]);
  });
});

describe('Economy', () => {
  it('harvest = 2*Trunc(sown*agri), sown clipped to territory', () => {
    const c = game().countries[1];
    c.sown = 600; c.grain = 0;
    eco.harvest(c, out);
    expect(c.grain).toBe(1000);
    expect(c.sown).toBe(0);
  });
  it('sowing costs agri t/km² and is limited by peasants, land and grain', () => {
    const c = game().countries[1];
    expect(eco.sowable(c)).toBe(455);
    expect(eco.sow(c, 455).ok).toBe(true);
    expect(c.grain).toBe(910 - 455);
    expect(eco.sow(c, 1).ok).toBe(false);
  });
  it('growth = Round(pop*g/100+1) up to territory*density', () => {
    const c = game().countries[1];
    c.peasants = 300;
    eco.grow(c, out);
    expect(c.peasants).toBe(300 + dRound(300 * 3 / 100 + 1));
    c.peasants = 499;
    eco.grow(c, out);
    expect(c.peasants).toBe(500);
    eco.grow(c, out);
    expect(c.peasants).toBe(500);
  });
  it('wages: scientists n^1.6, soldiers n^1.8, grain sold when money short', () => {
    const g = game();
    const c = g.countries[1];
    c.scientists = 100; c.soldiers = 100; c.money = 10000; c.grain = 0;
    eco.payWages(g, c, out, () => {});
    expect(c.money).toBe(10000 - 1584 - 3981);
    c.money = 0; c.grain = 10000;
    eco.payWages(g, c, out, () => {});
    expect(c.scientists).toBe(100);
    expect(c.grain).toBeLessThan(10000);
  });
  it('unpaid staff starve: die = Trunc((1-paid/cost)*N)+1', () => {
    const g = game();
    const c = g.countries[1];
    c.scientists = 100; c.freeSci = 100; c.money = 792; c.grain = 0; c.peasants = 0;
    eco.payWages(g, c, out, () => {});
    // cost 1584, paid 792 -> die = Trunc(0.5*100)+1 = 51
    expect(c.scientists).toBe(49);
  });
  it('balance = Round(sown*agri*fin - wages)', () => {
    const c = game().countries[1];
    c.sown = 455; c.scientists = 10;
    expect(eco.balance(c)).toBe(dRound(455 * 10 - ipow(10, 1.6)));
  });
  it('grain trade at financial level price, hire costs 100', () => {
    const c = game().countries[1];
    expect(eco.sellGrain(c, 100).ok).toBe(true);
    expect(c.money).toBe(1000);
    expect(eco.hire(c, 'sci', 5).ok).toBe(true);
    expect(c.money).toBe(500);
    expect(c.peasants).toBe(450);
    expect(eco.buyGrain(c, 50).ok).toBe(true);
    expect(c.money).toBe(0);
  });
});

describe('Science', () => {
  it('discovery when acc >= cost, carry-over, cost and value growth', () => {
    const g = game();
    const c = g.countries[1];
    c.sciences[0].workers = 130;
    eco.research_(g, c, out);
    const s = c.sciences[0];
    expect(s.level).toBe(1);
    expect(s.acc).toBe(30);
    expect(s.cost).toBe(dRound(100 + 20 + 1 * 20 / 1.2));   // 137
    expect(s.cost).toBe(137);
    expect(s.value).toBeCloseTo(1 + 0.07 + 0.07 / 5, 5);
    // only one discovery per turn
    s.workers = 1000;
    eco.research_(g, c, out);
    expect(s.level).toBe(2);
  });
  it('nextScienceValue predicts the value after the next discovery', () => {
    const g = game();
    const c = g.countries[1];
    for (let s = 0; s < 6; s++) {
      for (let k = 0; k < 3; k++) {
        const pred = eco.nextScienceValue(c, s);
        c.sciences[s].workers = 0; c.sciences[s].acc = c.sciences[s].cost;
        eco.research_(g, c, out);
        expect(c.sciences[s].value).toBe(pred);
      }
    }
  });
  it('scientists needed for 1 year', () => {
    const c = game().countries[1];
    expect(eco.scientistsNeeded(c, 0, 1)).toBe(100);
    expect(eco.scientistsNeeded(c, 0, 2)).toBe(50);
  });
});

describe('Generals', () => {
  it('hiring cost formula', () => {
    const g = game(20, 100);
    expect(generalCost(g, 60, 1, 2, 1)).toBe(375);
    expect(generalCost(g, 15, 30, 5, 20)).toBe(dRound(25 * 500 * (31 / 4) * 20 / 1));
  });
  it('study, train, rest, defence', () => {
    const g = game();
    const c = g.countries[1];
    c.money = 1e7;
    expect(hireGeneral(g, c, 2, { age: 20, skill: 5, wit: 4, speed: 3 })).toBeNull();
    const gen = g.generals[0];
    expect(gen.order).toBe('study');
    processGeneralsBeforeBattle(g, out);
    expect(gen.skill).toBe(9);
    expect(gen.age).toBe(21);
    gen.order = 'train'; processGeneralsBeforeBattle(g, out); expect(gen.speed).toBe(4);
    gen.order = 'defence'; processGeneralsBeforeBattle(g, out); expect(gen.morale).toBe(97);
    gen.order = 'rest'; processGeneralsBeforeBattle(g, out); expect(gen.morale).toBe(100);
  });
  it('limit: borders + bonus', () => {
    const g = game();
    const c = g.countries[1];
    c.money = 1e9;
    let ok = 0;
    for (let i = 0; i < 10; i++) if (!hireGeneral(g, c, 1, { age: 30, skill: 1, wit: 2, speed: 1 })) ok++;
    expect(ok).toBe(2);   // 1 border + bonus 1 -> 2 generals
  });
});

describe('Battle (battle data)', () => {
  const gen = (skill: number, morale = 100, speed = 1): General => ({ id: 1, owner: 1, name: 'x', age: 30, deathAge: 90, skill, speed, morale, wit: 3, hireYear: 1, order: 'attack', target: 2, army: 0 });
  it('battle data tables', () => {
    expect(ORDERS.map((o) => o.minSkill)).toEqual([0, 10, 60, 30, 100, 40, 90, 80]);
    expect(COEF.length).toBe(8);
    expect(COEF[2][0][0]).toEqual([8, 10, 8]);
  });
  it('order choice respects skill/morale thresholds', () => {
    expect(chooseOrder(0, 100, 100, 1, [10, 10, 10], [10, 10, 10])).toBe(1);
    const o = chooseOrder(150, 100, 100, 1, [10, 10, 10], [10, 10, 10]);
    expect(ORDERS[o - 1].minSkill).toBeLessThanOrEqual(150);
    expect(o).not.toBe(1);
  });
  it('at least one kill per move; wipe-out ends', () => {
    const a = { troops: [1, 0, 0], morale: 100, gen: gen(0), mil: 100, lastOrder: 1 };
    const d = { troops: [100, 100, 100], morale: 100, gen: gen(0), mil: 100, lastOrder: 1 };
    const r = resolveMove(a, d, 1, false);
    expect(r.kills).toBeGreaterThanOrEqual(1);
    expect(sum3(d.troops)).toBe(300 - r.kills);
  });
  it('bigger, smarter army wins', () => {
    const a = { troops: splitTroops(300), morale: 100, gen: gen(100), mil: 120, lastOrder: 1 };
    const d = { troops: splitTroops(100), morale: 100, gen: gen(5), mil: 100, lastOrder: 1 };
    expect(fight(a, d, 'att', false).winner).toBe('att');
  });
  it('land gain: s = speed*5/166+0.7, decays 0.9995 per soldier', () => {
    expect(landGain(1, 0)).toBe(0);
    expect(landGain(1, 100)).toBe(Math.trunc((5 / 166 + 0.7) * 0.9995 * (1 - 0.9995 ** 100) / 0.0005));
    expect(landGain(20, 100)).toBeGreaterThan(landGain(1, 100));
    expect(soldiersForLand(5, landGain(5, 321))).toBeLessThanOrEqual(321);
  });
  it('splitTroops sums correctly', () => { expect(sum3(splitTroops(100))).toBe(100); });
});

describe('AI attitude and power', () => {
  it('power = T*(1+min(pop/T,2)/2)', () => {
    const c = { territory: 500, peasants: 500, scientists: 0, soldiers: 0 } as Country;
    expect(power(c)).toBe(750);
  });
  it('grudge^3 lowers attitude, non-neighbours are liked more', () => {
    const g = game();
    const m = MapEngine.fromData(g.map);
    const c = g.countries[1];
    const nb = m.neighbourList(1)[0];
    c.grudge[nb] = 4;   // decremented to 3 first -> -27
    c.attitude[nb] = 100;
    updateAttitude(g, m, c);
    expect(c.attitude[nb]).toBe(73);
  });
});

describe('Score (original help, Hall of Fame)', () => {
  it('((N+destroyed)^2*(150-year)+sumSci)/(1+saves)', () => {
    const g = game();
    g.year = 50; g.countries[1].destroyed = 4;
    g.countries[1].sciences[0].level = 10;
    expect(score(g, 1)).toBe(81 * 100 + 10);
  });
});
