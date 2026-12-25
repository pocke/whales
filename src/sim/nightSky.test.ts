import { describe, expect, it } from 'vitest';
import {
  createNightSky,
  isMeteorShower,
  METEOR_LIFE,
  moonPhase,
  stepNightSky,
  summonAurora,
  summonShootingStar,
  touchSea,
  TRAIL_LIFE,
} from './nightSky';
import { DAY_SECONDS } from './time';

const night = { weatherSeconds: 0, darkness: 1, clearness: 1, touch: null };
/** 1 日目の夜に、ひとりでにはオーロラが出ない夜空 */
const quietSky = () => {
  for (let seed = 0; ; seed++) {
    const sky = createNightSky(seed);
    stepNightSky(sky, 0.1, night);
    if (sky.aurora === 0) return createNightSky(seed);
  }
};
type Step = Parameters<typeof stepNightSky>[2];
const run = (sky: ReturnType<typeof createNightSky>, seconds: number, state: Partial<Step> = {}) => {
  for (let i = 0; i < seconds * 10; i++) stepNightSky(sky, 0.1, { ...night, ...state });
};

describe('moonPhase', () => {
  it('moves a little every day and comes round', () => {
    const today = moonPhase(0);
    const tomorrow = moonPhase(DAY_SECONDS);
    expect(tomorrow - today).toBeCloseTo(1 / 8);
    expect(moonPhase(DAY_SECONDS * 8)).toBeCloseTo(today);
  });
});

describe('shooting stars', () => {
  const count = (weatherSeconds: number) => {
    const sky = createNightSky();
    const seen = new Set<object>();
    for (let i = 0; i < 1200; i++) {
      stepNightSky(sky, 0.1, { ...night, weatherSeconds });
      for (const meteor of sky.meteors) seen.add(meteor);
    }
    return seen.size;
  };

  it('falls now and then, and far more on a shower night', () => {
    const nights = Array.from({ length: 40 }, (_, i) => i * DAY_SECONDS);
    const shower = nights.find((seconds) => isMeteorShower(seconds, 0))!;
    const usual = nights.find((seconds) => !isMeteorShower(seconds, 0))!;
    expect(count(usual)).toBeGreaterThan(1);
    expect(count(usual)).toBeLessThan(12);
    expect(count(shower)).toBeGreaterThan(40);
  });

  it('falls in other places for another seed', () => {
    const first = (seed: number) => {
      const sky = createNightSky(seed);
      summonShootingStar(sky);
      return sky.meteors[0]!.from;
    };
    expect(first(1)).not.toEqual(first(2));
  });

  it('does not fall by day', () => {
    const sky = createNightSky();
    run(sky, 120, { darkness: 0 });
    expect(sky.meteors).toEqual([]);
  });

  it('can be called towards a direction and burns out', () => {
    const sky = createNightSky();
    summonShootingStar(sky, { x: 0, y: 0.6, z: -0.8 });
    expect(sky.meteors).toHaveLength(1);
    const { from, to } = sky.meteors[0]!;
    expect((from.z + to.z) / 2).toBeLessThan(-0.6);
    expect(Math.hypot(from.x, from.y, from.z)).toBeCloseTo(1);
    run(sky, METEOR_LIFE + 0.2, { darkness: 0 });
    expect(sky.meteors).toEqual([]);
  });
});

describe('aurora', () => {
  it('rises slowly where it is called and fades later', () => {
    const sky = quietSky();
    summonAurora(sky, { x: 3, z: 4 }, 1);
    stepNightSky(sky, 0.1, night);
    expect(sky.aurora).toBeLessThan(0.1);
    run(sky, 12);
    expect(sky.aurora).toBeCloseTo(1);
    expect(sky.auroraAim.x).toBeCloseTo(0.6);
    expect(sky.auroraAim.z).toBeCloseTo(0.8);
    run(sky, 90);
    expect(sky.aurora).toBe(0);
  });

  it('shows on some clear nights only', () => {
    const lit = Array.from({ length: 30 }, (_, i) => {
      const sky = createNightSky();
      run(sky, 30, { weatherSeconds: i * DAY_SECONDS });
      return sky.aurora > 0.3;
    });
    expect(lit.some(Boolean)).toBe(true);
    expect(lit.every(Boolean)).toBe(false);
  });

  it('can show on the very first night, depending on the seed', () => {
    const first = Array.from({ length: 30 }, (_, seed) => {
      const sky = createNightSky(seed + 1);
      run(sky, 30);
      return sky.aurora > 0.3;
    });
    expect(first.some(Boolean)).toBe(true);
    expect(first.every(Boolean)).toBe(false);
  });

  it('swings round to a new direction instead of jumping', () => {
    const sky = createNightSky();
    summonAurora(sky, { x: 0, z: -1 }, 1);
    run(sky, 12);
    summonAurora(sky, { x: 1, z: 0 }, 1);
    stepNightSky(sky, 0.1, night);
    expect(sky.auroraAim.x).toBeLessThan(0.1);
    run(sky, 10);
    expect(sky.auroraAim.x).toBeCloseTo(1);
  });

  it('hides behind an overcast sky', () => {
    const sky = createNightSky();
    summonAurora(sky, { x: 0, z: -1 }, 1);
    run(sky, 20, { clearness: 0 });
    expect(sky.aurora).toBe(0);
  });
});

describe('sea trail', () => {
  it('keeps glowing where a whale skimmed the sea, then goes out', () => {
    const sky = createNightSky();
    run(sky, 1, { touch: { x: 100, z: 0, strength: 1 } });
    expect(sky.trail).toHaveLength(1);
    for (let x = 100; x < 1000; x += 5) stepNightSky(sky, 0.1, { ...night, touch: { x, z: 0, strength: 1 } });
    expect(sky.trail.length).toBeGreaterThan(8);
    expect(sky.trail.length).toBeLessThanOrEqual(20);
    expect(sky.trail.at(-1)!.x).toBeGreaterThan(960);
    run(sky, TRAIL_LIFE + 1);
    expect(sky.trail).toEqual([]);
  });

  it('does not pile up points when two places are touched in turn', () => {
    const sky = createNightSky();
    for (let i = 0; i < 20; i++) {
      touchSea(sky, 0, 0, 1);
      touchSea(sky, 500, 0, 1);
    }
    expect(sky.trail).toHaveLength(2);
  });

  it('accepts a splash from outside', () => {
    const sky = createNightSky();
    touchSea(sky, 5, 6, 0.8);
    expect(sky.trail).toEqual([{ x: 5, z: 6, strength: 0.8, age: 0 }]);
  });
});
