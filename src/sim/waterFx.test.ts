import { visibility } from './seaReaction';
import { describe, expect, it } from 'vitest';
import { NO_CONTROLS } from './flight';
import { createGestures } from './gesture';
import { createHerd } from './herd';
import { createWaterFx, stepWaterFx, surfaceCrossing, type Body, type WaterFx } from './waterFx';
import { createWaterStage, stepWaterStage } from './waterStage';
import { createWorld } from './world';

const body = (y: number, vy = 0, length = 14): Body => ({ id: 0, x: 10, y, z: -5, vy, length, yaw: 0, pitch: 0, speed: 8 });

/** 高さの列を順に渡して、起きた出来事を集める */
function follow(fx: WaterFx, heights: number[], vy: number, dt = 1 / 60) {
  return heights.flatMap((y) => stepWaterFx(fx, [body(y, vy)], dt));
}

const kinds = (fx: WaterFx) => fx.splashes.filter((s) => s.start >= 0).map((s) => s.kind);

describe('stepWaterFx', () => {
  it('splashes once when a whale enters the water and once when it leaves', () => {
    const fx = createWaterFx();
    expect(follow(fx, [2, 1, -1, -2], -10).map((e) => e.kind)).toEqual(['enter']);
    for (let i = 0; i < 90; i++) stepWaterFx(fx, [body(-5)], 1 / 60);
    expect(follow(fx, [-1, 1, 2], 10).map((e) => e.kind)).toEqual(['exit']);
    expect(kinds(fx)).toContain('enter');
    expect(kinds(fx)).toContain('exit');
  });

  it('does not splash for a whale which appears under the water', () => {
    expect(follow(createWaterFx(), [-20, -20], 0)).toEqual([]);
  });

  it('does not repeat splashes while skimming the surface', () => {
    const fx = createWaterFx();
    expect(follow(fx, [0.1, -0.1, 0.1, -0.1, 0.1, -0.1], 0.5)).toHaveLength(1);
  });

  it('makes a stronger splash for a faster entry', () => {
    const strength = (vy: number) => follow(createWaterFx(), [1, -1], vy)[0].strength;
    expect(strength(-16)).toBeGreaterThan(strength(-3));
  });

  it('drips from the body for a while after jumping out', () => {
    const fx = createWaterFx();
    follow(fx, [-1, 1], 12);
    for (let i = 0; i < 120; i++) stepWaterFx(fx, [body(10)], 1 / 60);
    const drips = fx.splashes.filter((s) => s.kind === 'drip' && s.start >= 0);
    expect(drips.length).toBeGreaterThan(4);
    expect(drips[0].y).toBe(10);
  });

  it('keeps the number of splashes bounded', () => {
    const fx = createWaterFx();
    const size = fx.splashes.length;
    for (let i = 0; i < 2000; i++) stepWaterFx(fx, [body(i % 100 < 50 ? 3 : -3, 9)], 1 / 30);
    expect(fx.splashes).toHaveLength(size);
  });
});

describe('the marks left on the sea', () => {
  const marks = (fx: WaterFx) => fx.footprints.filter((f) => f.start >= 0);

  it('stay long after the splash is gone', () => {
    const fx = createWaterFx();
    follow(fx, [1, -1], -12);
    for (let i = 0; i < 200; i++) stepWaterFx(fx, [body(-30)], 0.1);
    expect(marks(fx).map((f) => f.wave)).toContain(true);
    for (let i = 0; i < 200; i++) stepWaterFx(fx, [body(-30)], 0.1);
    expect(marks(fx)).toEqual([]);
  });

  it('are wider for a longer whale', () => {
    const radius = (length: number) => {
      const fx = createWaterFx();
      for (const y of [1, -1]) stepWaterFx(fx, [body(y, -12, length)], 0.1);
      return marks(fx)[0]!.radius;
    };
    expect(radius(26)).toBeGreaterThan(radius(4.6) * 3);
  });

  it('trail behind a body which swims along the surface, without waves', () => {
    const fx = createWaterFx();
    for (let i = 0; i < 100; i++) stepWaterFx(fx, [{ ...body(0.3), x: i * 0.8, speed: 8 }], 0.1);
    const wake = marks(fx).filter((f) => !f.wave);
    expect(wake.length).toBeGreaterThan(3);
    expect(wake.length).toBeLessThan(fx.footprints.length);
  });
});

