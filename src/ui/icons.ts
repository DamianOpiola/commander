// Linear "staff / stencil" icon set (UI_PLAN.md A.5).
// Every icon is pure data (tag + attributes) – no innerHTML, so there is no XSS surface.
// Style: viewBox 0 0 24 24, stroke currentColor 1.75, square caps, miter joins.

export type IconName = 'home' | 'eco' | 'sci' | 'army' | 'world' | 'go' | 'money' | 'grain' | 'pop' | 'land' | 'sow' | 'sell'
  | 'hire-sci' | 'hire-mil' | 'density' | 'growth' | 'agri' | 'finance' | 'military' | 'research' | 'study' | 'train'
  | 'rest' | 'defence' | 'attack' | 'general' | 'skull' | 'flag' | 'alert' | 'check' | 'clock' | 'save' | 'book'
  | 'install' | 'dice' | 'close' | 'chevron' | 'menu' | 'star' | 'eye' | 'eye-off' | 'trophy' | 'stamp' | 'radio';

type Tag = 'path' | 'circle' | 'ellipse' | 'rect' | 'line';
interface Shape { tag: Tag; attrs: Record<string, string | number> }

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Stroked outline path. */
const P = (d: string): Shape => ({ tag: 'path', attrs: { d } });
/** Solid accent (fill="currentColor"); thin round-joined stroke so small shapes keep their size. */
const F = (d: string): Shape => ({ tag: 'path', attrs: { d, fill: 'currentColor', 'stroke-width': 0.75, 'stroke-linejoin': 'round' } });
/** Stroked circle. */
const C = (cx: number, cy: number, r: number): Shape => ({ tag: 'circle', attrs: { cx, cy, r } });
/** Solid dot. */
const D = (cx: number, cy: number, r: number): Shape => ({ tag: 'circle', attrs: { cx, cy, r, fill: 'currentColor', stroke: 'none' } });

const SHIELD = 'M12 2.5 L19.5 5.2 V11 C19.5 15.6 16.6 18.9 12 21.5 C7.4 18.9 4.5 15.6 4.5 11 V5.2 Z';
const BOOK = 'M3 5 H9.5 C10.9 5 12 6.1 12 7.5 V20 C12 19 11.2 18 10 18 H3 Z M21 5 H14.5 C13.1 5 12 6.1 12 7.5 V20 C12 19 12.8 18 14 18 H21 Z';
const EYE = 'M2 12 C4.8 7.4 8.2 5.5 12 5.5 S19.2 7.4 22 12 C19.2 16.6 15.8 18.5 12 18.5 S4.8 16.6 2 12 Z';

