/** Repeatable 32-bit pseudo-random number generator (mulberry32) with plain-data state. */
export interface RandomGenerator {
  readonly state: number;
  /** Returns a number in [0, 1). */
  next(): number;
}

export function createRandom(seed: number): RandomGenerator {
  let state = seed >>> 0;
  return {
    get state() {
      return state;
    },
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
    },
  };
}
