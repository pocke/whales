import { describe, expect, it } from 'vitest';
import { farthestFirst, PUFF, PUFF_AIR, PUFF_COLLAR, PUFF_MIST, PUFF_STRIDE, PUFF_WATER, splashShape, writeCollarPuffs, writeSplashPuffs } from './spray';
import type { Crossing, Splash } from './waterFx';
import { WIND } from './waveSpectrum';

const splash = (over: Partial<Splash> = {}): Splash => ({
  kind: 'enter', x: 100, y: 0, z: 50, yaw: 0, size: 14, strength: 0.8, start: 0, seed: 3, span: 0, dx: 0, dz: 0, headFirst: true, stop: 100, ...over,
});

function puffs(s: Splash, age: number) {
  const out = new Float32Array(1000 * PUFF_STRIDE);
  const count = writeSplashPuffs(out, 0, s, age);
  return Array.from({ length: count }, (_, i) => {
    const p = out.subarray(i * PUFF_STRIDE, (i + 1) * PUFF_STRIDE);
    return { x: p[PUFF.x], y: p[PUFF.y], z: p[PUFF.z], radius: p[PUFF.radius], alpha: p[PUFF.alpha], kind: p[PUFF.kind], vx: p[PUFF.vx], vy: p[PUFF.vy], vz: p[PUFF.vz] };
  });
}
const above = (s: Splash, age: number) => puffs(s, age).filter((p) => p.kind !== PUFF_WATER);
const top = (s: Splash, age: number) => Math.max(0, ...above(s, age).filter((p) => p.alpha > 0.05).map((p) => p.y));
const spread = (s: Splash, age: number) => Math.max(...above(s, age).map((p) => Math.hypot(p.x - s.x, p.z - s.z)));

describe('splashShape', () => {
  it('throws water higher for a longer body and for a faster one', () => {
    expect(splashShape(splash({ size: 26 })).height).toBeGreaterThan(splashShape(splash({ size: 4.6 })).height * 3);
    expect(splashShape(splash({ strength: 1 })).height).toBeGreaterThan(splashShape(splash({ strength: 0.2 })).height * 2);
  });

  it('throws a whale of 14 m going in at speed higher than half of its length', () => {
    expect(splashShape(splash()).height).toBeGreaterThan(7);
  });
});

