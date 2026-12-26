import { visibility } from './seaReaction';
import { describe, expect, it } from 'vitest';
import { bodyPitch, CRUISE_SPEED, MIN_SPEED, NO_CONTROLS, stepWhale } from './flight';
import { createGestures } from './gesture';
import { createHerd } from './herd';
import { bodyExtent, burstGrowth } from './passage';
import { createWaterFx, SPLASH_LIFE, stepWaterFx, surfaceCrossing, type Body, type WaterFx } from './waterFx';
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

/** 体の軸の向きに、水面の下から上へ (vy が負なら上から下へ) まっすぐ進む */
function cross(vy: number, pitch: number, dt = 1 / 60, seconds = 2, fx = createWaterFx()) {
  const length = 14;
  const vh = vy / Math.tan(pitch);
  const from = vy > 0 ? -9 : 9;
  const frames: { y: number; head: number; events: string[] }[] = [];
  for (let i = 0; i * dt <= seconds; i++) {
    const y = from + vy * i * dt;
    const whale = { ...body(y, vy, length), x: vh * i * dt, pitch };
    const events = stepWaterFx(fx, [whale], dt).map((e) => e.kind);
    frames.push({ y, head: y + Math.sin(pitch) * (length / 2), events });
  }
  return { fx, frames };
}

const bursts = (fx: WaterFx) => fx.splashes.filter((s) => s.start >= 0 && s.kind !== 'drip');

