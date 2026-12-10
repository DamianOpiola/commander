// Linear congruential generator: seed = seed*0x08088405 + 1 (mod 2^32).
// Random(n) = (seed*n) >> 32, Random() = seed / 2^32 (same generator as the original game).
// State is a plain number so it serialises with the game state.

export interface RngState { seed: number }

export function nextSeed(r: RngState): number {
  r.seed = (Math.imul(r.seed, 0x08088405) + 1) >>> 0;
  return r.seed;
}

/** Integer 0..n-1 (n>0); returns 0 for n<=0. */
export function randInt(r: RngState, n: number): number {
  const s = nextSeed(r);
  if (n <= 0) return 0;
  return Math.floor((s * n) / 4294967296);
}

/** Float in [0,1). */
export function randFloat(r: RngState): number {
  return nextSeed(r) / 4294967296;
}

export function makeRng(seed?: number): RngState {
  const s = seed ?? Math.floor(Math.random() * 4294967296);
  return { seed: s >>> 0 };
}
