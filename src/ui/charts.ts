// Development charts (end-of-game summary): one line per country over the years, own country drawn
// thickest and on top. Canvas, crisp on HiDPI, resizes with its box, hover shows the values of a year.
import { t } from '../i18n';

export interface Series { id: number; name: string; color: string; values: (number | null)[]; me?: boolean; dead?: number }

export interface ChartView { el: HTMLElement; set(series: Series[], years: number[], unit: string): void }

const fmt = (n: number) => Math.round(n).toLocaleString(t('fmt.locale'));
const dec2 = (n: number) => n.toLocaleString(t('fmt.locale'), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function niceStep(range: number, ticks: number) {
  const raw = range / Math.max(1, ticks);
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

export function makeChart(): ChartView {
  const el = document.createElement('div');
  el.className = 'chart';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  const tip = document.createElement('div');
  tip.className = 'chart-tip'; tip.hidden = true;
  el.append(canvas, tip);
  const ctx = canvas.getContext('2d')!;
  let series: Series[] = [], years: number[] = [], unit = '';
  let hoverIdx = -1;
  const PAD = { l: 58, r: 14, t: 12, b: 26 };

  function geom() {
    const w = Math.max(280, el.clientWidth || 600), h = Math.round(Math.min(420, Math.max(220, w * 0.48)));
    return { w, h };
  }
  function draw() {
    const { w, h } = geom();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const css = getComputedStyle(document.documentElement);
    const ink = css.getPropertyValue('--muted').trim() || '#8a8f80';
    const line = css.getPropertyValue('--line').trim() || '#2a2f28';
    const font = css.getPropertyValue('--font-display').trim() || 'sans-serif';
    let max = 0;
    for (const s of series) for (const v of s.values) if (v != null && v > max) max = v;
    if (max <= 0) max = 1;
    const step = niceStep(max, 5);
    const top = Math.ceil(max / step) * step;
    const n = years.length;
    const X = (i: number) => PAD.l + (n <= 1 ? 0 : (i / (n - 1)) * (w - PAD.l - PAD.r));
    const Y = (v: number) => h - PAD.b - (v / top) * (h - PAD.t - PAD.b);
    // grid + axes
    ctx.font = `500 11px ${font}`; ctx.fillStyle = ink; ctx.strokeStyle = line; ctx.lineWidth = 1;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let v = 0; v <= top + 1e-9; v += step) {
      const y = Math.round(Y(v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(w - PAD.r, y); ctx.stroke();
      ctx.fillText(step < 1 ? dec2(v) : fmt(v), PAD.l - 6, y);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const yStep = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((w - PAD.l - PAD.r) / 44))));
    for (let i = 0; i < n; i += yStep) ctx.fillText(String(years[i]), X(i), h - PAD.b + 6);
    // lines: others first, own country last and thickest
    const order = [...series].sort((a, b) => Number(!!a.me) - Number(!!b.me));
    for (const s of order) {
      ctx.strokeStyle = s.color; ctx.lineWidth = s.me ? 3.2 : 1.6; ctx.globalAlpha = s.me ? 1 : 0.85;
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.beginPath();
      let pen = false;
      s.values.forEach((v, i) => {
        if (v == null) { pen = false; return; }
        const x = X(i), y = Y(v);
        if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        pen = true;
      });
      ctx.stroke();
      // a cross where the country was destroyed
      if (s.dead) {
        const i = years.indexOf(s.dead);
        if (i >= 0) {
          const x = X(i), y = Y(0); ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(x - 4, y - 4); ctx.lineTo(x + 4, y + 4); ctx.moveTo(x + 4, y - 4); ctx.lineTo(x - 4, y + 4); ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;
    if (hoverIdx >= 0 && hoverIdx < n) {
      const x = Math.round(X(hoverIdx)) + 0.5;
      ctx.strokeStyle = ink; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, PAD.t); ctx.lineTo(x, h - PAD.b); ctx.stroke(); ctx.setLineDash([]);
      for (const s of order) { const v = s.values[hoverIdx]; if (v == null) continue; ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(X(hoverIdx), Y(v), s.me ? 4 : 2.5, 0, Math.PI * 2); ctx.fill(); }
    }
    canvas.setAttribute('aria-label', t('chart.aria', { unit, n: series.length, from: years[0] ?? '', to: years[n - 1] ?? '' }));
    return { X, n, w };
  }
  function showTip(ev: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    const { w } = geom(); const n = years.length;
    if (!n) return;
    const fx = (ev.clientX - r.left - PAD.l) / (w - PAD.l - PAD.r);
    hoverIdx = Math.max(0, Math.min(n - 1, Math.round(fx * (n - 1))));
    draw();
    const rows = series.map((s) => ({ s, v: s.values[hoverIdx] })).filter((x) => x.v != null).sort((a, b) => (b.v as number) - (a.v as number)).slice(0, 8);
    tip.innerHTML = '';
    const head = document.createElement('b'); head.textContent = t('chart.year', { y: years[hoverIdx] }); tip.append(head);
    for (const { s, v } of rows) {
      const d = document.createElement('div');
      const sw = document.createElement('i'); sw.style.background = s.color;
      const nm = document.createElement('span'); nm.textContent = s.name; if (s.me) nm.style.fontWeight = '700';
      const val = document.createElement('span'); val.className = 'v'; val.textContent = `${(v as number) < 10 && !Number.isInteger(v) ? dec2(v as number) : fmt(v as number)} ${unit}`;
      d.append(sw, nm, val); tip.append(d);
    }
    tip.hidden = false;
    const x = ev.clientX - r.left;
    tip.style.left = `${x > r.width / 2 ? Math.max(4, x - tip.offsetWidth - 12) : x + 12}px`;
    tip.style.top = '8px';
  }
  canvas.addEventListener('pointermove', showTip);
  canvas.addEventListener('pointerdown', showTip);
  canvas.addEventListener('pointerleave', () => { hoverIdx = -1; tip.hidden = true; draw(); });
  new ResizeObserver(() => draw()).observe(el);
  return { el, set(s, y, u) { series = s; years = y; unit = u; hoverIdx = -1; tip.hidden = true; draw(); } };
}
