import { describe, expect, it } from 'vitest';
import {
  applyLook,
  bodyPitch,
  CEILING,
  createWhale,
  CRUISE_SPEED,
  DASH_SPEED,
  FLOOR_CLEARANCE,
  MAX_DT,
  MAX_SPEED,
  MIN_SPEED,
  NO_CONTROLS,
  PITCH_LIMIT,
  stepWhale,
  swimAmplitude,
  type Controls,
  type FloorHeight,
  type WhaleState,
} from './flight';
import { createTerrain } from './terrain';

const sea = () => 0;

function run(
  whale: WhaleState,
  controls: Partial<Controls>,
  seconds: number,
  dt = 1 / 60,
  onStep: (w: WhaleState) => void = () => {},
  floor: FloorHeight = sea,
) {
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    stepWhale(whale, { ...NO_CONTROLS, ...controls }, dt, floor);
    onStep(whale);
  }
  return whale;
}

describe('speed', () => {
  it('keeps swimming forward and settles to the minimum speed without input', () => {
    const whale = createWhale();
    const x = whale.position.x;
    run(whale, {}, 60);
    expect(whale.speed).toBeCloseTo(MIN_SPEED, 1);
    expect(whale.position.x - x).toBeGreaterThan(MIN_SPEED * 55);
  });

  it('never drops below the minimum speed while S is held', () => {
    const whale = createWhale();
    let slowest = Infinity;
    run(whale, { throttle: -1 }, 30, 1 / 60, (w) => (slowest = Math.min(slowest, w.speed)));
    expect(slowest).toBeGreaterThanOrEqual(MIN_SPEED);
    expect(whale.speed).toBeCloseTo(MIN_SPEED, 1);
  });

  it('accelerates toward the maximum speed while W is held', () => {
    const whale = run(createWhale(), { throttle: 1 }, 30);
    expect(whale.speed).toBeCloseTo(MAX_SPEED, 1);
    expect(whale.speed).toBeLessThanOrEqual(MAX_SPEED);
  });

  it.each([[1], [-1]])('returns to cruise after releasing throttle %d', (throttle) => {
    const whale = run(createWhale(), { throttle }, 20);
    run(whale, {}, 7);
    expect(Math.abs(whale.speed - CRUISE_SPEED)).toBeLessThan(1.5);
  });

  it('treats mouse movement as input, so the whale does not slow to the minimum', () => {
    const whale = createWhale();
    for (let i = 0; i < 30; i++) {
      applyLook(whale, 0.001, 0);
      run(whale, {}, 2);
    }
    expect(whale.speed).toBeCloseTo(CRUISE_SPEED, 1);
  });
});

describe('steering', () => {
  it('turns right with D, banks into the turn and levels out afterwards', () => {
    const whale = run(createWhale(), { turn: 1 }, 3);
    expect(whale.yaw).toBeGreaterThan(0.5);
    expect(whale.roll).toBeGreaterThan(0.1);
    run(whale, {}, 10);
    expect(Math.abs(whale.roll)).toBeLessThan(0.01);
  });

  it('turns left with A', () => {
    const whale = run(createWhale(), { turn: -1 }, 3);
    expect(whale.yaw).toBeLessThan(-0.5);
    expect(whale.roll).toBeLessThan(-0.1);
  });

  it('follows the mouse direction with inertia', () => {
    const whale = createWhale();
    applyLook(whale, 1, 0.3);
    run(whale, {}, 0.1);
    expect(whale.yaw).toBeGreaterThan(0);
    expect(whale.yaw).toBeLessThan(0.3);
    run(whale, {}, 6);
    expect(whale.yaw).toBeCloseTo(1, 1);
  });

  it('limits the pitch', () => {
    const whale = createWhale(1000);
    applyLook(whale, 0, 10);
    let steepest = 0;
    run(whale, {}, 5, 1 / 60, (w) => (steepest = Math.max(steepest, w.pitch)));
    expect(steepest).toBeGreaterThan(PITCH_LIMIT - 0.05);
    expect(steepest).toBeLessThanOrEqual(PITCH_LIMIT);
  });

  it('rises with Q and sinks with Shift', () => {
    expect(run(createWhale(500), { climb: 1 }, 5).position.y).toBeGreaterThan(515);
    expect(run(createWhale(500), { climb: -1 }, 5).position.y).toBeLessThan(485);
  });
});