describe('writeSplashPuffs', () => {
  it('raises a wall first and the middle column later', () => {
    const s = splash();
    const { height, rise } = splashShape(s);
    const early = top(s, rise * 0.4);
    expect(early).toBeGreaterThan(height * 0.2);
    expect(top(s, rise * 1.5)).toBeGreaterThan(early * 1.3);
    expect(top(s, rise * 1.5)).toBeLessThan(height * 1.7);
  });

  it('spreads out sideways as time passes', () => {
    expect(spread(splash(), 1.5)).toBeGreaterThan(spread(splash(), 0.2) * 1.5);
  });

  it('keeps thin mist for a few seconds after the water fell', () => {
    const late = above(splash(), 4.5).filter((p) => p.alpha > 0.01);
    expect(late.length).toBeGreaterThan(0);
    expect(Math.max(...late.map((p) => p.alpha))).toBeLessThan(0.35);
  });

  it('tears the mist apart along the wind and thins it, instead of leaving one patch where it was', () => {
    const s = splash();
    const mist = (age: number) => puffs(s, age).filter((p) => p.kind === PUFF_MIST);
    const length = Math.hypot(WIND.x, WIND.z);
    const deviation = (age: number) => {
      const along = mist(age).map((p) => (p.x * WIND.x + p.z * WIND.z) / length);
      const mean = along.reduce((sum, a) => sum + a, 0) / along.length;
      return Math.sqrt(along.reduce((sum, a) => sum + (a - mean) ** 2, 0) / along.length);
    };
    const alpha = (age: number) => mist(age).reduce((sum, p) => sum + p.alpha, 0);
    expect(deviation(4.5)).toBeGreaterThan(deviation(2) * 1.6);
    expect(alpha(4.5)).toBeLessThan(alpha(2.5) * 0.3);
  });

  it('blows the mist the way the wind on the sea blows', () => {
    const centre = (age: number) => {
      const mist = puffs(splash(), age).filter((p) => p.kind === PUFF_MIST);
      return { x: mist.reduce((sum, p) => sum + p.x, 0) / mist.length, z: mist.reduce((sum, p) => sum + p.z, 0) / mist.length };
    };
    const [from, to] = [centre(2), centre(4.5)];
    const off = Math.atan2(to.z - from.z, to.x - from.x) - Math.atan2(WIND.z, WIND.x);
    expect(Math.abs(off)).toBeLessThan(0.17);
  });

  it('leaves a cloud of bubbles under the water', () => {
    expect(puffs(splash(), 0.8).some((p) => p.kind === PUFF_WATER && p.y < -1)).toBe(true);
  });

  it('keeps every bubble wholly below the surface, however long it has risen', () => {
    for (const age of [0.3, 1, 2, 3, 4, 5]) {
      for (const p of puffs(splash(), age).filter((p) => p.kind === PUFF_WATER)) expect(p.y).toBeLessThanOrEqual(-0.6 * p.radius + 1e-4);
    }
  });

  it('thins out billow by billow as its share goes down, without moving the rest', () => {
    const shared = (share: number) => {
      const out = new Float32Array(2000 * PUFF_STRIDE);
      const count = writeSplashPuffs(out, 0, splash(), 0.8, share);
      let alpha = 0;
      for (let i = 0; i < count; i++) alpha += out[i * PUFF_STRIDE + PUFF.alpha]!;
      return { count, alpha };
    };
    const whole = shared(1);
    expect(shared(0.25).count).toBeLessThan(whole.count * 0.4);
    expect(shared(0).count).toBe(0);
    for (let share = 0; share < 1; share += 0.02) expect(shared(share + 0.02).alpha - shared(share).alpha).toBeLessThan(whole.alpha * 0.08);
    expect(puffs(splash(), 0.8).length).toBe(whole.count);
  });

  it('sends a narrow column well above the wall', () => {
    const s = splash();
    const { height, radius, rise } = splashShape(s);
    const high = [1, 1.2, 1.4, 1.6].flatMap((k) => puffs(s, rise * k)).filter((p) => p.kind === PUFF_AIR && p.y > height * 1.15);
    expect(high.length).toBeGreaterThan(3);
    for (const p of high) expect(Math.hypot(p.x - s.x, p.z - s.z)).toBeLessThan(radius * 0.35);
  });

  it('spreads the falling middle column apart instead of leaving a thin stick', () => {
    const s = splash();
    const { height, radius, rise } = splashShape(s);
    const middle = (age: number) =>
      puffs(s, age).filter((p) => p.kind === PUFF_AIR && p.y > height * 0.15 && Math.hypot(p.x - s.x, p.z - s.z) < radius * 0.35).reduce((sum, p) => sum + p.alpha, 0);
    expect(middle(rise * 2)).toBeLessThan(middle(rise * 1.2) * 0.12);
  });

  it('keeps the falling middle column joined to the sea, without leaving only its top in the air', () => {
    const s = splash();
    const { height, radius, rise } = splashShape(s);
    for (const age of [rise * 2, rise * 2.2]) {
      const heights = puffs(s, age).filter((p) => p.kind === PUFF_AIR && p.alpha > 0.1 && Math.hypot(p.x - s.x, p.z - s.z) < radius * 0.8).map((p) => p.y);
      const sorted = [0, ...heights].sort((a, b) => a - b);
      expect(Math.max(...sorted.slice(1).map((y, i) => y - sorted[i]!))).toBeLessThan(height * 0.25);
    }
  });

  it('draws out every falling billow of an entry along the way it moves, sideways as well as down', () => {
    const s = splash();
    const falling = puffs(s, splashShape(s).rise * 2).filter((p) => p.kind === PUFF_AIR && p.vy < 0);
    expect(falling.length).toBeGreaterThan(20);
    expect(falling.filter((p) => p.vx === 0 && p.vz === 0)).toEqual([]);
  });

  it('thins the foam around a body billow by billow', () => {
    const crossing: Crossing = { id: 1, x: 0, z: 0, yaw: 0, long: 4, wide: 1.4, churn: 1, opacity: 1, lift: 0 };
    const alphaAt = (share: number) => {
      const out = new Float32Array(200 * PUFF_STRIDE);
      const count = writeCollarPuffs(out, 0, crossing, 3, share);
      let alpha = 0;
      for (let i = 0; i < count; i++) {
        alpha += out[i * PUFF_STRIDE + PUFF.alpha]!;
        expect(out[i * PUFF_STRIDE + PUFF.kind]).toBe(PUFF_COLLAR);
      }
      return alpha;
    };
    const whole = alphaAt(1);
    expect(alphaAt(0.4)).toBeLessThan(whole * 0.6);
    for (let share = 0.2; share < 1; share += 0.02) expect(alphaAt(share + 0.02) - alphaAt(share)).toBeLessThan(whole * 0.08);
  });

  it('does not make billows from drips', () => {
    expect(puffs(splash({ kind: 'drip' }), 0.5)).toEqual([]);
  });

  it('never goes past the end of the buffer', () => {
    const out = new Float32Array(10 * PUFF_STRIDE);
    expect(writeSplashPuffs(out, 0, splash(), 1)).toBe(10);
  });
});

