import { describe, expect, it } from 'vitest';
import { createClock, stepClock } from './time';
import {
  COMPANIONS,
  createSleep,
  hoursUntil,
  restingPose,
  restWorld,
  SLEEP_SECONDS,
  sleepWeight,
  startSleep,
  stepSleep,
  wake,
} from './sleep';
import { createWorld, REBASE_DISTANCE } from './world';

const run = (seconds: number, step: (dt: number) => void) => {
  for (let i = 0; i < Math.round(seconds * 30); i++) step(1 / 30);
};

describe('sleep', () => {
  const night = () => {
    const sleep = createSleep();
    const clock = createClock(20);
    clock.speed = 0;
    startSleep(sleep, clock, 10);
    return { sleep, clock };
  };
  const step = ({ sleep, clock }: ReturnType<typeof night>) => (dt: number) => {
    stepClock(clock, dt);
    stepSleep(sleep, clock, dt);
  };

  it('skips the hours however long they are, even with the time stopped, and then wakes', () => {
    const state = night();
    run(SLEEP_SECONDS + 5, step(state));
    expect(state.clock.hour).toBeCloseTo(6, 6);
    expect(state.sleep.phase).toBe('awake');
    expect(sleepWeight(state.sleep)).toBe(0);
  });

  it('keeps the hour reached when woken halfway', () => {
    const state = night();
    run(SLEEP_SECONDS / 2, step(state));
    const { hour } = state.clock;
    wake(state.sleep, state.clock);
    run(5, step(state));
    expect(state.clock.hour).toBeCloseTo(hour, 6);
    expect(state.sleep.phase).toBe('awake');
  });

  it('settles into the sleeping posture and out of it without a jump', () => {
    const state = night();
    let last = 0;
    let largest = 0;
    let deepest = 0;
    run(SLEEP_SECONDS + 5, (dt) => {
      step(state)(dt);
      const weight = sleepWeight(state.sleep);
      largest = Math.max(largest, Math.abs(weight - last));
      deepest = Math.max(deepest, weight);
      last = weight;
    });
    expect(deepest).toBe(1);
    expect(largest).toBeLessThan(0.03);
  });

  it('counts the hours until a time of the next day', () => {
    expect(hoursUntil(22, 6)).toBe(8);
    expect(hoursUntil(5, 6)).toBe(1);
    expect(hoursUntil(6, 6)).toBe(24);
  });
});

describe('restWorld', () => {
  const rest = (species: 'blue' | 'humpback' | 'orca' | 'sperm', floor = (_x: number, _z: number) => 0, y = 120) => {
    const world = createWorld();
    world.whale.position.y = y;
    world.whale.pitch = world.whale.targetPitch = 0.4;
    let lowest = Infinity;
    run(SLEEP_SECONDS, (dt) => {
      restWorld(world, species, 16, floor, dt);
      const { x, z } = world.whale.position;
      lowest = Math.min(lowest, world.whale.position.y - floor(x + world.origin.x, z + world.origin.z));
    });
    const { x, z } = world.whale.position;
    return { world, lowest, travelled: Math.hypot(x + world.origin.x, z + world.origin.z) };
  };

  it('drifts almost in place, level, while orcas keep swimming slowly', () => {
    const humpback = rest('humpback');
    expect(humpback.travelled).toBeLessThan(SLEEP_SECONDS);
    expect(humpback.world.whale.pitch).toBeCloseTo(0, 3);
    expect(rest('orca').travelled).toBeGreaterThan(SLEEP_SECONDS * 2);
  });

  it('rises away from high ground around it', () => {
    const slope = (x: number) => (x > 20 ? 300 : 0);
    expect(rest('sperm', slope, 30).world.whale.position.y).toBeGreaterThan(310);
  });

  it('can sleep under the sea, clear of the bed', () => {
    const { world, lowest } = rest('humpback', () => -200, -100);
    expect(world.whale.position.y).toBeLessThan(0);
    expect(lowest).toBeGreaterThan(10);
  });

  it('floats above the clouds as a blue whale', () => {
    expect(rest('blue').world.whale.position.y).toBeGreaterThan(650);
  });

  it('keeps the whale near the origin', () => {
    const world = createWorld();
    world.whale.position.x = REBASE_DISTANCE + 10;
    restWorld(world, 'humpback', 14, () => 0, 1 / 30);
    expect(Math.abs(world.whale.position.x)).toBeLessThanOrEqual(REBASE_DISTANCE);
  });
});

describe('restingPose', () => {
  const pose = (species: Parameters<typeof restingPose>[0], slot = 0) => restingPose(species, slot, 0);

  it('gives each species its own way of sleeping', () => {
    expect(pose('sperm').pitch).toBeCloseTo(Math.PI / 2, 1);
    expect(pose('humpback').roll).toBeCloseTo(Math.PI / 2, 1);
    expect(pose('narwhal').roll).toBeCloseTo(Math.PI, 1);
    expect(Math.abs(pose('blue').pitch) + Math.abs(pose('blue').roll)).toBeLessThan(0.2);
  });

  it('gathers sperm whales as pillars and orcas abreast', () => {
    for (let slot = 1; slot <= COMPANIONS.sperm; slot++) {
      expect(pose('sperm', slot).pitch).toBeCloseTo(Math.PI / 2, 1);
    }
    const sides = Array.from({ length: COMPANIONS.orca }, (_, i) => pose('orca', i + 1));
    expect(new Set(sides.map((p) => p.right)).size).toBe(COMPANIONS.orca);
    expect(sides.every((p) => Math.abs(p.forward) < 0.2 && Math.abs(p.right) > 0.5)).toBe(true);
  });

  it('rises and falls slightly, as if breathing', () => {
    const heights = Array.from({ length: 60 }, (_, i) => restingPose('humpback', 0, i / 5).up);
    const range = Math.max(...heights) - Math.min(...heights);
    expect(range).toBeGreaterThan(0.01);
    expect(range).toBeLessThan(0.1);
  });
});
