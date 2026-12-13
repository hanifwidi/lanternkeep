// rng.js — the Park–Miller combat stream, the ONLY source of
// chance in LANTERNKEEP. state = (state * 16807) mod 2147483647;
// roll = floor(state * 100 / 2147483647) + 1, an integer 1..100.
// A roll equal to the displayed hit chance hits. Every confirmed
// unit-vs-unit basic or Volley shot draws exactly once (even at
// 100%); nothing else ever draws — no hover, cancel, AI planning,
// animation, light strike, Shove, Nova, Bulwark or Mend.

export const SEED_MIN = 1;
export const SEED_MAX = 2147483646;
const MOD = 2147483647;

export function validSeed(seed) {
  return Number.isInteger(seed) && seed >= SEED_MIN && seed <= SEED_MAX;
}

export class Rng {
  constructor(seed) {
    if (!validSeed(seed)) throw new RangeError('Seed must be an integer from 1 to 2147483646.');
    this.state = seed;
    this.draws = 0;
  }
  // Advance the stream once and return the 1..100 roll.
  roll() {
    // state * 16807 < 2^53, so the product is exact in a double.
    this.state = (this.state * 16807) % MOD;
    this.draws++;
    return Math.floor((this.state * 100) / MOD) + 1;
  }
}

export function seedFromQuery(search) {
  const m = /[?&]seed=(-?\d+)/.exec(search || '');
  if (!m) return 20261213;
  const v = parseInt(m[1], 10);
  return validSeed(v) ? v : 20261213;
}
