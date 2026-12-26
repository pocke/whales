import { describe, expect, it } from 'vitest';
import { CLOUD_TOP } from './clouds';
import { summonAurora } from './nightSky';
import { createClock, setHour, stepClock } from './time';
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
import { createWorld, REBASE_DISTANCE, stepSkies, type World } from './world';
import { bodyPitch, NO_CONTROLS, stepWhale } from './flight';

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

  it.each([0, 0.3, SLEEP_SECONDS / 2, SLEEP_SECONDS - 1])('hurries to the hour chosen when woken after %f seconds', (seconds) => {
    const state = night();
    run(seconds, step(state));
    wake(state.sleep, state.clock);
    run(3, step(state));
    expect(state.clock.hour).toBeCloseTo(6, 6);
    expect(state.sleep.phase).toBe('awake');
  });

  it('is not awake before the hour chosen', () => {
    const state = night();
    run(0.3, step(state));
    wake(state.sleep, state.clock);
    run(3, (dt) => {
      step(state)(dt);
      if (state.sleep.phase === 'awake') expect(state.clock.hour).toBeCloseTo(6, 6);
    });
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

describe('起こされて仲間を待つ', () => {
  it('仲間がいつまでも着かなくても、眠り始めから 30 秒で起き始める', () => {
    const sleep = createSleep();
    const clock = createClock(20);
    startSleep(sleep, clock, 10);
    wake(sleep, clock, 100);
    const run = (seconds: number) => {
      for (let i = 0; i < seconds * 10; i++) {
        stepClock(clock, 0.1);
        stepSleep(sleep, clock, 0.1, 100);
      }
    };
    run(29);
    expect(sleep.phase).toBe('sleeping');
    run(2);
    expect(sleep.phase).toBe('waking');
  });
});

describe('a night through to the waking', () => {
  const sleepThrough = (world: World, hours: number, pressed: number) => {
    const sleep = createSleep();
    startSleep(sleep, world.clock, hours);
    for (let i = 0; i < 20 * 30 && sleep.phase !== 'awake'; i++) {
      if (i / 30 >= pressed) wake(sleep, world.clock);
      restWorld(world, 'humpback', 14, () => 0, 1 / 30, sleep.phase === 'waking');
      stepSleep(sleep, world.clock, 1 / 30);
    }
    expect(sleep.phase).toBe('awake');
  };

  it.each([1, 6, Infinity])('gets up at the hour chosen however fast the time goes, pressed after %f seconds', (pressed) => {
    const world = createWorld();
    setHour(world.clock, 20);
    world.clock.speed = 20;
    sleepThrough(world, 8, pressed);
    expect(world.clock.hour).toBeCloseTo(4, 1);
  });

  it('leaves no aurora in the morning when woken early', () => {
    const world = createWorld();
    setHour(world.clock, 22);
    world.weather.override = 'clear';
    summonAurora(world.sky, { x: 1, z: 0 }, 1);
    for (let i = 0; i < 300; i++) stepSkies(world, 1 / 30, () => 0);
    expect(world.sky.aurora).toBeGreaterThan(0.5);
    sleepThrough(world, 10, 1);
    expect(world.clock.hour).toBeCloseTo(8, 1);
    expect(world.sky.aurora).toBeLessThan(0.01);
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
    expect(humpback.travelled).toBeLessThan(SLEEP_SECONDS * 3);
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
    expect(rest('blue').world.whale.position.y).toBeGreaterThan(CLOUD_TOP);
  });

  it('stays under the sea as a blue whale that fell asleep there', () => {
    expect(rest('blue', () => -200, -100).world.whale.position.y).toBeCloseTo(-100, 0);
  });

  it('starts to rise and slows down gradually', () => {
    const world = createWorld();
    let y = world.whale.position.y;
    let speed = world.whale.speed;
    let rising = 0;
    let largest = { rise: 0, speed: 0 };
    run(SLEEP_SECONDS, (dt) => {
      restWorld(world, 'blue', 26, () => 0, dt);
      const rise = (world.whale.position.y - y) / dt;
      largest = {
        rise: Math.max(largest.rise, Math.abs(rise - rising)),
        speed: Math.max(largest.speed, Math.abs(world.whale.speed - speed)),
      };
      rising = rise;
      y = world.whale.position.y;
      speed = world.whale.speed;
    });
    expect(largest.rise).toBeLessThan(5);
    expect(largest.speed).toBeLessThan(1);
    expect(world.whale.speed).toBeCloseTo(1.5, 1);
  });

  it('forgets the leap it was in, and keeps no climbing speed for the waking', () => {
    const world = createWorld();
    Object.assign(world.whale, { leap: { x: 10, y: 20, z: 0, launch: 20 }, lift: 8, avoid: 5 });
    restWorld(world, 'humpback', 14, () => 0, 1 / 30);
    expect(world.whale).toMatchObject({ leap: null, lift: 0, avoid: 0 });
  });

  it('lets go of a dash it fell asleep in', () => {
    const world = createWorld();
    world.whale.dash = 1;
    Object.assign(world.whale.kick, { amount: 1, brace: 1, left: 2, power: 1, held: true });
    restWorld(world, 'humpback', 14, () => 0, 1 / 60);
    expect(world.whale.kick.amount).toBeGreaterThan(0.9);
    expect(world.whale.kick.brace).toBeGreaterThan(0.9);
    run(5, (dt) => restWorld(world, 'humpback', 14, () => 0, dt));
    expect(world.whale.dash).toBeLessThan(0.01);
    expect(world.whale.kick.amount).toBeLessThan(0.01);
    expect(world.whale.kick.brace).toBeLessThan(0.01);
  });

  it('slows a kicking tail down gradually', () => {
    const world = createWorld();
    const { whale } = world;
    const advance = (step: () => void) => {
      const from = whale.swimPhase;
      step();
      return whale.swimPhase - from;
    };
    const dash = () => stepWhale(whale, { ...NO_CONTROLS, dash: 1 }, 1 / 60, () => -100);
    for (let i = 0; i < 30; i++) dash();
    let previous = advance(dash);
    for (let i = 0; i < 120; i++) {
      const next = advance(() => restWorld(world, 'humpback', 14, () => -100, 1 / 60));
      expect(Math.abs(next - previous)).toBeLessThan(0.15);
      previous = next;
    }
  });

  it('beats the tail on as it was', () => {
    const before = createWorld().whale.swimPhase;
    expect(rest('orca').world.whale.swimPhase).toBeGreaterThan(before + 1);
  });

  it('stops rising while waking', () => {
    const world = createWorld();
    run(3, (dt) => restWorld(world, 'blue', 26, () => 0, dt));
    run(2.5, (dt) => restWorld(world, 'blue', 26, () => 0, dt, true));
    expect(Math.abs(world.whale.verticalSpeed)).toBeLessThan(5);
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

  it('gathers sperm whales as pillars and orcas as a loose group', () => {
    for (let slot = 1; slot <= COMPANIONS.sperm; slot++) {
      expect(pose('sperm', slot).pitch).toBeCloseTo(Math.PI / 2, 1);
    }
    const others = Array.from({ length: COMPANIONS.orca }, (_, i) => pose('orca', i + 1));
    expect(new Set([0, ...others.map((p) => p.forward)]).size).toBe(COMPANIONS.orca + 1);
    expect(new Set([0, ...others.map((p) => p.right)]).size).toBe(COMPANIONS.orca + 1);
  });

  it('rises and falls slightly, as if breathing', () => {
    const heights = Array.from({ length: 60 }, (_, i) => restingPose('humpback', 0, i / 5).up);
    const range = Math.max(...heights) - Math.min(...heights);
    expect(range).toBeGreaterThan(0.01);
    expect(range).toBeLessThan(0.1);
  });
});

describe('falling asleep in the middle of a leap', () => {
  const cases = [
    { length: 30, pitch: 0.3, dash: 0, frames: 1 },
    { length: 14, pitch: 0.7, dash: 0, frames: 1 },
    { length: 14, pitch: 0.7, dash: 0, frames: 150 },
    { length: 4.5, pitch: 1, dash: 1, frames: 1 },
    { length: 30, pitch: 1, dash: 1, frames: 200 },
  ];

  it.each(cases)('snaps neither the head nor the rise and fall ($length m, pitch $pitch, dash $dash, frame $frames)', (at) => {
    const world = createWorld();
    const { whale } = world;
    const sea = () => -200;
    whale.position.y = -40;
    whale.pitch = whale.targetPitch = at.pitch;
    whale.bodyLength = at.length;
    while (!whale.leap) stepWhale(whale, { turn: 0, climb: 1, throttle: 0, dash: at.dash }, 1 / 60, sea);
    // 上を向いたままだと、弧の途中で空へ泳ぎ出す
    whale.targetPitch = 0;
    for (let i = 0; i < at.frames; i++) stepWhale(whale, { ...NO_CONTROLS, dash: at.dash }, 1 / 60, sea);
    expect(whale.leap).not.toBeNull();
    const before = bodyPitch(whale);
    const { verticalSpeed } = whale;
    restWorld(world, 'humpback', at.length, sea, 1 / 60);
    expect(Math.abs(bodyPitch(whale) - before)).toBeLessThan(0.06);
    expect(Math.abs(whale.verticalSpeed - verticalSpeed)).toBeLessThan(2);
  });
});
