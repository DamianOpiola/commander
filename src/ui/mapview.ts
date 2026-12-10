// Map rendering on a canvas (km² cells drawn with smoothed, hand-drawn borders) – "operations map" look (UI_PLAN C.13, D.2).
import type { Game } from '../engine';
import { t as tr, properName } from '../i18n';

export interface MapView { canvas: HTMLCanvasElement; wrap: HTMLElement; draw(sel?: number): void; setThreat(ids: Set<number>): void; }

export interface MapOpts {
  showAll: boolean;
  onPick?: (cid: number) => void;
  scale?: number;
  labels?: boolean;
  legend?: boolean;
  hover?: boolean;
  grid?: boolean;
  frame?: boolean;
  threat?: Set<number>;
  title?: string;
}

const FONT_FALLBACK = 'Oswald, Bahnschrift, "Arial Narrow", sans-serif';
const FOG: [number, number, number] = [0x1a, 0x1f, 0x1a];
const FOG_LINE: [number, number, number] = [0x25, 0x2c, 0x25];
const THREAT_RGB: [number, number, number] = [0xff, 0x3b, 0x2f];
const STAR = '#d9a441';
const LABEL_STROKE = 'rgba(6,9,6,.9)';

// little-endian RGBA packing for a Uint32Array view on ImageData
const pack = (r: number, g: number, b: number) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
const rgb = (hex: string): [number, number, number] =>
  [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
/** Group thousands with a non-breaking space (pl-PL does not group 4-digit numbers). */
const fmtInt = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');

/** Displaced sample positions for the hand-drawn borders, shared by maps of the same size. */
const GEO_CACHE = new Map<string, { su: Float32Array; sv: Float32Array }>();

function starPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, ro: number) {
  const ri = ro * 0.42;
  ctx.beginPath();
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + k * Math.PI / 5;
    const r = k % 2 ? ri : ro;
    const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
    if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
  }
  ctx.closePath();
}

