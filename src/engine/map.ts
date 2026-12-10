// Map representation, generation and territory transfer.
// Map generator.
import { dRound, trunc } from './numeric';
import { RngState, randInt, randFloat } from './rng';

export interface MapData {
  w: number;
  h: number;
  cyl: boolean;        // cylinder: left/right edges wrap
  n: number;           // number of countries (ids 1..n)
  owner: number[];     // w*h, index = y*w + x
  prev: number[];      // owner snapshot at start of last turn (for "transferred" hatching)
}

const L = 0, U = 1, R = 2, D = 3;

/** Working engine over MapData with incremental neighbour counts and border lengths. */
export class MapEngine {
  w: number; h: number; cyl: boolean; n: number;
  owner: Uint8Array;
  same: Uint8Array;            // number of 4-neighbours with same owner
  border: Int32Array;          // (n+1)*(n+1): border[i*(n+1)+j] pairs of adjacent cells, j=0 -> map edge
  cells: number[][];           // cells[i] list of positions in acquisition order (index 1..n)
  area: number[];
  mark: Uint8Array;

  constructor(w: number, h: number, cyl: boolean, n: number) {
    this.w = w; this.h = h; this.cyl = cyl; this.n = n;
    this.owner = new Uint8Array(w * h);
    this.same = new Uint8Array(w * h);
    this.border = new Int32Array((n + 1) * (n + 1));
    this.cells = Array.from({ length: n + 1 }, () => []);
    this.area = new Array(n + 1).fill(0);
    this.mark = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) {
      let c = 0;
      for (let d = 0; d < 4; d++) if (this.nb(p, d) >= 0) c++;
      this.same[p] = c;
    }
  }

  static fromData(m: MapData): MapEngine {
    const e = new MapEngine(m.w, m.h, m.cyl, m.n);
    e.loadOwners(m.owner);
    return e;
  }

  /** Rebuild all derived structures from an owner grid ("Recount"). */
  loadOwners(own: ArrayLike<number>): void {
    const { w, h, n } = this;
    this.owner.set(own as any);
    this.border.fill(0);
    for (let i = 0; i <= n; i++) { this.cells[i] = []; this.area[i] = 0; }
    for (let p = 0; p < w * h; p++) {
      const o = this.owner[p];
      if (o) { this.cells[o].push(p); this.area[o]++; }
      let s = 0;
      for (let d = 0; d < 4; d++) {
        const q = this.nb(p, d);
        if (q < 0) { if (o) this.border[o * (n + 1)] += 1; continue; }
        const oq = this.owner[q];
        if (oq === o) s++;
        // count each unordered pair once from both sides (matches incremental updates)
        if (o && oq && oq !== o) this.border[o * (n + 1) + oq] += 1;
      }
      this.same[p] = o ? s : this.same[p];
    }
  }

  toOwnerArray(): number[] { return Array.from(this.owner); }

  /** Neighbour in direction d (0=L,1=U,2=R,3=D) or -1. */
  nb(p: number, d: number): number {
    const { w, h, cyl } = this;
    const x = p % w, y = (p - x) / w;
    switch (d) {
      case L: return x > 0 ? p - 1 : cyl ? p + w - 1 : -1;
      case U: return y > 0 ? p - w : -1;
      case R: return x < w - 1 ? p + 1 : cyl ? p - w + 1 : -1;
      default: return y < h - 1 ? p + w : -1;
    }
  }

  countNb(p: number, c: number): number {
    let k = 0;
    for (let d = 0; d < 4; d++) { const q = this.nb(p, d); if (q >= 0 && this.owner[q] === c) k++; }
    return k;
  }

  /** SetOwner. Does not maintain area/cells. */
  setOwner(p: number, nw: number): void {
    const old = this.owner[p];
    if (old === nw) return;
    const n1 = this.n + 1;
    this.owner[p] = nw;
    this.same[p] = this.countNb(p, nw);
    for (let d = 0; d < 4; d++) {
      const q = this.nb(p, d);
      if (q < 0) {
        if (old) this.border[old * n1]--;
        if (nw) this.border[nw * n1]++;
        continue;
      }
      const o = this.owner[q];
      if (o === nw) this.same[q]++; else if (o === old) this.same[q]--;
      if (o !== 0) {
        if (old && o !== old) { this.border[old * n1 + o]--; this.border[o * n1 + old]--; }
        if (nw && o !== nw) { this.border[nw * n1 + o]++; this.border[o * n1 + nw]++; }
        if (old && o === old) { /* internal edge of old became border old|nw */ }
      }
    }
  }

  neighbours(i: number, j: number): boolean {
    return i !== j && this.border[i * (this.n + 1) + j] > 0;
  }

  neighbourList(i: number): number[] {
    const r: number[] = [];
    for (let j = 1; j <= this.n; j++) if (this.neighbours(i, j)) r.push(j);
    return r;
  }

  /**
   * Transfer up to `count` cells from A (loser/donor) to B.
   * Layers from the common border into A; protruding cells (0-1 same neighbours) first.
   * Returns number of cells actually moved.
   */
  transfer(A: number, B: number, count: number): number {
    if (count <= 0 || !this.neighbours(A, B)) return 0;
    const list: number[] = [];
    for (const c of this.cells[B]) if (this.owner[c] === B && this.same[c] < 4 && this.countNb(c, A) > 0) list.push(c);
    if (list.length === 0) return 0;
    const added0 = list.length;
    let start = 0;
    for (const c of this.cells[A]) this.mark[c] = 0;
    const order = [L, U, D, R];
    let moved = 0;
    for (;;) {
      const buckets: number[][] = [[], [], [], []];
      const enabled = [true, true, true, true];
      let total = 0, weak = 0;
      for (let k = start; k < list.length; k++) {
        const c = list[k];
        for (const d of order) {
          const q = this.nb(c, d);
          if (q >= 0 && this.owner[q] === A && this.mark[q] === 0) {
            let b = this.same[q];
            if (b > 3) b = 3;
            this.mark[q] = 1; buckets[b].push(q); total++;
            if (b <= 1) weak++;
          }
        }
      }
      if (total < 1) break;
      if (weak > 0) { enabled[2] = false; enabled[3] = false; }
      for (let b = 0; b < 4 && count > 0; b++) {
        if (!enabled[b]) continue;
        for (const q of buckets[b]) {
          if (count <= 0) break;
          if (this.owner[q] !== A) continue;
          this.setOwner(q, B); count--; moved++; list.push(q);
        }
      }
      if (count > 0) {
        for (const bk of buckets) for (const q of bk) this.mark[q] = 0;
        while (start < list.length && this.countNb(list[start], A) === 0) start++;
      } else break;
    }
    for (let k = added0; k < list.length; k++) this.cells[B].push(list[k]);
    this.area[B] += list.length - added0;
    this.cells[A] = this.cells[A].filter((c) => this.owner[c] === A);
    this.area[A] = this.cells[A].length;
    return moved;
  }

  bbox(i: number): [number, number, number, number] {
    let x0 = this.w, y0 = this.h, x1 = -1, y1 = -1;
    for (const p of this.cells[i]) {
      const x = p % this.w, y = (p - x) / this.w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return [x0, y0, x1, y1];
  }
}

