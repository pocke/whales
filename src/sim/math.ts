export const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

export const smoothstep = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

/** 時定数 tau で target へ指数的に近づける。dt を分割しても結果が同じになる */
export const approach = (current: number, target: number, dt: number, tau: number) =>
  target + (current - target) * Math.exp(-dt / tau);

/** from を to へ、step を超えないように近づける */
export const stepToward = (from: number, to: number, step: number) => (to > from ? Math.min(to, from + step) : Math.max(to, from - step));

export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** 同じシードから 0 以上 1 未満の同じ列を返す (mulberry32) */
export function createRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
