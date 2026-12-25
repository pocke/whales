import { describe, expect, it } from 'vitest';
import {
  applyLook,
  bodyPitch,
  CEILING,
  createWhale,
  CRUISE_SPEED,
  FLOOR_CLEARANCE,
  MAX_DT,
  MAX_SPEED,
  MIN_SPEED,
  NO_CONTROLS,
  PITCH_LIMIT,
  stepWhale,
  type Controls,
  type FloorHeight,
  type WhaleState,
} from './flight';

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

  it('rises with Space and sinks with Shift', () => {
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