const SHAPES: Record<IconName, Shape[]> = {
  // staff tent
  home: [P('M2.5 20 L12 4.5 L21.5 20 Z M9 20 L12 14 L15 20')],
  // supply crate with lid
  eco: [P('M4 9 H20 V20 H4 Z M4 9 L6 5 H18 L20 9 M12 5 V20 M9 13 H15')],
  // laboratory flask
  sci: [P('M9 3 H15 M10 3 V9 L4.5 20 H19.5 L14 9 V3 M7 15 H17')],
  // two crossed sabres, hilts down
  army: [P('M3.5 3.5 C8 6 13 11 17.5 17.5 M14.5 20 L20 14.5 M17.5 17.5 L21 21'
    + ' M20.5 3.5 C16 6 11 11 6.5 17.5 M4 14.5 L9.5 20 M6.5 17.5 L3 21')],
  // folded field map
  world: [P('M3 6 L9 4 L15 6 L21 4 V18 L15 20 L9 18 L3 20 Z M9 4 V18 M15 6 V20')],
  // forward march arrow in a frame
  go: [P('M3 4 H21 V20 H3 Z M7 12 H16 M12.5 8 L16.5 12 L12.5 16')],
  // coin with "Z" mark (złoty)
  money: [C(12, 12, 9), P('M9 8.5 H15 L9 15.5 H15 M8.5 12 H15.5')],
  // ear of grain
  grain: [P('M12 22 V7 M12 3 V5'
    + ' M12 10 C9.2 10 8 8.6 8 6.5 C10.8 6.5 12 7.9 12 10'
    + ' M12 10 C14.8 10 16 8.6 16 6.5 C13.2 6.5 12 7.9 12 10'
    + ' M12 15 C9.2 15 8 13.6 8 11.5 C10.8 11.5 12 12.9 12 15'
    + ' M12 15 C14.8 15 16 13.6 16 11.5 C13.2 11.5 12 12.9 12 15'
    + ' M12 20 C9.2 20 8 18.6 8 16.5 C10.8 16.5 12 17.9 12 20'
    + ' M12 20 C14.8 20 16 18.6 16 16.5 C13.2 16.5 12 17.9 12 20')],
  // three people
  pop: [C(12, 7, 3), P('M6.5 20 V18 A5.5 5.5 0 0 1 17.5 18 V20'), C(5, 9, 2), C(19, 9, 2),
    P('M1.5 18 V16.5 A3.5 3.5 0 0 1 5 13 M22.5 18 V16.5 A3.5 3.5 0 0 0 19 13')],
  // terrain: hills between two border lines
  land: [P('M3 20 H21 M3 16 L8 9 L12 13 L15 10 L21 16 M3 16 H21')],
  // seeds falling on furrows
  sow: [P('M3 20 H21 M3 16.5 H21'), D(7, 6, 1.2), D(12, 4, 1.2), D(17, 6, 1.2), D(9.5, 10.5, 1.2), D(14.5, 10.5, 1.2)],
  // exchange arrows
  sell: [P('M4 8 H19 M15 4 L19 8 L15 12 M20 16 H5 M9 12 L5 16 L9 20')],
  // person + small flask
  'hire-sci': [C(8, 7, 3), P('M2 20 V18 A6 6 0 0 1 14 18 V20'), P('M17 9 H21 M18 9 V12.5 L15.5 20 H22.5 L20 12.5 V9')],
  // steel helmet, side profile (dome, flared neck guard, chin strap)
  'hire-mil': [P('M3 14.5 C3 8.5 7 5 12 5 C16.5 5 19.5 8 19.5 12 L22 16 H3 Z M3 14.5 H19.8 M7.5 16 L10 20 H14')],
  // houses
  density: [P('M2.5 21 H21.5 M4 21 V12 L8 9 L12 12 V21 M12 21 V14 L16 11 L20 14 V21 M7 15 H9 M15 17 H17')],
  // person with arrow up
  growth: [C(10, 7, 3), P('M4 20 V18 A6 6 0 0 1 16 18 V20 M19.5 3.5 V11 M16.5 6.5 L19.5 3.5 L22.5 6.5')],
  // furrows, crop, sun
  agri: [P('M3 20.5 H21 M3 17 H21'), C(18, 6.5, 2.5), P('M4 13 C5.5 10.5 7.5 10.5 9 13 C10.5 10.5 12.5 10.5 14 13')],
  // bar chart with rising trend
  finance: [P('M3 21 H21 M6 18 V14 M11 18 V11 M16 18 V8 M4 10 L9 6 L13 8.5 L20 3 M16.5 3 H20 V6.5')],
  // general's star in a shield
  military: [P(SHIELD), F('M12 7 L13.4 9.9 L16.6 10.2 L14.2 12.3 L14.9 15.5 L12 13.8 L9.1 15.5 L9.8 12.3 L7.4 10.2 L10.6 9.9 Z')],
  // atom
  research: [D(12, 12, 1.75),
    { tag: 'ellipse', attrs: { cx: 12, cy: 12, rx: 9.5, ry: 3.75 } },
    { tag: 'ellipse', attrs: { cx: 12, cy: 12, rx: 9.5, ry: 3.75, transform: 'rotate(60 12 12)' } },
    { tag: 'ellipse', attrs: { cx: 12, cy: 12, rx: 9.5, ry: 3.75, transform: 'rotate(120 12 12)' } }],
  // open book
  study: [P(BOOK)],
  // shooting target
  train: [C(12, 12, 8), C(12, 12, 3.5), D(12, 12, 1), P('M12 2 V6 M12 18 V22 M2 12 H6 M18 12 H22')],
  // tent + crescent moon
  rest: [P('M2 20.5 L9 9 L16 20.5 Z M9 20.5 V15'), P('M21.5 7.5 A4 4 0 1 1 16.5 2.5 A3.2 3.2 0 0 0 21.5 7.5 Z')],
  // shield with bar
  defence: [P(SHIELD), P('M12 7 V17')],
  // staff-map attack arrow, solid head
  attack: [P('M2.5 12 H13'), F('M12 5.5 L21.5 12 L12 18.5 Z')],
  // officer's peaked cap
  general: [P('M2.5 9 C2.5 6 7 4 12 4 S21.5 6 21.5 9 L18 12.5 H6 Z M6 12.5 V15.5 H18 V12.5 M6 15.5 C8 19.5 16 19.5 18 15.5'),
    F('M12 6.2 L12.8 7.8 L14.5 8 L13.2 9.1 L13.6 10.8 L12 9.9 L10.4 10.8 L10.8 9.1 L9.5 8 L11.2 7.8 Z')],
  // skull
  skull: [P('M12 3 A7.5 7.5 0 0 0 4.5 10.5 C4.5 13 5.8 14.5 7.5 15.5 V20 H16.5 V15.5 C18.2 14.5 19.5 13 19.5 10.5 A7.5 7.5 0 0 0 12 3 Z M10.5 20 V17.5 M13.5 20 V17.5'),
    D(9, 10.5, 1.8), D(15, 10.5, 1.8), F('M12 13 L13 15 H11 Z')],
  // pennant
  flag: [P('M5 21.5 V2.5 M5 4 H18 L15 8.5 L18 13 H5')],
  // warning triangle
  alert: [P('M12 3 L22 20.5 H2 Z M12 9 V14'), D(12, 17.2, 1.1)],
  check: [P('M4 12.5 L9.5 18 L20 6.5')],
  clock: [C(12, 12, 9), P('M12 7 V12 L15.5 14.5')],
  // floppy
  save: [P('M4 4 H17 L20 7 V20 H4 Z M8 4 V9 H15 V4 M7 20 V14 H17 V20')],
  book: [P(BOOK)],
  install: [P('M12 3 V15 M7 10 L12 15 L17 10 M4 20.5 H20')],
  dice: [P('M4 4 H20 V20 H4 Z'), D(8, 8, 1.4), D(16, 8, 1.4), D(12, 12, 1.4), D(8, 16, 1.4), D(16, 16, 1.4)],
  close: [P('M6 6 L18 18 M18 6 L6 18')],
  chevron: [P('M9 5.5 L15.5 12 L9 18.5')],
  menu: [P('M4 6.5 H20 M4 12 H20 M4 17.5 H20')],
  star: [P('M12 3 L14.7 8.6 L20.8 9.4 L16.4 13.6 L17.5 19.7 L12 16.8 L6.5 19.7 L7.6 13.6 L3.2 9.4 L9.3 8.6 Z')],
  eye: [P(EYE), C(12, 12, 3)],
  'eye-off': [P(EYE), C(12, 12, 3), P('M3.5 3.5 L20.5 20.5')],
  // cup
  trophy: [P('M7 3 H17 V8 A5 5 0 0 1 7 8 Z M7 5 H3.5 V6.5 A3.5 3.5 0 0 0 7 10 M17 5 H20.5 V6.5 A3.5 3.5 0 0 1 17 10 M12 13 V17 M8 21 H16 M9 17 H15 V21')],
  // rubber stamp: knob, neck, base, imprint
  stamp: [C(12, 5, 2.5), P('M10.5 7.5 V11 H13.5 V7.5 M4.5 11 H19.5 V16 H4.5 Z M6 16 V18 H18 V16 M4 21 H20')],
  // field radio: box, dial, grille, antenna with waves
  radio: [P('M3 10 H21 V21 H3 Z M6 14 H11 M6 17 H11 M17 10 L8 3'), C(16, 15.5, 2.25),
    P('M14 3.5 A3.5 3.5 0 0 1 15 7.5 M17 2 A6 6 0 0 1 18.5 8.5')],
};

export const ICON_NAMES: IconName[] = Object.keys(SHAPES) as IconName[];

export function icon(name: IconName, size = 18, cls = ''): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  const set = (el: Element, k: string, v: string | number) => el.setAttribute(k, String(v));
  set(svg, 'viewBox', '0 0 24 24');
  set(svg, 'width', size);
  set(svg, 'height', size);
  set(svg, 'fill', 'none');
  set(svg, 'stroke', 'currentColor');
  set(svg, 'stroke-width', '1.75');
  set(svg, 'stroke-linecap', 'square');
  set(svg, 'stroke-linejoin', 'miter');
  set(svg, 'aria-hidden', 'true');
  set(svg, 'focusable', 'false');
  set(svg, 'class', ('ico ' + cls).trim());
  for (const s of SHAPES[name] ?? []) {
    const el = document.createElementNS(SVG_NS, s.tag);
    for (const [k, v] of Object.entries(s.attrs)) set(el, k, v);
    svg.appendChild(el);
  }
  return svg;
}