describe('a body passing through the surface', () => {
  it('splashes as soon as the head comes out, long before the middle of the body does', () => {
    const { frames } = cross(8, 0.8);
    const first = frames.find((f) => f.events.length > 0)!;
    expect(first.events).toEqual(['exit']);
    expect(first.head).toBeGreaterThan(-0.5);
    expect(first.y).toBeLessThan(-3.5);
  });

  it('does not burst before the tip of the nose breaks the surface', () => {
    for (const pitch of [0.5, 0.8, 1.2]) {
      const first = cross(8, pitch, 1 / 240).frames.find((f) => f.events.length > 0)!;
      expect(first.head).toBeGreaterThanOrEqual(0);
      expect(first.head).toBeLessThan(0.1);
    }
  });

  it('splashes as soon as the head touches the water on the way in', () => {
    const first = cross(-8, -0.8).frames.find((f) => f.events.length > 0)!;
    expect(first.events).toEqual(['enter']);
    expect(first.y).toBeGreaterThan(3.5);
  });

  it('makes one sound and one splash for the whole pass', () => {
    const { fx, frames } = cross(8, 0.8);
    expect(frames.flatMap((f) => f.events)).toEqual(['exit']);
    expect(bursts(fx)).toHaveLength(1);
  });

  it('keeps pouring out water while the body is going through, at the place it cuts the surface', () => {
    const [splash] = bursts(cross(8, 0.8).fx);
    // 体長 14 m を傾き 0.8 で上下 8 m/s なら、頭から尾まで 1.2 秒ほど
    expect(splash!.span).toBeGreaterThan(0.9);
    expect(splash!.span).toBeLessThan(1.6);
    // 軸の向きに進む体は、同じ場所で水面を切り続ける
    expect(Math.hypot(splash!.dx, splash!.dz)).toBeLessThan(2.5);
    expect(splash!.headFirst).toBe(true);
  });

  it('spreads the splash along the body when it lands on its belly', () => {
    const fx = createWaterFx();
    for (const y of [3, 1.2, -0.6]) stepWaterFx(fx, [body(y, -14)], 0.1);
    const [splash] = bursts(fx);
    expect(Math.hypot(splash!.dx, splash!.dz)).toBeGreaterThan(10);
    expect(splash!.span).toBeLessThan(0.4);
  });

  it('takes the tail first when the whale falls back tail first', () => {
    const [splash] = bursts(cross(-8, 0.8).fx);
    expect(splash!.headFirst).toBe(false);
  });

  it('does not burst when the whale comes up or goes down slowly', () => {
    for (const [vy, pitch] of [[1.5, 0.2], [-2, -0.6], [2.5, 0.5]] as const) {
      const { fx, frames } = cross(vy, pitch, 1 / 30, 12);
      expect(frames.flatMap((f) => f.events)).toHaveLength(1);
      expect(bursts(fx)).toEqual([]);
      expect(fx.footprints.some((f) => f.start >= 0 && f.wave)).toBe(true);
    }
  });

  it('gives the same splash whatever the time step', () => {
    const of = (dt: number) => bursts(cross(9, 0.7, dt).fx).map((s) => ({ ...s }));
    const [fine] = of(1 / 120);
    const coarse = of(1 / 20);
    expect(coarse).toHaveLength(1);
    expect(coarse[0]!.span).toBeCloseTo(fine!.span, 1);
    expect(Math.abs(coarse[0]!.x - fine!.x)).toBeLessThan(1);
  });

  it('swells the water over the head just before it comes out', () => {
    const fx = createWaterFx();
    const under = (y: number) => ({ ...body(y, 8), pitch: 0.8 });
    stepWaterFx(fx, [under(-12)], 1 / 60);
    expect(fx.domes).toEqual([]);
    stepWaterFx(fx, [under(-6.5)], 1 / 60);
    const [dome] = fx.domes;
    expect(dome!.height).toBeGreaterThan(0.3);
    expect(dome!.x).toBeGreaterThan(14);
    expect(bursts(fx)).toEqual([]);
    stepWaterFx(fx, [under(2)], 1 / 60);
    expect(fx.domes).toEqual([]);
  });

  it('swells the water less for a slow whale', () => {
    const height = (vy: number) => {
      const fx = createWaterFx();
      stepWaterFx(fx, [{ ...body(-5.6, vy), pitch: 0.8 }], 1 / 60);
      return fx.domes[0]?.height ?? 0;
    };
    expect(height(2)).toBeLessThan(height(10) * 0.4);
  });

  it('pulls water up around a body which is leaving quickly', () => {
    const lift = (vy: number) => surfaceCrossing({ ...body(0, vy), pitch: 0.6 })!.lift;
    expect(lift(12)).toBeGreaterThan(0.5);
    expect(lift(1)).toBeLessThan(0.1);
  });

  it('cuts a narrower hole in the surface where the body is thin', () => {
    const wide = (y: number) => surfaceCrossing({ ...body(y), pitch: 1 })!.wide;
    // y が高いほど、水面を切るのは尾の側
    expect(wide(4.5)).toBeLessThan(wide(1.5) * 0.7);
  });

  it('treats every whale of a group alike, each at its own head', () => {
    const fx = createWaterFx();
    const at = (y: number) => [0, 1].map((id) => ({ ...body(y, 8), id, x: 10 + id * 100, pitch: 0.8 }));
    stepWaterFx(fx, at(-6.5), 1 / 60);
    expect(fx.domes).toHaveLength(2);
    expect(stepWaterFx(fx, at(-5), 1 / 60).map((e) => e.id)).toEqual([0, 1]);
    expect(bursts(fx)).toHaveLength(2);
  });

  it('lets the water run off from the moment the head is out', () => {
    const { fx } = cross(8, 0.8, 1 / 60, 0.8);
    expect(fx.wet).toHaveLength(1);
  });
});

