import { describe, it, expect } from 'vitest';
import { generateMap, MapEngine } from '../src/engine/map';
import { makeRng } from '../src/engine/rng';

function components(m: MapEngine, id: number): number {
  const seen = new Set<number>();
  let comps = 0;
  for (const s of m.cells[id]) {
    if (seen.has(s)) continue;
    comps++;
    const st = [s]; seen.add(s);
    while (st.length) {
      const p = st.pop()!;
      for (let d = 0; d < 4; d++) { const q = m.nb(p, d); if (q >= 0 && m.owner[q] === id && !seen.has(q)) { seen.add(q); st.push(q); } }
    }
  }
  return comps;
}

describe('map generation', () => {
  for (const [n, size, cyl] of [[5, 50, false], [5, 50, true], [20, 100, true], [45, 150, false]] as const) {
    it(`n=${n} size=${size} cyl=${cyl}: full coverage, equal areas`, () => {
      const t0 = Date.now();
      const md = generateMap(makeRng(1234 + n), size, n, cyl);
      const m = MapEngine.fromData(md);
      expect(md.owner.every((o) => o >= 1 && o <= n)).toBe(true);
      const areas = m.area.slice(1);
      expect(Math.max(...areas) - Math.min(...areas)).toBeLessThanOrEqual(1);
      expect(areas.reduce((a, b) => a + b, 0)).toBe(size * size);
      for (let i = 1; i <= n; i++) expect(m.neighbourList(i).length).toBeGreaterThan(0);
      const frag = Array.from({ length: n }, (_, k) => components(m, k + 1));
      console.log(`n=${n} ${Date.now() - t0}ms areas ${Math.min(...areas)}-${Math.max(...areas)} fragments`, frag.join(','));
    });
  }

  it('transfer moves cells along common border and keeps counts consistent', () => {
    const md = generateMap(makeRng(7), 50, 5, false);
    const m = MapEngine.fromData(md);
    const a = 1, b = m.neighbourList(1)[0];
    const a0 = m.area[a], b0 = m.area[b];
    const moved = m.transfer(a, b, 37);
    expect(moved).toBe(37);
    expect(m.area[a]).toBe(a0 - 37);
    expect(m.area[b]).toBe(b0 + 37);
    const m2 = MapEngine.fromData({ ...md, owner: m.toOwnerArray() });
    expect(Array.from(m2.border)).toEqual(Array.from(m.border));
    expect(m2.area).toEqual(m.area);
  });
});
