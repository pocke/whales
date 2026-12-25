export const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

export const smoothstep = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

/** 時定数 tau で target へ指数的に近づける。dt を分割しても結果が同じになる */
export const approach = (current: number, target: number, dt: number, tau: number) =>
  target + (current - target) * Math.exp(-dt / tau);

export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