describe('the water of a pass which does not go as it began', () => {
  /** 高さの列を 1/60 秒刻みで渡す。vy は隣との差 */
  function path(fx: WaterFx, heights: number[], over: Partial<Body> = {}) {
    return heights.slice(1).map((y, i) => stepWaterFx(fx, [{ ...body(y, (y - heights[i]!) * 60), pitch: 0.8, ...over }], 1 / 60));
  }
  const ramp = (from: number, to: number, vy: number) =>
    Array.from({ length: Math.round(Math.abs(to - from) / vy * 60) + 1 }, (_, i) => from + (Math.sign(to - from) * i * vy) / 60);

  it('starts where the body is cut when the splash begins at the middle of the body', () => {
    const fx = createWaterFx();
    path(fx, [...ramp(-9, 1, 8), ...ramp(1, -1, 8)]);
    const splash = bursts(fx).find((s) => s.kind === 'enter')!;
    // 体の中心が水面にあるので、通り道は中心から片側の端まで
    expect(Math.abs(splash.x - splash.dx / 2 - 10)).toBeLessThan(0.5);
    expect(splash.span).toBeLessThan(0.8);
  });

  it('throws no more water once the whale turns back before the middle goes through', () => {
    for (const heights of [[...ramp(9, 2, 8), ...ramp(2, 6, 8)], [...ramp(-9, -2, 8), ...ramp(-2, -6, 8)]]) {
      const fx = createWaterFx();
      path(fx, heights);
      const [splash] = bursts(fx);
      expect(splash!.stop).toBeLessThan(splash!.span);
    }
  });

  it('keeps throwing water while the whale goes on through', () => {
    const [splash] = bursts(cross(8, 0.8).fx);
    expect(splash!.stop).toBeGreaterThan(10);
  });

  it('expects the leap to speed the tail up', () => {
    const [leap] = bursts(cross(9, 0.8).fx);
    const [swim] = bursts(cross(6, 0.8).fx);
    // 同じ形の体なら、通り抜ける秒数は速さに反比例する。跳ねる速さでは、後ろ半分がそれより速く抜ける
    expect(leap!.span).toBeLessThan((swim!.span * 6) / 9 - 0.1);
  });

  it('does not stretch the path of a big body which takes long to go through', () => {
    const fx = createWaterFx();
    const vh = 11 * Math.cos(0.6);
    const vy = 11 * Math.sin(0.6);
    for (let i = 0; i < 90; i++) stepWaterFx(fx, [{ ...body(-14 + (vy * i) / 60, vy, 25), x: (vh * i) / 60, pitch: 0.6 }], 1 / 60);
    const [splash] = bursts(fx);
    expect(Math.abs(splash!.dx)).toBeLessThan(3);
  });

  it('keeps a long splash until its last water has fallen', () => {
    const { fx } = cross(8, 0.8);
    const [splash] = bursts(fx);
    for (let i = 0; i * 0.1 < SPLASH_LIFE - 1; i++) stepWaterFx(fx, [], 0.1);
    expect(fx.time - splash!.start).toBeGreaterThan(SPLASH_LIFE);
    expect(splash!.start).toBeGreaterThanOrEqual(0);
  });

  it('sounds as the head breaks the surface even when it comes up slowly', () => {
    const first = cross(2, 0.8, 1 / 60, 6).frames.find((f) => f.events.length > 0)!;
    expect(first.y).toBeLessThan(-3.5);
  });

  it('still bursts when the whale speeds up after surfacing slowly', () => {
    const fx = createWaterFx();
    path(fx, [...ramp(-9, -3, 2), ...ramp(-3, 3, 12).slice(1)]);
    expect(kinds(fx)).toContain('exit');
  });

  /** 高さ top から加速度 12 m/s² で落ちる。水平な体は、水に触れてから中心が越えるまでが短い */
  const fall = (top: number) =>
    Array.from({ length: 60 }, (_, i) => top - 6 * (i / 60) ** 2).filter((y) => y > -3);

  it('bursts when a flat body drops onto the water from just above it', () => {
    const fx = createWaterFx();
    path(fx, fall(1.6), { pitch: 0 });
    expect(bursts(fx).map((s) => s.kind)).toEqual(['enter']);
  });

  it('bursts on a low hop which comes down soon after the whale burst out', () => {
    const fx = createWaterFx();
    path(fx, [...ramp(-9, 1.6, 8), ...fall(1.6)], { pitch: 0 });
    expect(bursts(fx).map((s) => s.kind)).toEqual(['exit', 'enter']);
  });

  it('throws no more water once the whale stops half way', () => {
    const fx = createWaterFx();
    path(fx, [...ramp(-9, -3, 8), ...Array.from({ length: 30 }, () => -3)]);
    const [splash] = bursts(fx);
    expect(splash!.stop).toBeLessThan(splash!.span);
  });

  it('does not sound in and out by turns while bobbing at the surface', () => {
    const fx = createWaterFx();
    const events = path(
      fx,
      Array.from({ length: 360 }, (_, i) => Math.sin(i / 20) * 0.5),
      { pitch: 0 },
    ).flat();
    expect(events.length).toBeLessThanOrEqual(2);
  });

  it('drips only from a pass which burst', () => {
    const fx = createWaterFx();
    path(fx, ramp(-9, 9, 2.9));
    expect(kinds(fx)).not.toContain('drip');
    expect(fx.wet).toHaveLength(0);
  });

  it('raises the water over the head, not far ahead of it, when coming up slowly', () => {
    const fx = createWaterFx();
    const whale = { ...body(-8, 1, 25), pitch: 0.3 };
    const head = whale.x + Math.cos(0.3) * 12.5;
    for (let i = 0; i < 3; i++) stepWaterFx(fx, [{ ...whale, x: whale.x + i * 0.25, y: -4.4 }], 1 / 60);
    expect(fx.domes[0]!.x - head).toBeLessThan(5);
  });

  it('does not jump the swelling from head to tail as the body levels', () => {
    const at = (pitch: number) => {
      const fx = createWaterFx();
      for (let i = 0; i < 2; i++) stepWaterFx(fx, [{ ...body(-1.5, 2), pitch }], 1 / 60);
      return fx.domes[0]!.x;
    };
    expect(Math.abs(at(0.01) - at(-0.01))).toBeLessThan(2);
  });
});