describe('using the marks of the sea again', () => {
  /** 2.8 秒ごとに別のクジラが水へ入り、各跡の見え方を毎ステップ追う。x はプレイヤー (原点) からの距離 */
  function breaches(distances: number[]) {
    const fx = createWaterFx();
    const seen = new Map<string, number>();
    let worst = 0;
    const player: Body = { ...body(-50), id: -9, x: 0, speed: 0 };
    const step = (others: Body[]) => {
      stepWaterFx(fx, [player, ...others], 0.1);
      const now = new Map(fx.footprints.filter((f) => f.wave && f.start >= 0).map((f) => [`${f.x}:${f.start}`, visibility(f, fx.time)]));
      for (const [key, last] of seen) if (!now.has(key)) worst = Math.max(worst, last);
      seen.clear();
      for (const [key, value] of now) seen.set(key, value);
    };
    distances.forEach((x, id) => {
      step([{ ...body(1, -10), id, x }]);
      step([{ ...body(-1, -10), id, x }]);
      for (let i = 0; i < 26; i++) step([]);
    });
    return { fx, worst };
  }

  it('fades a mark out before its slot is used again', () => {
    expect(breaches(Array.from({ length: 14 }, (_, i) => 20 + i)).worst).toBeLessThan(0.1);
  });

  it('gives up the thinnest mark first', () => {
    const { fx } = breaches([10, 20, 30, 40, 50, 60]);
    const left = fx.footprints.filter((f) => f.wave && f.start >= 0).map((f) => f.x);
    expect(left).not.toContain(10);
    expect(left).toContain(20);
  });

  it('starts to fade the farthest of the marks about as thin as the thinnest one, not a much thicker one', () => {
    const fx = createWaterFx();
    const player: Body = { ...body(-50), id: -9, x: 0, speed: 0 };
    for (let id = 0; id < 6; id++) {
      stepWaterFx(fx, [player, { ...body(1, -10), id, x: 20 + id * 10 }], 0.5);
      stepWaterFx(fx, [player, { ...body(-1, -10), id, x: 20 + id * 10 }], 0.5);
    }
    expect(fx.footprints.filter((f) => f.wave && f.retired !== Infinity).map((f) => f.x)).toEqual([30]);
  });

  it('gives up the farther one of two equally thick marks', () => {
    const fx = createWaterFx();
    const player: Body = { ...body(-50), id: -9, x: 0, speed: 0 };
    const bodies = (y: number) => [player, ...[60, 20, 90, 30, 40, 50].map((x, id) => ({ ...body(y, -10), id, x }))];
    stepWaterFx(fx, bodies(1), 0.1);
    stepWaterFx(fx, bodies(-1), 0.1);
    expect(fx.footprints.filter((f) => f.wave && f.retired !== Infinity).map((f) => f.x)).toEqual([90]);
  });

  it('leaves no mark for a splash too far to be seen', () => {
    const fx = createWaterFx();
    const player: Body = { ...body(-50), id: -9, x: 0, speed: 0 };
    stepWaterFx(fx, [player, { ...body(1, -10), x: 900 }], 0.1);
    stepWaterFx(fx, [player, { ...body(-1, -10), x: 900 }], 0.1);
    expect(fx.footprints.filter((f) => f.start >= 0 && f.wave)).toEqual([]);
  });

  it('does not let a far splash take the place of a mark which still shows near the player', () => {
    const fx = createWaterFx();
    const player: Body = { ...body(-50), id: -9, x: 0, speed: 0 };
    const enter = (id: number, x: number) => {
      stepWaterFx(fx, [player, { ...body(1, -10), id, x }], 0.05);
      stepWaterFx(fx, [player, { ...body(-1, -10), id, x }], 0.05);
    };
    for (let id = 0; id < 6; id++) enter(id, 20 + id);
    enter(6, 500);
    expect(fx.footprints.filter((f) => f.wave && f.start >= 0 && f.x < 100)).toHaveLength(6);
  });
});