// ---------------------------------------------------------------- generation

export function generateMap(rng: RngState, size: number, n: number, cyl: boolean): MapData {
  const W = size, H = size;
  const m = new MapEngine(W, H, cyl, n);
  const total = W * H;
  // 3.2 targets
  const base = Math.floor(total / n), rem = total % n;
  const target = new Array(n + 1).fill(base);
  target[0] = 0;
  let s = randInt(rng, n);
  for (let k = 0; k < rem; k++) { target[s + 1]++; s = (s + 1) % n; }
  let minDist = Math.floor(W / n) + 4;

  const putSeed = (p: number, id: number) => {
    m.setOwner(p, id); m.cells[id] = [p]; m.area[id] = 1;
  };

  if (n < 31) {
    // 3.3 random seeds
    const k = n <= 5 ? 4 : n <= 9 ? 2 : 1;
    let margin = Math.floor(Math.floor(W / n) / k);
    if (k === 1) margin += 1;
    const m0 = margin;
    const rx = Math.max(1, Math.floor((W - 2 * m0) / 2));
    const ry = Math.max(1, Math.floor((H - 2 * m0) / 2));
    const seeds: [number, number][] = [];
    for (let guard = 0; guard < 10000; guard++) {
      let placed = 1, tries = 1;
      seeds.length = 0;
      while (placed <= n && tries <= 50) {
        const x = 2 * randInt(rng, rx) + m0 - 1;
        const y = 2 * randInt(rng, ry) + m0 - 1;
        let ok = x >= 0 && y >= 0 && x < W && y < H && m.owner[y * W + x] === 0 &&
          x > margin && y > margin && W - x > margin && H - y > margin;
        if (ok) {
          for (const [sx, sy] of seeds) {
            if (dRound(Math.sqrt((sx - x) ** 2 + (sy - y) ** 2)) < minDist) { ok = false; break; }
          }
        }
        if (ok) { putSeed(y * W + x, placed); seeds.push([x, y]); placed++; tries = 1; }
        tries++;
      }
      minDist = Math.max(3, minDist - 1);
      margin = Math.max(2, margin - 1);
      if (placed > n) break;
      for (const [sx, sy] of seeds) { const p = sy * W + sx; m.setOwner(p, 0); }
      for (let i = 1; i <= n; i++) { m.cells[i] = []; m.area[i] = 0; }
    }
  } else {
    // 3.4 jittered grid
    const ids: number[] = [];
    for (let i = 1; i <= n; i++) ids.push(i);
    const r = dRound(Math.sqrt(n));
    const rows = r;
    const cellH = dRound(H / rows);
    let extra = n - r * r;
    for (let e = 1; e <= rows; e++) {
      let cols = r;
      if (extra > 0) { cols = r + 1; extra--; } else if (extra < 0) { cols = r - 1; extra++; }
      const cellW = dRound(W / cols);
      for (let f = 1; f <= cols; f++) {
        let x = dRound(cellW / 3) + (f - 1) * cellW + randInt(rng, dRound(cellW / 2));
        let y = dRound(cellH / 3) + (e - 1) * cellH + randInt(rng, dRound(cellH / 2));
        x = Math.min(W - 1, x); y = Math.min(H - 1, y);
        const id = ids.splice(randInt(rng, ids.length), 1)[0];
        let p = y * W + x;
        while (m.owner[p] !== 0) p = (p + 1) % (W * H);
        putSeed(p, id);
      }
    }
  }

  // 3.5 round-robin growth
  {
    const stuck = new Array(n + 1).fill(0);
    const scan = new Array(n + 1).fill(0);
    for (;;) {
      let allStuck = true;
      for (let i = 1; i <= n; i++) {
        if (stuck[i]) continue;
        stuck[i] = 1;
        for (let e = scan[i]; e < m.area[i]; e++) {
          const q = findEmptyNeighbour(m, rng, m.cells[i][e]);
          if (q >= 0) {
            m.setOwner(q, i); m.cells[i].push(q); m.area[i]++;
            stuck[i] = 0; break;
          }
          scan[i] = e;
        }
        if (!stuck[i]) allStuck = false;
      }
      if (allStuck) break;
    }
    // Safety: any leftover empty cell (should not happen) goes to an adjacent country.
    for (let p = 0; p < W * H; p++) if (m.owner[p] === 0) {
      for (let d = 0; d < 4; d++) { const q = m.nb(p, d); if (q >= 0 && m.owner[q]) { const o = m.owner[q]; m.setOwner(p, o); m.cells[o].push(p); m.area[o]++; break; } }
    }
  }

  // 3.7 greedy balance
  balanceGreedy(m, target);
  // 3.8 exchanges
  for (const p of [5, 75, 55, 15, 5]) exchange(m, p, target);
  // 3.9 exact balance
  balanceExact(m);

  const owner = m.toOwnerArray();
  return { w: W, h: H, cyl, n, owner, prev: owner.slice() };
}

