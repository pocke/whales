import { describe, expect, it } from 'vitest';
import { createSplashShares, followDetail, stepSplashShares } from './splashShare';
import type { Splash } from './waterFx';

const splash = (over: Partial<Splash> = {}): Splash => ({ kind: 'enter', x: 0, y: 0, z: 0, yaw: 0, size: 14, strength: 0.8, start: 0, seed: 1, span: 0, dx: 0, dz: 0, headFirst: true, stop: 100, ...over });
const eye = { x: 0, y: 4, z: 30 };
/** time まで、1/60 秒ずつ進める */
function run(state: ReturnType<typeof createSplashShares>, splashes: Splash[], from: number, to: number) {
  let shares = stepSplashShares(state, splashes, from, eye);
  for (let t = from + 1 / 60; t <= to + 1e-9; t += 1 / 60) shares = stepSplashShares(state, splashes, t, eye);
  return shares;
}
const of = (shares: ReturnType<typeof stepSplashShares>, s: Splash) => shares.find((entry) => entry.splash === s) ?? { billow: 0, body: 0 };

describe('stepSplashShares', () => {
  it('keeps a near big splash whole when small splashes happen far away', () => {
    const near = splash();
    const state = createSplashShares();
    run(state, [near], 0, 1);
    const far = Array.from({ length: 6 }, (_, i) => splash({ x: 800 + i * 40, strength: 0.1, start: 1 }));
    const shares = run(state, [near, ...far], 1, 2);
    expect(of(shares, near)).toMatchObject({ billow: 1, body: 1 });
  });

  it('draws all billows for two splashes, a quarter for two more and nothing for the rest', () => {
    const splashes = Array.from({ length: 6 }, (_, i) => splash({ z: -i * 30 }));
    const shares = stepSplashShares(createSplashShares(), splashes, 0.1, eye);
    expect(splashes.map((s) => of(shares, s).billow)).toEqual([1, 1, 0.25, 0.25, 0, 0]);
    expect(splashes.map((s) => of(shares, s).body)).toEqual([1, 1, 1, 1, 0, 0]);
  });

  it('thins a splash over half a second when nearer ones take its place', () => {
    const old = splash({ z: -200 });
    const state = createSplashShares();
    run(state, [old], 0, 1);
    const nearer = [0, 1].map((i) => splash({ x: i * 5, start: 1 }));
    expect(of(run(state, [old, ...nearer], 1, 1 + 1 / 60), old).billow).toBeGreaterThan(0.9);
    expect(of(run(state, [old, ...nearer], 1.02, 1.25), old).billow).toBeLessThan(0.7);
    expect(of(run(state, [old, ...nearer], 1.27, 1.6), old).billow).toBe(0.25);
  });

  it('forgets the share of a slot which is used for another splash', () => {
    const slot = splash({ z: -900 });
    const others = [0, 1, 2, 3].map((i) => splash({ x: i * 5 }));
    const state = createSplashShares();
    stepSplashShares(state, [slot, ...others], 0.1, eye);
    Object.assign(slot, { z: 0, start: 0.2 });
    expect(of(stepSplashShares(state, [slot, ...others], 0.2, eye), slot).body).toBe(1);
  });

  it('holds the shares while the clock is stopped', () => {
    const old = splash({ z: -200 });
    const state = createSplashShares();
    run(state, [old], 0, 1);
    const all = [old, ...[0, 1].map((i) => splash({ x: i * 5, start: 1 }))];
    expect(of(stepSplashShares(state, all, 1, eye), old).billow).toBe(1);
  });

  it('leaves out drips and free slots', () => {
    expect(stepSplashShares(createSplashShares(), [splash({ kind: 'drip' }), splash({ start: -1 })], 1, eye)).toEqual([]);
  });
});

describe('followDetail', () => {
  it('takes the wanted detail at once the first time, and only little by little afterwards', () => {
    expect(followDetail(null, 0.4, 0)).toBe(0.4);
    expect(followDetail(1, 0.4, 0.1)).toBeCloseTo(0.8);
    expect(followDetail(0.8, 0.4, 10)).toBe(0.4);
  });

  it('stays between the least detail and the whole', () => {
    expect(followDetail(null, 0, 0)).toBe(0.2);
    expect(followDetail(null, 3, 0)).toBe(1);
  });
});