describe('writeCollarPuffs', () => {
  const crossing: Crossing = { id: 1, x: 0, z: 0, yaw: 0, long: 4, wide: 1.4, churn: 0.8, opacity: 1, lift: 0 };
  it('puts foaming water around the body where it cuts the surface', () => {
    const out = new Float32Array(200 * PUFF_STRIDE);
    const count = writeCollarPuffs(out, 0, crossing, 2, 1);
    expect(count).toBeGreaterThan(10);
    for (let i = 0; i < count; i++) {
      expect(Math.abs(out[i * PUFF_STRIDE + PUFF.x])).toBeLessThan(10);
      expect(out[i * PUFF_STRIDE + PUFF.y]).toBeLessThan(3);
    }
  });
});

describe('the puffs in a reused buffer', () => {
  it('does not keep the velocity of a splash in the foam around a body', () => {
    const out = new Float32Array(200 * PUFF_STRIDE).fill(9);
    const crossing: Crossing = { id: 1, x: 0, z: 0, yaw: 0, long: 4, wide: 1.4, churn: 0.8, opacity: 1, lift: 0 };
    const count = writeCollarPuffs(out, 0, crossing, 2, 1);
    for (let i = 0; i < count; i++) {
      const o = i * PUFF_STRIDE;
      expect([out[o + PUFF.vx], out[o + PUFF.vy], out[o + PUFF.vz]]).toEqual([0, 0, 0]);
    }
  });
});

describe('farthestFirst', () => {
  it('orders puffs from the far side of the eye', () => {
    const out = new Float32Array(3 * PUFF_STRIDE);
    [5, 30, 12].forEach((x, i) => (out[i * PUFF_STRIDE + PUFF.x] = x));
    const order = farthestFirst(out, 3, { x: 0, y: 0, z: 0 });
    expect(Array.from(order)).toEqual([1, 2, 0]);
  });
});

describe('the water of a body passing through the surface', () => {
  /** 通り道は x 方向に 12 m、1 秒 */
  const long = (over: Partial<Splash> = {}) => splash({ span: 1, dx: -12, ...over });
  const seen = (s: Splash, age: number) => above(s, age).filter((p) => p.alpha > 0.05);
  const xs = (s: Splash, age: number) => seen(s, age).map((p) => p.x);

  for (const kind of ['exit', 'enter'] as const) {
    it(`starts where the body first cuts the surface and follows it to the other end (${kind})`, () => {
      // 先に通る端は x = 106、後の端は x = 94
      expect(Math.min(...xs(long({ kind }), 0.12))).toBeGreaterThan(100);
      expect(Math.min(...xs(long({ kind }), 0.95))).toBeLessThan(98);
    });
  }

  it('keeps throwing water up while the body is going through', () => {
    const fresh = (age: number) => seen(long({ kind: 'exit' }), age).filter((p) => p.y < 2).length;
    expect(fresh(0.9)).toBeGreaterThan(20);
  });

  it('gives a last flick where the tail comes out', () => {
    const near = (age: number) => seen(long({ kind: 'exit' }), age).filter((p) => p.x < 96 && p.y > 1).length;
    expect(near(1.35)).toBeGreaterThan(near(0.9) + 5);
  });

  it('lets the water thrown up on the way out fall instead of hanging in the same shape', () => {
    const aloft = (age: number) => puffs(long({ kind: 'exit' }), age).filter((p) => p.kind === PUFF_AIR && p.alpha > 0.2 && p.y > 1.5).length;
    expect(aloft(2.4)).toBeLessThan(aloft(1.2) * 0.15);
  });

  it('brings the water thrown up on the way out down as fast as it rose', () => {
    const high = (age: number) => puffs(long({ kind: 'exit' }), age).filter((p) => p.kind === PUFF_AIR && p.y > 1.5).length;
    expect(high(2.2)).toBeLessThan(high(1.2) * 0.3);
  });

  it('raises the middle column only after the body has sunk', () => {
    const column = (age: number) => {
      const s = long({ dx: 0 });
      return puffs(s, age).filter((p) => p.kind === PUFF_AIR && p.y > splashShape(s).height * 0.8).length;
    };
    expect(column(1)).toBe(0);
    expect(column(1 + splashShape(long()).rise * 1.4)).toBeGreaterThan(5);
  });

  it('throws nothing which would be born after the body turned back', () => {
    const late = (s: Splash) => seen(s, 1.8).filter((p) => p.x < 97).length;
    for (const kind of ['exit', 'enter'] as const) {
      expect(late(long({ kind, stop: 0.3 }))).toBe(0);
      expect(late(long({ kind }))).toBeGreaterThan(0);
    }
  });

  it('bursts bubbles round the head, which the camera under the water sees', () => {
    const bubbles = puffs(long({ kind: 'exit' }), 0.2).filter((p) => p.kind === PUFF_WATER && p.alpha > 0.3 && p.x > 102);
    expect(bubbles.length).toBeGreaterThan(20);
  });

  it('does not make many more billows than a splash at one spot did', () => {
    for (const kind of ['exit', 'enter'] as const) {
      const out = new Float32Array(2000 * PUFF_STRIDE);
      let most = 0;
      for (let age = 0; age < 6; age += 0.1) most = Math.max(most, writeSplashPuffs(out, 0, long({ kind }), age));
      expect(most).toBeLessThanOrEqual(380);
    }
  });
});

