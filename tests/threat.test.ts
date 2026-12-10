import { describe, it, expect } from 'vitest';
import { createGame, defaultSettings } from '../src/engine/setup';
import { MapEngine } from '../src/engine/map';
import type { GameState } from '../src/engine/types';
import { threatLevel, THREAT_LABEL } from '../src/ui/threat';

// 5 countries on a 50×50 map → start territory = 500 km².
function setup(): { st: GameState; nbs: number[] } {
  const st = createGame({ ...defaultSettings(), nCountries: 5, mapSize: 50, humanCountry: 1 }, 7);
  for (const c of st.countries) if (c) { c.territory = 500; c.prevTerritory = 500; }
  st.countries[1].soldiers = 100;
  const nbs = MapEngine.fromData(st.map).neighbourList(1).filter((k) => st.countries[k].alive);
  return { st, nbs };
}

describe('threatLevel', () => {
  it('has at least one neighbour in the fixture', () => {
    expect(setup().nbs.length).toBeGreaterThan(0);
  });

  it('calm start = 0, no reasons', () => {
    const { st, nbs } = setup();
    const t = threatLevel(st, 1, nbs, false);
    expect(t.level).toBe(0);
    expect(t.reasons).toEqual([]);
    expect(THREAT_LABEL[t.level]).toBe('SPOKÓJ');
    expect(t.per.size).toBe(nbs.length);
  });

  it('hostile neighbour (att 10) → ≥2, worst = that neighbour', () => {
    const { st, nbs } = setup();
    const k = nbs[0];
    st.countries[k].attitude[1] = 10;
    const t = threatLevel(st, 1, nbs, false);
    expect(t.level).toBeGreaterThanOrEqual(2);
    expect(t.worst?.id).toBe(k);
    expect(t.worst?.att).toBe(10);
    expect(t.reasons.some((r) => r.includes('nastawienie 10'))).toBe(true);
  });

  it('bigger neighbour (ratio>2) with att 30 → 3', () => {
    const { st, nbs } = setup();
    const k = nbs[0];
    st.countries[k].attitude[1] = 30;
    st.countries[k].territory = 1100;
    st.countries[k].prevTerritory = 1100; // not growing
    const t = threatLevel(st, 1, nbs, false);
    expect(t.per.get(k)!.ratio).toBeCloseTo(2.2);
    expect(t.per.get(k)!.level).toBe(3);
    expect(t.level).toBe(3);
    expect(THREAT_LABEL[t.level]).toBe('ALARM');
  });

  it('ratio 1.5 alone → 1', () => {
    const { st, nbs } = setup();
    st.countries[nbs[0]].territory = 750;
    st.countries[nbs[0]].prevTerritory = 750;
    expect(threatLevel(st, 1, nbs, false).level).toBe(1);
  });

  it('attackedMe last turn → +2', () => {
    const { st, nbs } = setup();
    const k = nbs[0];
    st.battles = [{ attacker: k, defender: 1 } as GameState['battles'][number]];
    const t = threatLevel(st, 1, nbs, false);
    expect(t.per.get(k)!.attackedMe).toBe(true);
    expect(t.level).toBe(2);
    expect(t.reasons.some((r) => r.includes('atak na ciebie'))).toBe(true);
  });

  it('battle against someone else does not count', () => {
    const { st, nbs } = setup();
    st.battles = [{ attacker: nbs[0], defender: 3 === nbs[0] ? 4 : 3 } as GameState['battles'][number]];
    expect(threatLevel(st, 1, nbs, false).level).toBe(0);
  });

  it('growth only counts with att<40', () => {
    const { st, nbs } = setup();
    const k = nbs[0];
    st.countries[k].territory = 550; // grew by 50, ratio 1.1
    expect(threatLevel(st, 1, nbs, false).level).toBe(0);
    st.countries[k].attitude[1] = 35;
    const t = threatLevel(st, 1, nbs, false);
    expect(t.per.get(k)!.grew).toBe(true);
    expect(t.level).toBe(2);
  });

  it('defMissing bumps by 1 only when soldiers > 0', () => {
    const { st, nbs } = setup();
    const t = threatLevel(st, 1, nbs, true);
    expect(t.level).toBe(1);
    expect(t.reasons).toContain('obrona bez dowódcy');
    st.countries[1].soldiers = 0; // year 1 → no "no soldiers" bump either
    expect(threatLevel(st, 1, nbs, true).level).toBe(0);
  });

  it('no soldiers after year 5 → +1', () => {
    const { st, nbs } = setup();
    st.countries[1].soldiers = 0;
    st.year = 6;
    const t = threatLevel(st, 1, nbs, true);
    expect(t.level).toBe(1);
    expect(t.reasons).toContain('brak żołnierzy');
  });

  it('caps at 3', () => {
    const { st, nbs } = setup();
    const k = nbs[0];
    st.countries[k].attitude[1] = 5;
    st.countries[k].territory = 1500;
    st.battles = [{ attacker: k, defender: 1 } as GameState['battles'][number]];
    const t = threatLevel(st, 1, nbs, true);
    expect(t.per.get(k)!.level).toBe(3);
    expect(t.level).toBe(3);
  });

  it('lost half of the start territory → at least 2', () => {
    const { st, nbs } = setup();
    st.countries[1].territory = 240; // < 250; neighbours 500 → ratio ~2.08 → neighbour level 2 anyway
    for (const k of nbs) st.countries[k].territory = st.countries[k].prevTerritory = 260; // ratio ~1.08
    const t = threatLevel(st, 1, nbs, false);
    expect(t.level).toBe(2);
    expect(t.reasons).toContain('utracono połowę ziemi');
  });

  it('dead neighbours are ignored; worst tie-break = lowest attitude', () => {
    const { st, nbs } = setup();
    if (nbs.length < 2) return;
    const [a, b] = nbs;
    st.countries[a].attitude[1] = 15;
    st.countries[b].attitude[1] = 12;
    expect(threatLevel(st, 1, nbs, false).worst?.id).toBe(b);
    st.countries[b].alive = false;
    const t = threatLevel(st, 1, nbs, false);
    expect(t.per.has(b)).toBe(false);
    expect(t.worst?.id).toBe(a);
  });

  it('reasons non-empty whenever level > 0', () => {
    const { st, nbs } = setup();
    for (let att = 0; att <= 100; att += 10) {
      st.countries[nbs[0]].attitude[1] = att;
      const t = threatLevel(st, 1, nbs, att % 20 === 0);
      if (t.level > 0) expect(t.reasons.length).toBeGreaterThan(0);
    }
  });
});