describe('burstGrowth', () => {
  it('starts as wide as the head and grows as the head comes out', () => {
    expect(burstGrowth(0, 1.2)).toBeLessThan(0.25);
    expect(burstGrowth(0.1, 1.2)).toBeLessThan(0.45);
    expect(burstGrowth(0.25, 1.2)).toBeGreaterThan(burstGrowth(0.1, 1.2));
    expect(burstGrowth(0.6, 1.2)).toBe(1);
  });

  it('is at once full for a body which goes through all at once', () => {
    expect(burstGrowth(0.1, 0.12)).toBe(1);
  });
});

describe('the foam round a steep body', () => {
  it('does not show before the tip of the nose breaks the surface', () => {
    const nose = 7 * Math.sin(0.8);
    expect(surfaceCrossing({ ...body(-nose - 0.3, 8), pitch: 0.8 })).toBeNull();
    expect(surfaceCrossing({ ...body(-nose + 0.3, 8), pitch: 0.8 })!.opacity).toBeLessThan(0.3);
  });
});

describe('bursting again after the body stayed at the surface', () => {
  /** 高さを 1/60 秒刻みで渡す。水平で、水面の下では 14 m の体の上端が出るだけの深さに止まる */
  function path(fx: WaterFx, heights: number[], pitch: number) {
    return heights.slice(1).flatMap((y, i) => stepWaterFx(fx, [{ ...body(y, (y - heights[i]!) * 60), pitch }], 1 / 60));
  }
  const ramp = (from: number, to: number, vy: number) =>
    Array.from({ length: Math.round((Math.abs(to - from) / vy) * 60) + 1 }, (_, i) => from + (Math.sign(to - from) * i * vy) / 60);
  const hold = (y: number) => Array.from({ length: 300 }, () => y);

  for (const [name, heights, pitch, kind] of [
    ['leaps out after resting with the back out', [...ramp(-9, -1, 5), ...hold(-1), ...ramp(-1, 6, 12)], 0, 'exit'],
    ['leaps out after holding the head out', [...ramp(-9, -4, 5), ...hold(-4), ...ramp(-4, 6, 12)], 0.8, 'exit'],
    ['dives after resting just on the water', [...ramp(9, 1, 5), ...hold(1), ...ramp(1, -6, 10)], 0, 'enter'],
  ] as const) {
    it(`bursts when it ${name}`, () => {
      const fx = createWaterFx();
      path(fx, [...heights], pitch);
      expect(bursts(fx).filter((s) => s.kind === kind).length).toBeGreaterThanOrEqual(1);
      expect(bursts(fx).some((s) => s.kind === kind && fx.time - s.start < 1)).toBe(true);
    });
  }

  it('bursts at the middle when the first touch came too soon after another burst', () => {
    const fx = createWaterFx();
    path(fx, [...ramp(-4, 1.6, 8), ...ramp(1.6, -2, 3.1).slice(1)], 0);
    expect(bursts(fx).map((s) => s.kind)).toEqual(['exit', 'enter']);
  });
});