describe('the water on a body which jumped out', () => {
  /** 水から飛び出して、上りながら前へ進む */
  function jump(seconds: number) {
    const fx = createWaterFx();
    stepWaterFx(fx, [body(-1, 12)], 0.1);
    for (let i = 1; i <= seconds * 10; i++) stepWaterFx(fx, [{ ...body(i * 1.2, 12), x: 10 + i * 0.8 }], 0.1);
    return fx;
  }

  it('runs off the body for a few seconds, less and less', () => {
    const [early] = jump(0.5).wet;
    const [late] = jump(3).wet;
    expect(early!.amount).toBeGreaterThan(late!.amount);
    expect(jump(6).wet).toEqual([]);
  });

  it('knows how the body is moving', () => {
    const [wet] = jump(0.5).wet;
    expect(wet!.vx).toBeCloseTo(8);
    expect(wet!.vy).toBeCloseTo(12);
    expect(wet!.length).toBe(14);
  });

  it('appears over a quarter of a second or so', () => {
    const shown = [0.1, 0.2, 0.4].map((seconds) => jump(seconds).wet[0]!.show);
    expect(shown[0]).toBeGreaterThan(0);
    expect(shown[0]).toBeLessThan(0.6);
    expect(shown[1]).toBeGreaterThan(shown[0]!);
    expect(shown[2]).toBe(1);
  });

  it('knows how long ago the body left the water', () => {
    expect(jump(1).wet[0]!.since).toBeCloseTo(0.9);
  });

  it('fades shortly, not at once, when the body goes back under', () => {
    const fx = jump(0.5);
    stepWaterFx(fx, [body(-1, -12)], 0.1);
    expect(fx.wet[0]!.show).toBeGreaterThan(0.2);
    expect(fx.wet[0]!.show).toBeLessThan(1);
    for (let i = 0; i < 3; i++) stepWaterFx(fx, [body(-3, -12)], 0.1);
    expect(fx.wet).toEqual([]);
  });

  it('lets a third body wait until one of the two places for running water is free', () => {
    const fx = createWaterFx();
    const bodies = (ys: number[]) => ys.map((y, id) => ({ ...body(y, 12), id }));
    stepWaterFx(fx, bodies([-1, -1, -1]), 0.1);
    for (let i = 1; i <= 5; i++) stepWaterFx(fx, bodies([i, i, i]), 0.1);
    expect(fx.wet).toHaveLength(2);
    for (let i = 0; i < 3; i++) stepWaterFx(fx, bodies([-3, 8, 8]), 0.1);
    expect(fx.wet).toHaveLength(2);
    expect(Math.min(...fx.wet.map((w) => w.show))).toBeLessThan(1);
  });

  it('counts anew from a second strong jump', () => {
    const fx = jump(1);
    stepWaterFx(fx, [body(-1, -12)], 0.1);
    stepWaterFx(fx, [body(1, 12)], 0.8);
    expect(fx.tracks.get(0)!.leftAt).toBe(fx.time);
  });

  it('keeps counting from the jump when a weak one follows while the water fades', () => {
    const fx = jump(1);
    stepWaterFx(fx, [body(-1, -12)], 0.1);
    stepWaterFx(fx, [body(1, 1)], 0.8);
    expect(fx.tracks.get(0)!.leftAt).toBeCloseTo(0.2);
  });

  it('keeps the velocity when a frame takes no time', () => {
    const fx = jump(0.5);
    const before = fx.wet[0]!;
    stepWaterFx(fx, [{ ...body(before.y, 12), x: before.x }], 0);
    expect(fx.wet[0]!.vx).toBeCloseTo(before.vx);
    expect(fx.wet[0]!.vy).toBeCloseTo(before.vy);
  });
});

