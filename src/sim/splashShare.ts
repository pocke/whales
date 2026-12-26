import { SPLASH_LIFE, type Splash } from './waterFx';

/** 画面で目立つ順にこの件数までは塊を全部描く */
const FULL = 2;
/** 膜と滴まで描く件数 */
const DRAWN = 4;
/** DRAWN 件のうち FULL より後ろの塊の割合 */
const REDUCED = 0.25;
/** 割合が 0 と 1 の間を移るのにかける秒数 */
const SECONDS = 0.5;

/** billow は塊の割合、body は膜と滴の濃さ */
export interface SplashShare {
  splash: Splash;
  billow: number;
  body: number;
}

/** 割合が 1 変わるのにかける秒数あたりの、time 秒の歩み */
export const shareStep = (seconds: number) => Math.max(seconds, 0) / SECONDS;

export const createSplashShares = () => ({ time: 0, slots: new WeakMap<Splash, { start: number; billow: number; body: number }>() });

/** 画面に占める大きさの目安。消えかけは小さく数える */
function prominence(s: Splash, age: number, eye: { x: number; y: number; z: number }) {
  const distance = Math.hypot(s.x - eye.x, eye.y, s.z - eye.z);
  return ((s.size * (0.2 + 0.75 * s.strength)) / Math.max(distance, s.size)) * (1 - 0.7 * Math.min(age / SPLASH_LIFE, 1));
}

/** from を to へ step だけ近づける */
export const approach = (from: number, to: number, step: number) => (to > from ? Math.min(to, from + step) : Math.max(to, from - step));

/** 着水と飛び出しをどれだけ描くか。time と eye はしぶきと同じ時計と座標 */
export function stepSplashShares(
  state: ReturnType<typeof createSplashShares>,
  splashes: readonly Splash[],
  time: number,
  eye: { x: number; y: number; z: number },
): SplashShare[] {
  const step = shareStep(time - state.time);
  state.time = time;
  const ranked = splashes
    .filter((s) => s.start >= 0 && s.kind !== 'drip')
    .map((splash) => ({ splash, weight: prominence(splash, time - splash.start, eye) }))
    .sort((a, b) => b.weight - a.weight);
  const shares: SplashShare[] = [];
  ranked.forEach(({ splash }, rank) => {
    const billow = rank < FULL ? 1 : rank < DRAWN ? REDUCED : 0;
    const body = rank < DRAWN ? 1 : 0;
    let slot = state.slots.get(splash);
    if (!slot || slot.start !== splash.start) state.slots.set(splash, (slot = { start: splash.start, billow, body }));
    slot.billow = approach(slot.billow, billow, step);
    slot.body = approach(slot.body, body, step);
    if (slot.billow > 0 || slot.body > 0) shares.push({ splash, billow: slot.billow, body: slot.body });
  });
  return shares;
}