describe('a head which stands above the line to the nose', () => {
  it('breaks the surface as soon as its top does, not when the tip of the nose does', () => {
    const fx = createWaterFx();
    const nose = 8 * Math.sin(0.4);
    const whale = (y: number) => ({ ...body(y, 8, 16), pitch: 0.4, brow: 0.055 });
    stepWaterFx(fx, [whale(-nose - 1.2)], 1 / 60);
    expect(stepWaterFx(fx, [whale(-nose - 0.5)], 1 / 60).map((e) => e.kind)).toEqual(['exit']);
  });

  it('is how the sperm whale of the player is built', () => {
    const stage = createWaterStage();
    const world = createWorld();
    const herd = createHerd(1);
    herd.pods.length = 0;
    const nose = 8 * Math.sin(0.4);
    Object.assign(world.whale, { pitch: 0.4, targetPitch: 0.4, verticalSpeed: 8, speed: 8 / Math.sin(0.4) });
    const at = (y: number) => {
      world.whale.position.y = y;
      return stepWaterStage(stage, world, herd, 16, 1 / 60, NO_CONTROLS, createGestures(), 'sperm').map((s) => s.name);
    };
    at(-nose - 1.2);
    expect(at(-nose - 0.5)).toEqual(['breach']);
  });
});

describe('the nose of a jumping body touching the water again', () => {
  it('leaves the water running off the body as it was', () => {
    const fx = createWaterFx();
    const since: number[] = [];
    for (let i = 0; i < 200; i++) {
      const t = i / 60;
      const y = -6 + 14 * t - 4.9 * t * t;
      const vy = 14 - 9.8 * t;
      stepWaterFx(fx, [{ ...body(y, vy, 7), x: 8 * t, pitch: Math.atan2(vy, 8) }], 1 / 60);
      if (y > 0 && fx.wet[0]) since.push(fx.wet[0].since);
      else if (since.length > 0 && y > 0) since.push(-1);
    }
    expect(bursts(fx).map((s) => s.kind)).toContain('enter');
    expect(since).toEqual([...since].sort((a, b) => a - b));
  });
});

describe('a head which stands higher than the rest, going into the water', () => {
  it('does not splash before the underside touches', () => {
    for (const pitch of [-0.5, 0.5]) {
      const fx = createWaterFx();
      const low = 8 * Math.sin(0.5);
      const whale = (y: number) => ({ ...body(y, -8, 16), pitch, brow: 0.055 });
      stepWaterFx(fx, [whale(low + 1.2)], 1 / 60);
      expect(stepWaterFx(fx, [whale(low + 0.2)], 1 / 60)).toEqual([]);
      expect(stepWaterFx(fx, [whale(low - 0.2)], 1 / 60).map((e) => e.kind)).toEqual(['enter']);
    }
  });
});