describe('the column of water lifted by a body coming out', () => {
  const exit = (size: number, strength: number, span: number) => splash({ kind: 'exit', size, strength, span, dx: -size / 2 });
  /** 濃い塊のうち、上から 10 番目の高さ */
  const column = (s: Splash, age: number) =>
    puffs(s, age).filter((p) => p.kind === PUFF_AIR && p.alpha > 0.3).map((p) => p.y).sort((a, b) => b - a)[9] ?? 0;
  const ages = Array.from({ length: 360 }, (_, i) => i / 60);
  const peak = (s: Splash) => Math.max(...ages.map((age) => column(s, age)));

  for (const size of [14, 25]) {
    it(`stands higher after a dash than after an ordinary leap (${size} m)`, () => {
      expect(peak(exit(size, 1, 0.25))).toBeGreaterThan(peak(exit(size, 0.56, 1.2)) * 1.2);
    });
  }

  for (const [size, strength, span] of [[14, 0.56, 1.2], [14, 1, 0.25], [25, 0.56, 2]] as const) {
    it(`comes down through the heights between and is gone, without standing still (${size} m, span ${span})`, () => {
      const s = exit(size, strength, span);
      const top = peak(s);
      const high = ages.filter((age) => column(s, age) > top * 0.8);
      expect(high.at(-1)! - high[0]!).toBeLessThan(0.4 * Math.sqrt(size));
      const falling = ages.filter((age) => age > high.at(-1)! && column(s, age) < top * 0.6 && column(s, age) > top * 0.25);
      expect(falling.length).toBeGreaterThan(8);
      expect(column(s, high.at(-1)! + 0.4 * Math.sqrt(size))).toBeLessThan(top * 0.1);
    });
  }

  it('is seen coming down, rather than fading away at the top', () => {
    const s = exit(14, 0.56, 1.2);
    const out = new Float32Array(1000 * PUFF_STRIDE);
    const seen = new Map<number, { highest: number; last: number }>();
    for (const age of ages) {
      const count = writeSplashPuffs(out, 0, s, age);
      for (let i = 0; i < count; i++) {
        const o = i * PUFF_STRIDE;
        if (out[o + PUFF.kind] !== PUFF_AIR || out[o + PUFF.alpha]! < 0.1) continue;
        const y = out[o + PUFF.y]!;
        const puff = seen.get(out[o + PUFF.seed]!) ?? { highest: 0, last: 0 };
        seen.set(out[o + PUFF.seed]!, { highest: Math.max(puff.highest, y), last: y });
      }
    }
    const top = peak(s);
    const high = [...seen.values()].filter((p) => p.highest > top * 0.6);
    expect(high.length).toBeGreaterThan(20);
    expect(high.filter((p) => p.last < p.highest * 0.6).length).toBeGreaterThan(high.length * 0.9);
  });

  it('does not fall much faster than a free fall', () => {
    for (const size of [8, 25]) {
      const s = exit(size, 1, 0.3);
      const out = new Float32Array(1000 * PUFF_STRIDE);
      const free = Math.sqrt(2 * 9.8 * splashShape(s).height);
      let fastest = 0;
      for (const age of ages) {
        const count = writeSplashPuffs(out, 0, s, age);
        for (let i = 0; i < count; i++) fastest = Math.min(fastest, out[i * PUFF_STRIDE + PUFF.vy]!);
      }
      expect(fastest).toBeGreaterThan(-1.35 * free);
    }
  });
});
