// Plural helpers (separate module so dictionaries can import them without an import cycle).
/** Polish plural: 1 → one, 2–4 (not 12–14) → few, else many.  plPlural(5, 'osoba', 'osoby', 'osób') = 'osób' */
export function plPlural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(Math.trunc(n)), d = a % 10, h = a % 100;
  if (a === 1) return one;
  return d >= 2 && d <= 4 && !(h >= 12 && h <= 14) ? few : many;
}
/** English plural: 1 → one, else many. */
export function enPlural(n: number, one: string, many: string): string { return Math.abs(n) === 1 ? one : many; }