describe('altitude limits', () => {
  it('stays above the floor while diving', () => {
    const whale = createWhale(100);
    applyLook(whale, 0, -10);
    let lowest = Infinity;
    run(whale, { climb: -1, throttle: 1 }, 30, 1 / 30, (w) => (lowest = Math.min(lowest, w.position.y)));
    expect(lowest).toBeGreaterThanOrEqual(FLOOR_CLEARANCE);
  });

  it('floats up when the floor rises above the whale', () => {
    const hill = () => 200;
    const whale = createWhale(100);
    run(whale, {}, 1, 1 / 60, () => {}, hill);
    expect(whale.position.y).toBeGreaterThan(100);
    expect(whale.position.y).toBeLessThan(200);
    run(whale, {}, 20, 1 / 60, () => {}, hill);
    expect(whale.position.y).toBeGreaterThanOrEqual(200 + FLOOR_CLEARANCE);
  });

  it('does not climb past the ceiling', () => {
    const whale = createWhale(CEILING - 100);
    applyLook(whale, 0, 10);
    let highest = 0;
    run(whale, { climb: 1, throttle: 1 }, 60, 1 / 30, (w) => (highest = Math.max(highest, w.position.y)));
    expect(highest).toBeLessThanOrEqual(CEILING);
    expect(highest).toBeGreaterThan(CEILING - 60);
  });
});

describe('analog controls', () => {
  it('turns and accelerates in proportion to the value', () => {
    const half = run(createWhale(), { turn: 0.5, throttle: 0.5 }, 30);
    const full = run(createWhale(), { turn: 1, throttle: 1 }, 30);
    expect(half.yaw).toBeCloseTo(full.yaw / 2, 0);
    expect(half.speed).toBeCloseTo((CRUISE_SPEED + MAX_SPEED) / 2, 1);
  });
});

describe('at the limits', () => {
  it('still travels at the minimum speed with S held after climbing into the ceiling', () => {
    const whale = createWhale(CEILING - 150);
    applyLook(whale, 0, 10);
    run(whale, { climb: 1, throttle: 1 }, 60);
    run(whale, { throttle: -1 }, 20);
    const { x, y, z } = whale.position;
    run(whale, { throttle: -1 }, 1);
    const travelled = Math.hypot(whale.position.x - x, whale.position.y - y, whale.position.z - z);
    expect(travelled).toBeGreaterThan(MIN_SPEED * 0.98);
  });

  it.each([
    ['diving with S and Space', 1500, -10, 1, 0],
    ['climbing with S and Shift', 1000, 10, -1, 0],
    ['pushing the mouse up into the ceiling', CEILING - 30, 0, 0, 0.02],
    ['pushing the mouse down onto the floor', 40, 0, 0, -0.02],
  ])('never travels slower than the minimum speed while %s', (_, height, pitch, climb, mouse) => {
    const whale = createWhale(height);
    applyLook(whale, 0, pitch);
    let slowest = Infinity;
    for (let i = 0; i < 40 * 60; i++) {
      const { x, y, z } = whale.position;
      applyLook(whale, 0, mouse);
      stepWhale(whale, { ...NO_CONTROLS, throttle: -1, climb }, 1 / 60, sea);
      const moved = Math.hypot(whale.position.x - x, whale.position.y - y, whale.position.z - z);
      if (i > 10 * 60) slowest = Math.min(slowest, moved * 60);
    }
    expect(slowest).toBeGreaterThan(MIN_SPEED * 0.98);
  });

  it('keeps the nose level while the floor holds it up', () => {
    const whale = run(createWhale(60), { climb: -1 }, 30);
    expect(Math.abs(bodyPitch(whale))).toBeLessThan(0.03);
  });

  it('raises the nose while rising', () => {
    expect(bodyPitch(run(createWhale(500), { climb: 1 }, 3))).toBeGreaterThan(0.1);
  });
});

describe('time step', () => {
  it('gives almost the same result at different frame rates', () => {
    const controls = { turn: 1, throttle: 1, climb: 1 };
    const slow = run(createWhale(), controls, 5, 1 / 30);
    const fast = run(createWhale(), controls, 5, 1 / 144);
    expect(slow.yaw).toBeCloseTo(fast.yaw, 2);
    expect(slow.speed).toBeCloseTo(fast.speed, 2);
    const dx = slow.position.x - fast.position.x;
    const dy = slow.position.y - fast.position.y;
    const dz = slow.position.z - fast.position.z;
    expect(Math.hypot(dx, dy, dz)).toBeLessThan(0.5);
  });

  it('caps a long frame', () => {
    const long = createWhale();
    const capped = createWhale();
    stepWhale(long, NO_CONTROLS, 10, sea);
    stepWhale(capped, NO_CONTROLS, MAX_DT, sea);
    expect(long.position).toEqual(capped.position);
  });

  it('beats the tail faster when swimming faster', () => {
    const fast = run(createWhale(), { throttle: 1 }, 20);
    const slow = run(createWhale(), { throttle: -1 }, 20);
    const beat = (w: WhaleState, c: Partial<Controls>) => {
      const from = w.swimPhase;
      run(w, c, 1);
      return w.swimPhase - from;
    };
    expect(beat(fast, { throttle: 1 })).toBeGreaterThan(beat(slow, { throttle: -1 }));
  });
});