function findEmptyNeighbour(m: MapEngine, rng: RngState, p: number): number {
  const d0 = randInt(rng, 4);
  for (let k = 0; k < 4; k++) {
    const q = m.nb(p, (d0 + k) % 4);
    if (q >= 0 && m.owner[q] === 0) return q;
  }
  return -1;
}

function balanceGreedy(m: MapEngine, target: number[]): void {
  const n = m.n;
  const donated = new Array(n + 1).fill(0);
  for (let it = 0; it < 80; it++) {
    let d = 0;
    for (let i = 1; i <= n; i++) {
      if (d === 0 && m.area[i] > target[i]) d = i;           // the original reads target[i+1] here; kept as target[i]
      if (d !== 0 && m.area[i] > m.area[d]) d = i;
    }
    if (d === 0) break;
    let r = 0;
    for (const j of m.neighbourList(d)) if (!donated[j] && (r === 0 || m.area[j] < m.area[r])) r = j;
    if (r === 0) donated.fill(0);
    else { donated[d] = 1; m.transfer(d, r, m.area[d] - target[d]); }
  }
}

function exchange(m: MapEngine, p: number, target: number[]): void {
  const f = Math.min(100, Math.max(0, p)) / 100;
  const n = m.n;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= n; j++) {
    if (!m.neighbours(i, j)) continue;
    const t = trunc(m.area[i] * f);
    const a0 = m.area[i];
    m.transfer(i, j, t);
    if (m.area[i] === a0 - t) {
      const b0 = m.area[j];
      m.transfer(j, i, t);
      if (m.area[j] !== b0 - t) balanceGreedy(m, target);
    } else balanceGreedy(m, target);
  }
}

