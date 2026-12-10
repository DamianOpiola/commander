// Hidden test panel (shown by the caller only when the URL contains ?debug).
// Edits the human country directly; the caller saves and re-renders in onApply().
import type { Game } from '../engine';
import type { Country, General, Science } from '../engine/types';
import { dRound, f32 } from '../engine/numeric';
import { t, has } from '../i18n';

export const DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug');

const sciName = (i: number) => (has('sci.' + i) ? t('sci.' + i) : t('dbg.sciN', { i }));

// Survive the caller's re-render (the panel is rebuilt after onApply).
let keepOpen = false;
let notes: string[] = [];

/**
 * One discovery step – exact copy of the level-up branch of research_() in src/engine/economy.ts
 *, without consuming accumulated man-years (acc is left untouched).
 */
function discover(sc: Science, sciCostStep: number): void {
  sc.level += 1;
  const g = sciCostStep;
  sc.cost = dRound(sc.cost + g + sc.level * g / 1.2);
  sc.value = f32(sc.value + sc.inc + sc.level * sc.inc / 5);
}

/** Change the number of scientists keeping freeSci/workers consistent. */
function setScientists(c: Country, n: number): void {
  const delta = n - c.scientists;
  c.scientists = n;
  c.freeSci += delta;
  if (c.freeSci < 0) {
    // not enough idle scientists – unassign workers, last science first
    let deficit = -c.freeSci;
    c.freeSci = 0;
    for (let s = c.sciences.length - 1; s >= 0 && deficit > 0; s--) {
      const take = Math.min(deficit, c.sciences[s].workers);
      c.sciences[s].workers -= take;
      deficit -= take;
    }
  }
}

function clampInt(v: number, lo: number, hi: number): number { return Math.max(lo, Math.min(hi, Math.trunc(v))); }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** Labelled number input; returns the input so the caller can read it on apply. */
function numField(parent: HTMLElement, label: string, value: number, min?: number, max?: number): HTMLInputElement {
  const lab = el('label', 'row');
  const span = el('span', '', label);
  const inp = el('input');
  inp.type = 'number';
  inp.step = '1';
  inp.value = String(value);
  if (min !== undefined) inp.min = String(min);
  if (max !== undefined) inp.max = String(max);
  lab.append(span, inp);
  parent.appendChild(lab);
  return inp;
}

/** Parsed integer value, or null when the field is empty/invalid. */
function readInt(inp: HTMLInputElement): number | null {
  if (inp.value.trim() === '') return null;
  const v = Number(inp.value);
  return Number.isFinite(v) ? Math.trunc(v) : null;
}

export function debugPanel(game: Game, onApply: () => void): HTMLElement {
  const st = game.state;
  const me = game.me;
  const root = el('details', 'card debug');
  root.open = keepOpen;
  root.addEventListener('toggle', () => { keepOpen = root.open; });
  root.appendChild(el('summary', '', t('dbg.title')));
  const body = el('div', 'stack');
  root.appendChild(body);

  if (notes.length) {
    for (const n of notes) body.appendChild(el('p', 'note', n));
    notes = [];
  }

  // --- resources
  body.appendChild(el('h4', '', t('dbg.country', { name: me.name, km: me.territory })));
  const fSold = numField(body, t('w.soldiers'), me.soldiers, 0);
  const fMoney = numField(body, t('w.money'), me.money, 0);
  const fGrain = numField(body, t('w.grain'), me.grain, 0);
  const fPeas = numField(body, t('w.peasants'), me.peasants, 0);
  const fSci = numField(body, t('w.scientists'), me.scientists, 0);

  // --- sciences
  body.appendChild(el('h4', '', t('dbg.sciences')));
  const fLevels = me.sciences.map((sc, i) => numField(body, sciName(i), sc.level, sc.level));

  // --- own generals
  const gens = st.generals.filter((g) => g.owner === me.id);
  const fGens: { g: General; skill: HTMLInputElement; speed: HTMLInputElement; morale: HTMLInputElement; wit: HTMLInputElement; age: HTMLInputElement }[] = [];
  if (gens.length) body.appendChild(el('h4', '', t('dbg.generals')));
  for (const g of gens) {
    const box = el('fieldset', 'stack');
    box.appendChild(el('legend', '', g.name));
    fGens.push({
      g,
      skill: numField(box, t('dbg.skill'), g.skill, 0),
      speed: numField(box, t('w.speed'), g.speed, 1, 255),
      morale: numField(box, t('dbg.morale'), g.morale, 0, 100),
      wit: numField(box, t('dbg.wit'), g.wit, 2, 5),
      age: numField(box, t('w.age'), g.age, 15, 120),
    });
    body.appendChild(box);
  }

  const done = () => { keepOpen = true; onApply(); };

  const apply = () => {
    const out: string[] = [];
    const nn = (inp: HTMLInputElement) => { const v = readInt(inp); return v === null ? null : Math.max(0, v); };
    const s = nn(fSold); if (s !== null) me.soldiers = s;
    const m = nn(fMoney); if (m !== null) me.money = m;
    const gr = nn(fGrain); if (gr !== null) me.grain = gr;
    const p = nn(fPeas); if (p !== null) me.peasants = p;
    const sc = nn(fSci); if (sc !== null && sc !== me.scientists) setScientists(me, sc);
    fLevels.forEach((inp, i) => {
      const target = readInt(inp);
      const sci = me.sciences[i];
      if (target === null || target === sci.level) return;
      if (target < sci.level) { out.push(t('dbg.noLower', { name: sciName(i), lvl: sci.level })); return; }
      const steps = Math.min(target - sci.level, 200);
      for (let k = 0; k < steps; k++) discover(sci, st.sciCostStep);
    });
    for (const f of fGens) {
      const v = (inp: HTMLInputElement, lo: number, hi: number, cur: number) => { const x = readInt(inp); return x === null ? cur : clampInt(x, lo, hi); };
      f.g.skill = v(f.skill, 0, 100000, f.g.skill);
      f.g.speed = v(f.speed, 1, 255, f.g.speed);
      f.g.morale = v(f.morale, 0, 100, f.g.morale);
      f.g.wit = v(f.wit, 2, 5, f.g.wit);
      f.g.age = v(f.age, 15, 120, f.g.age);
    }
    out.unshift(t('dbg.done'));
    notes = out;
    done();
  };

  const btns = el('div', 'row');
  const button = (label: string, fn: () => void) => {
    const b = el('button', '', label);
    b.type = 'button';
    b.addEventListener('click', fn);
    btns.appendChild(b);
  };
  button(t('dbg.apply'), apply);
  button(t('dbg.addSold'), () => { me.soldiers += 1000; notes = [t('dbg.addedSold')]; done(); });
  button(t('dbg.addMoney'), () => { me.money += 1_000_000; notes = [t('dbg.addedMoney')]; done(); });
  button(t('dbg.sciPlus'), () => {
    for (const sci of me.sciences) for (let k = 0; k < 5; k++) discover(sci, st.sciCostStep);
    notes = [t('dbg.sciPlusDone')];
    done();
  });
  body.appendChild(btns);
  return root;
}