describe('terrain ahead', () => {
  // x = 600 から傾き slope で登り、高さ top の台地になる
  const ridge = (slope: number, top: number) => (x: number) => Math.min(top, Math.max(0, (x - 600) * slope));
  const climbAtFullSpeed = (floor: (x: number) => number) => {
    const whale = createWhale(60);
    let lowest = Infinity;
    let biggestJump = 0;
    let previous = 0;
    let previousY = whale.position.y;
    run(
      whale,
      { throttle: 1 },
      90,
      1 / 60,
      (w) => {
        lowest = Math.min(lowest, w.position.y - floor(w.position.x));
        const speed = (w.position.y - previousY) * 60;
        biggestJump = Math.max(biggestJump, Math.abs(speed - previous));
        previous = speed;
        previousY = w.position.y;
      },
      floor,
    );
    return { whale, lowest, biggestJump };
  };

  it.each([0.5, 1.5, 3])('climbs smoothly over a slope of %f without touching it', (slope) => {
    const { whale, lowest, biggestJump } = climbAtFullSpeed(ridge(slope, 1800));
    expect(whale.position.x).toBeGreaterThan(1500);
    expect(lowest).toBeGreaterThan(FLOOR_CLEARANCE / 2);
    expect(biggestJump).toBeLessThan(4);
  });

  it('takes up the dive smoothly when rising ground comes into sight', () => {
    const floor = (x: number) => Math.min(200, Math.max(0, (x - 600) * 0.5));
    const whale = createWhale(400);
    applyLook(whale, 0, -0.35);
    let previous = 0;
    let biggestJump = 0;
    for (let i = 0; i < 60 * 40; i++) {
      // 床の近くで機首が水平に戻らないように、下を向き続ける
      applyLook(whale, 0, -0.01);
      stepWhale(whale, { ...NO_CONTROLS, throttle: 1 }, 1 / 60, floor);
      biggestJump = Math.max(biggestJump, Math.abs(whale.verticalSpeed - previous));
      previous = whale.verticalSpeed;
    }
    expect(biggestJump).toBeLessThan(4);
  });

  it('starts rising before the slope begins', () => {
    const floor = ridge(1, 800);
    const whale = createWhale(60);
    let heightAtFoot = 0;
    run(whale, { throttle: 1 }, 30, 1 / 60, (w) => (heightAtFoot ||= w.position.x >= 600 ? w.position.y : 0), floor);
    expect(heightAtFoot).toBeGreaterThan(100);
  });

  it('never ends a step inside a wall which appears in front of it', () => {
    const whale = createWhale(60);
    const wall = (x: number) => (x > 5 ? 100 : 0);
    let buried = false;
    run(whale, { throttle: 1 }, 5, 1 / 30, (w) => (buried ||= w.position.y < wall(w.position.x)), wall);
    expect(buried).toBe(false);
  });
});