function balanceExact(m: MapEngine): void {
  const n = m.n, total = m.w * m.h;
  const byArea = () => Array.from({ length: n }, (_, k) => k + 1).sort((a, b) => m.area[b] - m.area[a]);
  const tgt = new Array(n + 1).fill(Math.floor(total / n));
  const ord0 = byArea();
  for (let k = 0; k < total % n; k++) tgt[ord0[k]]++;
  for (let iter = 1; iter <= 80; iter++) {
    let done = true;
    for (let i = 1; i <= n; i++) if (m.area[i] !== tgt[i]) { done = false; break; }
    if (done) break;
    const area = m.area.slice();
    const deficit = tgt.map((t, i) => t - area[i]);
    const ord = byArea();
    let cur = ord[0];
    const S = new Set<number>([cur]);
    const chain: [number, number, number][] = [];
    for (let step = 0; step < n; step++) {
      let nxt = 0, best = 1e9;
      for (const j of m.neighbourList(cur)) {
        if (S.has(j)) continue;
        const nb = m.neighbourList(j).length;
        if (nb < best) { best = nb; nxt = j; }
      }
      if (!nxt) break;
      const amt = deficit[cur] < 0 ? -deficit[cur] : 0;
      area[cur] -= amt; deficit[cur] = 0; area[nxt] += amt; deficit[nxt] = tgt[nxt] - area[nxt];
      chain.push([cur, nxt, amt]); S.add(nxt); cur = nxt;
    }
    for (const [a, b, amt] of chain) if (amt > 0) m.transfer(a, b, amt);
  }
}

/** True if every cell belongs to one owner. */
export function singleOwner(m: MapData): number {
  const o = m.owner[0];
  for (let p = 1; p < m.owner.length; p++) if (m.owner[p] !== o) return 0;
  return o;
}

export { randFloat };