describe('surfaceCrossing', () => {
  const pitched = (y: number, pitch: number, speed = 8): Body => ({ ...body(y), pitch, speed });

  it('is nothing while the whole body is under the water or in the air', () => {
    expect(surfaceCrossing(body(-9))).toBeNull();
    expect(surfaceCrossing(body(9))).toBeNull();
  });

  it('is where the axis of a tilted body meets the surface', () => {
    const crossing = surfaceCrossing(pitched(-3, Math.PI / 4))!;
    expect(crossing.x).toBeCloseTo(13, 0);
    expect(crossing.z).toBeCloseTo(-5);
  });

  it('moves smoothly while the body levels out', () => {
    let previous = surfaceCrossing(pitched(0.65, -0.2))!.x;
    for (let pitch = -0.2; pitch <= 0.2; pitch += 0.002) {
      const { x } = surfaceCrossing(pitched(0.65, pitch))!;
      expect(Math.abs(x - previous)).toBeLessThan(0.2);
      previous = x;
    }
  });

  it('is as faint as the whale is', () => {
    expect(surfaceCrossing({ ...body(0), opacity: 0.25 })!.opacity).toBeCloseTo(0.25);
  });

  it('is longer for a body lying flat than for one standing upright', () => {
    expect(surfaceCrossing(pitched(0, 0))!.long).toBeGreaterThan(surfaceCrossing(pitched(0, Math.PI / 2))!.long);
  });

  it('churns more the faster the whale moves', () => {
    expect(surfaceCrossing(pitched(0, 0.5, 20))!.churn).toBeGreaterThan(surfaceCrossing(pitched(0, 0.5, 2))!.churn);
  });

  it('fades as the body leaves the surface', () => {
    expect(surfaceCrossing(body(1.2))!.opacity).toBeLessThan(surfaceCrossing(body(0))!.opacity);
  });

  it('is gathered for every whale at the surface on each step', () => {
    const fx = createWaterFx();
    stepWaterFx(fx, [body(0), { ...body(-20), id: 1 }], 1 / 60);
    expect(fx.collars).toHaveLength(1);
    stepWaterFx(fx, [body(20)], 1 / 60);
    expect(fx.collars).toHaveLength(0);
  });
});

describe('stepWaterStage', () => {
  const run = (heights: number[], vy: number) => {
    const stage = createWaterStage();
    const world = createWorld();
    const herd = createHerd(1);
    return heights.flatMap((y) => {
      world.whale.position.y = y;
      world.whale.verticalSpeed = vy;
      return stepWaterStage(stage, world, herd, 14, 1 / 60, NO_CONTROLS, createGestures()).map((sound) => sound.name);
    });
  };

  it('plays the sound of diving on the way in and of breaching on the way out', () => {
    expect(run([1, -1], -14)).toEqual(['dive']);
    expect(run([-1, 1], 12)).toEqual(['breach']);
  });

  it('cuts the surface where the body is drawn, which tips with the way it really moves', () => {
    const stage = createWaterStage();
    const world = createWorld();
    Object.assign(world.whale, { yaw: 0, pitch: 0, speed: 8, verticalSpeed: 8 });
    world.whale.position.y = -2;
    stepWaterStage(stage, world, createHerd(1), 14, 1 / 60, NO_CONTROLS, createGestures());
    expect(stage.fx.collars[0].x).toBeGreaterThan(world.whale.position.x + world.origin.x + 2);
  });

  it('drips from the flukes while they stand out of the water', () => {
    const stage = createWaterStage();
    const world = createWorld();
    const herd = createHerd(1);
    const controls = { turn: 0, climb: 0, throttle: 0 };
    const gestures = createGestures();
    world.whale.position.y = -0.5;
    for (let i = 0; i < 180; i++) {
      controls.climb = i < 60 ? 0 : -1;
      herd.time += 1 / 30;
      stepWaterStage(stage, world, herd, 14, 1 / 30, controls, gestures);
    }
    expect(stage.fx.splashes.some((s) => s.start >= 0 && s.kind === 'drip' && s.y > 2)).toBe(true);
  });

  it('tells the whale how long it is, so that longer bodies jump higher', () => {
    const world = createWorld();
    stepWaterStage(createWaterStage(), world, createHerd(1), 25, 1 / 60, NO_CONTROLS, createGestures());
    expect(world.whale.bodyLength).toBe(25);
  });
});
