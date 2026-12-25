/** 同じ引数の組からは同じ並びになる乱数 (mulberry32)。値は 0 以上 1 未満 */
export function seeded(...seeds: number[]) {
  let state = seeds.reduce((hash, seed) => Math.imul(hash ^ (seed | 0), 0x9e3779b1) ^ (hash >>> 15), 0x2545f491) | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Random = () => number;

export const between = (next: Random, min: number, max: number) => min + (max - min) * next();
export const pick = <T>(next: Random, items: readonly T[]) => items[Math.floor(next() * items.length)];