describe('dash', () => {
  it('reaches the dash speed in about a second and settles back in about two', () => {
    const whale = run(createWhale(500), { dash: 1 }, 1.2);
    expect(whale.speed).toBeGreaterThan(DASH_SPEED - 4);
    run(whale, {}, 2);
    expect(whale.speed).toBeLessThan(CRUISE_SPEED + 3);
    expect(whale.dash).toBeLessThan(0.05);
  });

  it('works without W, and the whale does not count as idle', () => {
    const whale = run(createWhale(500), {}, 20);
    run(whale, { dash: 1 }, 1.5);
    expect(whale.speed).toBeGreaterThan(70);
    expect(whale.idleTime).toBe(0);
  });

  it('carries the whale through the water at about 60 m/s', () => {
    const floor = () => -2000;
    const whale = run(createWhale(-500), { dash: 1 }, 3, 1 / 60, () => {}, floor);
    const from = whale.position.x;
    run(whale, { dash: 1 }, 1, 1 / 60, () => {}, floor);
    expect(whale.position.x - from).toBeGreaterThan(56);
    expect(whale.position.x - from).toBeLessThan(64);
  });

  /** 海の中から 60° で飛び出し、跳んだ高さと着水までを調べる */
  const breach = (length: number, controls: Partial<Controls>, releaseAt = Infinity) => {
    const whale = createWhale(-200);
    whale.bodyLength = length;
    whale.pitch = whale.targetPitch = PITCH_LIMIT;
    const deep = () => -500;
    for (let i = 0; i < 1200 && !whale.leap; i++) {
      const dash = whale.position.y < releaseAt ? controls.dash : 0;
      stepWhale(whale, { ...NO_CONTROLS, ...controls, dash }, 1 / 60, deep);
    }
    whale.targetPitch = 0;
    let highest = -Infinity;
    let jolt = 0;
    for (let i = 0; i < 1200 && whale.leap; i++) {
      const dash = whale.dash;
      stepWhale(whale, NO_CONTROLS, 1 / 60, deep);
      highest = Math.max(highest, whale.position.y);
      jolt = Math.max(jolt, Math.abs(whale.dash - dash));
    }
    return { whale, highest, jolt };
  };

  it.each([14, 26])('does not throw a whale %d m long higher than the fastest leap without it', (length) => {
    const usual = breach(length, { throttle: 1, climb: 1 }).highest;
    const dashed = breach(length, { dash: 1, climb: 1 }).highest;
    expect(usual).toBeGreaterThan(length * 4.5);
    expect(dashed).toBeLessThan(usual * 1.1);
  });

  it.each([30, 20, 10, 5])('does not leap higher when let go of %d m below the surface', (depth) => {
    const usual = breach(14, { throttle: 1, climb: 1 }).highest;
    expect(breach(14, { dash: 1, climb: 1 }, -depth).highest).toBeLessThan(usual * 1.1);
  });

  it('keeps the camera and the streaks steady on landing when let go of in mid-air', () => {
    expect(breach(14, { dash: 1 }).jolt).toBeLessThan(0.1);
  });

  it('lands without a sudden change of pace and then slows down when let go of in the middle of a leap', () => {
    const { whale } = breach(14, { dash: 1 });
    const pace = () => {
      const from = whale.position.x;
      stepWhale(whale, NO_CONTROLS, 1 / 60, () => -500);
      return (whale.position.x - from) * 60;
    };
    expect(pace()).toBeGreaterThan(30);
    run(whale, {}, 2, 1 / 60, () => {}, () => -500);
    expect(whale.speed).toBeLessThan(CRUISE_SPEED + 3);
  });

  it.each([
    [500, 0],
    [19, 0],
    [16, 0],
    [10, 0],
    [6, 0],
    [16, 1],
  ])('does not snap the body over on landing in water %d m deep (climb %d)', (depth, climb) => {
    const floor = () => -depth;
    for (const length of [5, 14, 26]) {
      for (const speed of [8, 14, 30]) {
        const whale = createWhale(1);
        whale.bodyLength = length;
        whale.speed = speed;
        const launch = 10 + speed / 2;
        whale.pitch = Math.atan2(launch, speed);
        whale.leap = { x: speed, y: launch, z: 0, launch };
        let jolt = 0;
        let before = bodyPitch(whale);
        run(whale, { climb }, 6, 1 / 60, () => {
          jolt = Math.max(jolt, Math.abs(bodyPitch(whale) - before));
          before = bodyPitch(whale);
        }, floor);
        expect(jolt).toBeLessThan(0.07);
      }
    }
  });

  it.each([1, 2, 3])('does not run into mountains or the sea floor (world %i)', (seed) => {
    const terrain = createTerrain(seed);
    const floor = (x: number, z: number) => terrain.height(x, z);
    let closest = Infinity;
    let steps = 0;
    for (let i = 0; i < 24; i++) {
      const [x, z] = [((i % 6) - 3) * 2500, (Math.floor(i / 6) - 2) * 2500];
      for (const [altitude, pitch] of [[40, 0], [200, -0.6], [-20, -0.6]] as const) {
        const ground = floor(x, z);
        const whale = createWhale(Math.max(altitude, ground + 20));
        if (altitude < 0 && ground > -40) continue;
        Object.assign(whale.position, { x, z });
        whale.yaw = whale.targetYaw = i;
        whale.pitch = whale.targetPitch = pitch;
        run(whale, { dash: 1 }, 10, 1 / 30, ({ position }) => {
          closest = Math.min(closest, position.y - floor(position.x, position.z));
          steps++;
        }, floor);
      }
    }
    expect(steps).toBeGreaterThan(10000);
    // 地面から 4 m より近づくと、持ち上げられて画が跳ぶ
    expect(closest).toBeGreaterThan(4.5);
  });

  it('beats the tail wider than at full speed, but not wildly', () => {
    expect(swimAmplitude(DASH_SPEED)).toBeGreaterThan(swimAmplitude(MAX_SPEED));
    expect(swimAmplitude(DASH_SPEED)).toBeLessThan(1.6);
  });
});
