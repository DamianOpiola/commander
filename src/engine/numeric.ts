// Numeric helpers with x87-style rounding semantics.
// Numeric conventions of the original game: banker's Round, Trunc, integer power, Random.

/** Round: x87 round-to-nearest-even ("banker's rounding"). */
export function dRound(x: number): number {
  if (!isFinite(x)) return 0;
  const f = Math.floor(x);
  const diff = x - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** Trunc: toward zero. */
export function trunc(x: number): number {
  if (!isFinite(x)) return 0;
  return Math.trunc(x);
}

/** Single precision store (record float fields are Single in the reference model). */
export const f32 = Math.fround;

/**
 * Game power function: x==0 ? 0 : Trunc(exp(ln(x)*p)).
 * The reference model evaluates in 80-bit x87; doubles give e.g. 3^3 = 26.999…, so a tiny epsilon is added
 * to keep exact integer powers exact.
 */
export function ipow(x: number, p: number): number {
  if (x <= 0) return 0;
  return trunc(Math.pow(x, p) * (1 + 1e-12));
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}