describe('coming up gently with no control held', () => {
  /** 浮上して、水から出る音の時刻と、弾けが立った時刻を、鼻先が出た時刻からの秒で返す */
  function surface(length: number, pitch: number, speed: number, brow: number) {
    const stage = createWaterStage();
    const world = createWorld();
    const herd = createHerd(1);
    herd.pods.length = 0;
    const whale = world.whale;
    Object.assign(whale, { pitch, targetPitch: pitch, speed, bodyLength: length });
    whale.position.y = -20;
    let nose = NaN;
    const sounds: number[] = [];
    const bursts = new Set<number>();
    for (let i = 0; i < 60 * 40 && whale.position.y < 10; i++) {
      whale.idleTime = 0;
      // 操作しないと巡航の速さへ戻るので、最低速は減速の操作で保つ
      stepWhale(whale, { ...NO_CONTROLS, throttle: speed === MIN_SPEED ? -1 : 0 }, 1 / 60, () => -300);
      const top = bodyExtent({ length, pitch: bodyPitch(whale), brow }).top;
      if (Number.isNaN(nose) && whale.position.y + top >= 0) nose = stage.fx.time + 1 / 60;
      const heard = stepWaterStage(stage, world, herd, length, 1 / 60, NO_CONTROLS, createGestures(), brow ? 'sperm' : undefined);
      sounds.push(...heard.filter((s) => s.name === 'breach').map(() => stage.fx.time));
      for (const s of stage.fx.splashes) if (s.start >= 0 && s.kind === 'exit') bursts.add(s.start);
    }
    return { speed: whale.speed, sounds: sounds.map((t) => t - nose), bursts: [...bursts].map((t) => t - nose) };
  }

  for (const [length, brow] of [[4.5, 0], [8, 0], [14, 0], [16, 0.055], [25, 0]] as const) {
    it(`is heard and splashes only when the nose comes out (${length} m)`, () => {
      for (const speed of [CRUISE_SPEED, MIN_SPEED]) {
        for (const pitch of [0.2, 0.25, 0.3, 0.4, 0.5, 0.8]) {
          const { sounds, bursts, speed: kept } = surface(length, pitch, speed, brow);
          const at = `speed ${speed} pitch ${pitch}`;
          if (speed === MIN_SPEED) expect(kept, at).toBeLessThan(CRUISE_SPEED);
          expect(sounds, at).toHaveLength(1);
          expect(bursts.length, at).toBeLessThanOrEqual(1);
          for (const time of [...sounds, ...bursts]) expect(Math.abs(time), at).toBeLessThan(0.05);
        }
      }
    });
  }
});

describe('coming up level with the climb key', () => {
  /** climb を seconds 秒だけ押して水平のまま浮き、弾けた強さと、体の中心が出た時の上下の速さを返す */
  function rise(length: number, seconds: number, depth: number) {
    const stage = createWaterStage();
    const world = createWorld();
    const herd = createHerd(1);
    herd.pods.length = 0;
    const { whale } = world;
    Object.assign(whale, { speed: CRUISE_SPEED, bodyLength: length });
    whale.position.y = -depth;
    const strengths = new Map<number, number>();
    let fastest = 0;
    let atMiddle = NaN;
    for (let i = 0; i < 60 * 8 && whale.position.y < 5; i++) {
      whale.idleTime = 0;
      const before = whale.position.y;
      stepWhale(whale, { ...NO_CONTROLS, climb: i / 60 < seconds ? 1 : 0 }, 1 / 60, () => -300);
      fastest = Math.max(fastest, whale.verticalSpeed);
      if (before < 0 && whale.position.y >= 0) atMiddle = whale.verticalSpeed;
      stepWaterStage(stage, world, herd, length, 1 / 60, NO_CONTROLS, createGestures());
      for (const s of stage.fx.splashes) if (s.start >= 0 && s.kind === 'exit') strengths.set(s.start, s.strength);
    }
    return { strengths: [...strengths.values()], fastest, atMiddle };
  }

  it.each([4.5, 14, 25])('splashes as strongly as the body really rises (%d m)', (length) => {
    const { strengths, atMiddle } = rise(length, 8, 20);
    expect(strengths).toHaveLength(1);
    expect(strengths[0]).toBeCloseTo((atMiddle / 16) * 1.15, 1);
  });

  it.each([[14, 2], [25, 3]])('stays calm when the key is only tapped (%d m, %d m deep)', (length, depth) => {
    const { strengths, fastest } = rise(length, 0.35, depth);
    expect(fastest).toBeGreaterThan(2);
    expect(fastest).toBeLessThan(3);
    expect(strengths).toEqual([]);
  });
});