export function makeMap(game: Game, opts: MapOpts): MapView {
  const st = game.state;
  const { w, h } = st.map;
  const scale = opts.scale ?? Math.max(2, Math.floor(720 / w));
  const W = w * scale, H = h * scale;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  canvas.setAttribute('aria-label', 'Mapa');
  canvas.setAttribute('role', 'img');
  const ctx = canvas.getContext('2d')!;

  const wrap = document.createElement('div');
  wrap.className = 'mapwrap';
  if (opts.frame) wrap.classList.add('frame');
  if (opts.grid) wrap.classList.add('grid');
  if (opts.title) {
    const bar = document.createElement('div');
    bar.className = 'mapbar';
    bar.textContent = opts.title;
    wrap.append(bar);
  }
  // stage = positioning context covering only the canvas (grid overlay + tooltip live here)
  const stage = document.createElement('div');
  stage.className = 'mapstage';
  stage.style.position = 'relative';
  stage.append(canvas);
  const gridEl = document.createElement('div');
  gridEl.className = 'mapgrid';
  gridEl.setAttribute('aria-hidden', 'true');
  gridEl.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  stage.append(gridEl);
  const tip = document.createElement('div');
  tip.className = 'tip'; tip.hidden = true;
  stage.append(tip);
  wrap.append(stage);

  const me = game.me?.id ?? st.settings.humanCountry;
  let currentSel = 0;
  let threat = new Set<number>(opts.threat ?? []);
  wrap.classList.toggle('threat', threat.size > 0);

  function visibleSet() {
    const visible = new Set<number>();
    if (opts.showAll || !me) for (let i = 1; i <= st.map.n; i++) visible.add(i);
    else { visible.add(me); for (const k of game.map.neighbourList(me)) visible.add(k); }
    return visible;
  }

  // reusable buffers
  const img = ctx.createImageData(W, H);
  const buf = new Uint32Array(img.data.buffer);
  const WHITE = pack(255, 255, 255), BLACK = pack(0, 0, 0), RED = pack(...THREAT_RGB);
  // deterministic paper noise mask (0 none, 1 = +6, 2 = -6), ~1 pixel in 5. The plain
  // (x*7+y*13+dx*3+dy*5)%5 lattice forms visible stripes at large scales, so it is mixed with an integer hash.
  const noise = new Uint8Array(W * H);
  for (let Y = 0, i = 0; Y < H; Y++) for (let X = 0; X < W; X++, i++) {
    const x = (X / scale) | 0, y = (Y / scale) | 0, dx = X - x * scale, dy = Y - y * scale;
    let k = (Math.imul(X, 0x27d4eb2d) ^ Math.imul(Y, 0x165667b1)) + (x * 7 + y * 13 + dx * 3 + dy * 5);
    k = Math.imul(k ^ (k >>> 15), 0x85ebca6b); k ^= k >>> 13;
    const m = (k >>> 0) % 10;
    noise[i] = m === 0 ? 1 : m === 1 ? 2 : 0;
  }

  // ---------------------------------------------------------------- hand-drawn borders
  // The game itself works on km² cells; only the picture is smoothed. Every screen pixel samples the
  // ownership at a slightly displaced position (smooth value noise = wobbly, hand-drawn line) and
  // takes the owner with the largest bilinear weight of the 4 nearest cell centres (no staircases).
  // The displacement is small and gentle (slope < 0.6), so 1-cell corridors and single cells stay
  // visible and nothing gets detached. Clicks use the same raster, so you pick what you see.
  const seed = (w * 73856093) ^ (h * 19349663) ^ 0x5bd1e995;
  const hash = (x: number, y: number, k: number) => {
    let t = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(k + seed, 0x9e3779b1);
    t = Math.imul(t ^ (t >>> 15), 0x85ebca6b); t ^= t >>> 13; t = Math.imul(t, 0xc2b2ae35); t ^= t >>> 16;
    return ((t >>> 0) / 4294967295) * 2 - 1;
  };
  const vnoise = (x: number, y: number, k: number) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash(x0, y0, k), b = hash(x0 + 1, y0, k), c = hash(x0, y0 + 1, k), d = hash(x0 + 1, y0 + 1, k);
    const top = a + (b - a) * sx, bot = c + (d - c) * sx;
    return top + (bot - top) * sy;
  };
  const A1 = 0.30, P1 = 3.0, A2 = 0.08, P2 = 1.0;   // amplitude (cells) / period (cells) of the two octaves
  const gkey = `${w}x${h}@${scale}`;
  let geo = GEO_CACHE.get(gkey);
  if (!geo) {
    geo = { su: new Float32Array(W * H), sv: new Float32Array(W * H) };
    for (let Y = 0, i = 0; Y < H; Y++) for (let X = 0; X < W; X++, i++) {
      const u = (X + 0.5) / scale, v = (Y + 0.5) / scale;
      geo.su[i] = u + A1 * vnoise(u / P1, v / P1, 1) + A2 * vnoise(u / P2, v / P2, 3);
      geo.sv[i] = v + A1 * vnoise(u / P1, v / P1, 2) + A2 * vnoise(u / P2, v / P2, 4);
    }
    if (GEO_CACHE.size > 6) GEO_CACHE.clear();
    GEO_CACHE.set(gkey, geo);
  }
  const { su, sv } = geo;
  const pix = new Int16Array(W * H);     // owner per screen pixel
  const pcell = new Int32Array(W * H);   // cell the pixel belongs to (for the changed-owner hatch)
  let rasterOf: Uint16Array | null = null;
  function raster() {
    const own = st.map.owner, cyl = st.map.cyl;
    if (rasterOf && rasterOf.length === own.length && rasterOf.every((v, k) => v === own[k])) return;
    rasterOf = Uint16Array.from(own);
    const cid = (x: number, y: number) => {
      y = y < 0 ? 0 : y >= h ? h - 1 : y;
      if (x < 0) x = cyl ? x + w : 0; else if (x >= w) x = cyl ? x - w : w - 1;
      return y * w + x;
    };
    const ids = [0, 0, 0, 0], wt = [0, 0, 0, 0];
    for (let i = 0; i < W * H; i++) {
      const gx = su[i] - 0.5, gy = sv[i] - 0.5;
      const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
      ids[0] = cid(x0, y0); ids[1] = cid(x0 + 1, y0); ids[2] = cid(x0, y0 + 1); ids[3] = cid(x0 + 1, y0 + 1);
      wt[0] = (1 - fx) * (1 - fy); wt[1] = fx * (1 - fy); wt[2] = (1 - fx) * fy; wt[3] = fx * fy;
      let best = -1, bwt = -1, bc = ids[0], bcw = -1;
      for (let k = 0; k < 4; k++) {
        const o = own[ids[k]];
        let sum = 0;
        for (let j = 0; j < 4; j++) if (own[ids[j]] === o) sum += wt[j];
        if (sum > bwt + 1e-9) { bwt = sum; best = o; }
      }
      for (let k = 0; k < 4; k++) if (own[ids[k]] === best && wt[k] > bcw) { bcw = wt[k]; bc = ids[k]; }
      pix[i] = best; pcell[i] = bc;
    }
  }
  /** Chessboard distance (in pixels, capped at 255) from every pixel to the nearest pixel where mask=1. */
  function distTo(mask: Uint8Array) {
    const d = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) d[i] = mask[i] ? 0 : 255;
    for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) {
      const i = Y * W + X; let m = d[i];
      if (m === 0) continue;
      if (X > 0 && d[i - 1] + 1 < m) m = d[i - 1] + 1;
      if (Y > 0) { const j = i - W; if (d[j] + 1 < m) m = d[j] + 1; if (X > 0 && d[j - 1] + 1 < m) m = d[j - 1] + 1; if (X < W - 1 && d[j + 1] + 1 < m) m = d[j + 1] + 1; }
      d[i] = m;
    }
    for (let Y = H - 1; Y >= 0; Y--) for (let X = W - 1; X >= 0; X--) {
      const i = Y * W + X; let m = d[i];
      if (m === 0) continue;
      if (X < W - 1 && d[i + 1] + 1 < m) m = d[i + 1] + 1;
      if (Y < H - 1) { const j = i + W; if (d[j] + 1 < m) m = d[j] + 1; if (X > 0 && d[j - 1] + 1 < m) m = d[j - 1] + 1; if (X < W - 1 && d[j + 1] + 1 < m) m = d[j + 1] + 1; }
      d[i] = m;
    }
    return d;
  }

  function drawPixels(sel: number, visible: Set<number>) {
    raster();
    const n = st.map.n;
    const prev = st.map.prev;
    // per-country palettes: base (darkened 12 %), noise +6 / -6, hatch colour (prev owner)
    const base: number[] = [], hi: number[] = [], lo: number[] = [], hatch: number[] = [];
    const isVis = new Uint8Array(n + 1), isHL = new Uint8Array(n + 1), isThr = new Uint8Array(n + 1);
    for (let i = 0; i <= n; i++) {
      const c = st.countries[i];
      const v = i > 0 && visible.has(i);
      isVis[i] = v ? 1 : 0;
      const [r, g, b] = v && c ? rgb(c.color).map((k) => k * 0.88) : FOG;
      base[i] = pack(clamp(r), clamp(g), clamp(b));
      hi[i] = v ? pack(clamp(r + 6), clamp(g + 6), clamp(b + 6)) : base[i];
      lo[i] = v ? pack(clamp(r - 6), clamp(g - 6), clamp(b - 6)) : base[i];
      hatch[i] = v ? pack(clamp(r * 0.82), clamp(g * 0.82), clamp(b * 0.82)) : pack(...FOG_LINE);
      isHL[i] = v && (i === me || (sel > 0 && i === sel)) ? 1 : 0;
      isThr[i] = v && me > 0 && i !== me && threat.has(i) ? 1 : 0;
    }
    const fogLine = pack(...FOG_LINE);
    const selTint = (i: number) => { const [r, g, b] = rgb(st.countries[i].color).map((k) => k * 0.88 + 18); return pack(clamp(r), clamp(g), clamp(b)); };
    const selBase = sel > 0 && isVis[sel] ? selTint(sel) : 0;

    const S = scale;
    const bw = S >= 6 ? Math.round(S / 3) : Math.min(2, S - 1 || 1);   // white outline width
    const rw = Math.min(S, S >= 6 ? Math.max(2, Math.round(S / 3)) : 2); // red threat edge width
    const N = W * H;
    // boundary pixels (a 4-neighbour has another owner), highlighted pixels, my pixels
    const edge = new Uint8Array(N), hlMask = new Uint8Array(N), meMask = new Uint8Array(N);
    let anyThr = false;
    for (let i = 0; i < N; i++) {
      const o = pix[i], X = i % W;
      if ((X > 0 && pix[i - 1] !== o) || (X < W - 1 && pix[i + 1] !== o) || (i >= W && pix[i - W] !== o) || (i < N - W && pix[i + W] !== o)) edge[i] = 1;
      if (isHL[o]) hlMask[i] = 1;
      if (o === me) meMask[i] = 1;
      if (isThr[o]) anyThr = true;
    }
    const dEdge = distTo(edge);
    const dHL = distTo(hlMask);
    const k0 = isHL[me] ? 1 : 0;
    const dMe = anyThr ? distTo(meMask) : null;

    for (let Y = 0, i = 0; Y < H; Y++) for (let X = 0; X < W; X++, i++) {
      const o = pix[i];
      const vis = isVis[o] === 1;
      const b0 = selBase && o === sel ? selBase : base[o];
      let col: number;
      if (!vis) col = (X - Y) % 6 === 0 ? fogLine : b0;
      else if (noise[i]) col = noise[i] === 1 ? hi[o] : lo[o];
      else col = b0;
      if (isHL[o]) {
        // two highlighted countries touching (own + selected): 1 px black seam between the white outlines
        if (edge[i] && ((X < W - 1 && pix[i + 1] !== o && isHL[pix[i + 1]]) || (i < N - W && pix[i + W] !== o && isHL[pix[i + W]]))) { buf[i] = BLACK; continue; }
        if (dEdge[i] < bw) { buf[i] = WHITE; continue; }
      } else {
        if (dHL[i] === 1) { buf[i] = BLACK; continue; }   // 1 px black just outside a white outline
        if (dMe && isThr[o] && dMe[i] <= rw + k0) { buf[i] = RED; continue; }
        // ordinary black border, drawn on one side of each pair; none between two fogged areas
        if (edge[i]) {
          const r = X < W - 1 ? pix[i + 1] : o, d = i < N - W ? pix[i + W] : o;
          if ((r !== o && (vis || isVis[r])) || (d !== o && (vis || isVis[d]))) { buf[i] = BLACK; continue; }
        }
      }
      // changed-owner hatching (stripes of the previous owner's colour)
      const c = pcell[i];
      if (vis && prev && prev[c] !== undefined && prev[c] !== o && (X + Y) % 4 === 0) { buf[i] = isVis[prev[c]] ? hatch[prev[c]] : fogLine; continue; }
      buf[i] = col;
    }
    ctx.putImageData(img, 0, 0);
  }

  function drawLabels(visible: Set<number>) {
    const fs = Math.round(Math.min(22, Math.max(11, scale * 3.2)));
    const fam = getComputedStyle(document.documentElement).getPropertyValue('--font-display').trim();
    ctx.font = `600 ${fs}px ${FONT_FALLBACK}`;
    if (fam) ctx.font = `600 ${fs}px ${fam}`;   // invalid values are ignored by the canvas
    const c2 = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
    if ('letterSpacing' in c2) c2.letterSpacing = '1px';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.miterLimit = 2;
    const placed: [number, number, number, number][] = [];
    const hit = (a: [number, number, number, number]) => placed.some((b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]);
    // own country first, then the biggest ones – small countries yield on collisions
    const order: number[] = [];
    for (let i = 1; i <= st.map.n; i++) order.push(i);
    order.sort((a, b) => (b === me ? 1 : 0) - (a === me ? 1 : 0) || (game.map.cells[b]?.length ?? 0) - (game.map.cells[a]?.length ?? 0));
    for (const i of order) {
      const c = st.countries[i];
      if (!c || !c.alive || !visible.has(i)) continue;
      const cells = game.map.cells[i];
      if (!cells || !cells.length) continue;
      if (cells.length * scale * scale < fs * fs * 3) continue;   // skip labels for tiny countries
      let sx = 0, sy = 0;
      for (const p of cells) { sx += p % w; sy += Math.floor(p / w); }
      const mx = sx / cells.length, my = sy / cells.length;
      let best = cells[0], bd = 1e9;
      for (const p of cells) { const d = (p % w - mx) ** 2 + (Math.floor(p / w) - my) ** 2; if (d < bd) { bd = d; best = p; } }
      const tx = (best % w + 0.5) * scale, ty = (Math.floor(best / w) + 0.5) * scale;
      const label = properName(c.name).toUpperCase();
      const tw = ctx.measureText(label).width;
      const star = i === me;
      const sr = fs * 0.5, gap = fs * 0.3;
      const total = tw + (star ? sr * 2 + gap : 0);
      let x0 = Math.round(tx - total / 2);
      x0 = Math.max(4, Math.min(W - total - 4, x0));
      // try the anchor, then nudge up/down by one line; skip the label if it still collides
      let y0 = -1;
      for (const off of [0, -1.1, 1.1]) {
        const yy = Math.round(Math.max(fs * 0.6, Math.min(H - fs * 0.6, ty + off * fs)));
        const box: [number, number, number, number] = [x0 - 3, yy - fs * 0.6, x0 + total + 3, yy + fs * 0.6];
        if (!hit(box)) { y0 = yy; placed.push(box); break; }
      }
      if (y0 < 0) continue;
      if (star) {
        starPath(ctx, x0 + sr, y0 - fs * 0.04, sr);
        ctx.lineWidth = 3; ctx.strokeStyle = LABEL_STROKE; ctx.stroke();
        ctx.fillStyle = STAR; ctx.fill();
        x0 += sr * 2 + gap;
      }
      ctx.lineWidth = 3; ctx.strokeStyle = LABEL_STROKE; ctx.fillStyle = '#fff';
      ctx.strokeText(label, x0, y0); ctx.fillText(label, x0, y0);
    }
  }

  function draw(sel = 0) {
    currentSel = sel;
    const visible = visibleSet();
    drawPixels(sel, visible);
    if (opts.labels !== false) drawLabels(visible);
  }

  const cellAt = (ev: { clientX: number; clientY: number }) => {
    const r = canvas.getBoundingClientRect();
    const X = Math.floor((ev.clientX - r.left) / r.width * W);
    const Y = Math.floor((ev.clientY - r.top) / r.height * H);
    if (X < 0 || Y < 0 || X >= W || Y >= H) return 0;
    raster();
    return pix[Y * W + X];   // the owner drawn under the pointer (smoothed borders)
  };
  canvas.addEventListener('click', (ev) => {
    const o = cellAt(ev);
    tip.hidden = true;
    if (o && opts.onPick) opts.onPick(o);
  });
  if (opts.hover !== false) {
    canvas.addEventListener('pointermove', (ev) => {
      if (ev.pointerType === 'touch') return;
      const o = cellAt(ev);
      if (!o) { tip.hidden = true; return; }
      const c = st.countries[o];
      if (!visibleSet().has(o)) { tip.textContent = tr('mapv.unknown'); tip.hidden = false; return; }
      const parts = [properName(c.name).toUpperCase()];
      if (o === me) parts.push(tr('mapv.you'));
      parts.push(`${fmtInt(c.territory)} km²`);
      if (o !== me && me) parts.push(tr('mapv.attitude', { a: c.attitude[me] ?? 100 }));
      if (threat.has(o) && o !== me) parts.push(tr('mapv.threat'));
      tip.textContent = parts.join(' · ');
      tip.hidden = false;
    });
    canvas.addEventListener('pointerleave', () => { tip.hidden = true; });
  }

  let legendEl: HTMLElement | null = null;
  function buildLegend() {
    if (!opts.legend) return;
    const lg = document.createElement('div');
    lg.className = 'maplegend';
    const key = (bg: string, txt: string, cls: string) => {
      const k = document.createElement('span');
      k.className = `key ${cls}`;
      const sw = document.createElement('i');
      sw.style.background = bg;
      k.append(sw, document.createTextNode(txt));
      return k;
    };
    lg.append(key('#fff', tr('mapv.legSel'), 'k-sel'),
      key('repeating-linear-gradient(45deg,#8a8a7a 0 2px,#3a3f36 2px 4px)', tr('mapv.legChanged'), 'k-changed'));
    if (!opts.showAll) lg.append(key('repeating-linear-gradient(135deg,#3a4538 0 1px,#1a1f1a 1px 4px)', tr('mapv.legFog'), 'k-fog'));
    if (threat.size > 0) lg.append(key('#ff3b2f', tr('mapv.threat'), 'k-threat'));
    if (legendEl) legendEl.replaceWith(lg); else wrap.append(lg);
    legendEl = lg;
  }
  buildLegend();

  function setThreat(ids: Set<number>) {
    threat = new Set(ids);
    wrap.classList.toggle('threat', threat.size > 0);
    buildLegend();
    draw(currentSel);
  }

  draw();
  return { canvas, wrap, draw: (s) => draw(s ?? currentSel), setThreat };
}
