import { describe, expect, it } from 'vitest';
import { applyLook, bodyPitch, type Controls } from './flight';
import { createGestures, PLAYER_BODY, poseAt, spiral, startGesture } from './gesture';
import { addCloud, cloudSpaceOffset, WIND } from './clouds';
import { createHerd, createSurroundings, stepHerd, type Npc } from './herd';
import { createSeaMoves, fluke, spyhop, stepNpcMoves, stepSeaMoves, twistLeap } from './seaGestures';
import { createWorld, stepWorld, type World } from './world';

const STILL = { yaw: 0, pitch: 0, roll: 0, right: 0, up: 0 };
const IDLE: Controls = { turn: 0, climb: 0, throttle: 0 };
const LENGTH = 14;
const DT = 1 / 30;

function sea(y = -0.5, floor = -100) {
  const world = createWorld();
  world.whale.position.y = y;
  world.whale.speed = 7;
  const gestures = createGestures();
  const moves = createSeaMoves();
  let time = 0;
  let busy = false;
  const run = (seconds: number, controls: Partial<Controls> = {}, each: (world: World) => void = () => {}) => {
    for (let t = 0; t < seconds; t += DT) {
      each(world);
      const input = { ...IDLE, ...controls };
      stepWorld(world, input, DT, () => floor);
      time += DT;
      stepSeaMoves(moves, gestures, world, busy ? null : input, { dt: DT, time, length: LENGTH, ground: () => floor });
    }
  };
  const occupy = () => (busy = true);
  const pose = () => poseAt(gestures, PLAYER_BODY, time);
  return { world, run, pose, gestures, moves, occupy };
}

describe('the poses of the sea', () => {
  it.each([
    ['twist', twistLeap(1, 2)],
    ['fluke', fluke(LENGTH)],
    ['spyhop', spyhop(LENGTH, 1)],
  ])('%s starts and ends where it was', (_, gesture) => {
    for (const progress of [0.0001, 0.9999]) {
      const pose = { ...STILL, ...gesture.at(progress) };
      expect(Math.sin(pose.roll)).toBeCloseTo(0, 2);
      expect(Math.hypot(pose.pitch, pose.yaw, pose.up)).toBeLessThan(0.02);
    }
  });

  it('stands the flukes out of the water', () => {
    const { pitch = 0, up = 0 } = fluke(LENGTH).at(0.4);
    expect(-0.5 + up - (Math.sin(pitch) * LENGTH) / 2).toBeGreaterThan(3);
  });

  it('puts the head out of the water to look around', () => {
    const { pitch = 0, up = 0 } = spyhop(LENGTH, 1).at(0.5);
    expect(-0.5 + up + (Math.sin(pitch) * LENGTH) / 2).toBeGreaterThan(3);
  });
});

describe('stepSeaMoves', () => {
  it('twists toward the side steered to while leaping, once a leap', () => {
    const { world, run, pose } = sea();
    world.whale.leap = { x: 14, y: 16, z: 0, launch: 16 };
    world.whale.position.y = 0.5;
    run(0.6, { turn: -1 });
    expect(pose().roll).toBeLessThan(-0.3);
    run(4, { turn: -1 });
    expect(pose()).toEqual(STILL);
  });

  it('twists when bursting up out of the top of a cloud', () => {
    const { world, run, pose } = sea(495);
    addCloud(world.clouds, { x: 0, z: 0, base: 440, puffs: [{ x: 0, y: 480, z: 0, radius: 60 }] });
    Object.assign(world.whale, { targetPitch: 1, pitch: 1, speed: 24 });
    let most = 0;
    for (let i = 0; i < 90; i++) {
      run(DT, { turn: 1, throttle: 1 });
      most = Math.max(most, Math.abs(pose().roll));
    }
    expect(most).toBeGreaterThan(2);
  });

  it('does not cut into a gesture which is already playing', () => {
    const { run, pose, gestures } = sea();
    run(1.5);
    startGesture(gestures, PLAYER_BODY, spiral(), 1.5);
    run(1, { climb: -1 });
    expect(Math.abs(pose().roll)).toBeGreaterThan(0.1);
    expect(pose().pitch).toBe(0);
  });

  it('raises the flukes when pushed down hard after swimming at the surface', () => {
    const { world, run, pose } = sea();
    run(1.5);
    run(1.5, { climb: -1 });
    expect(pose().pitch).toBeLessThan(-0.8);
    expect(world.whale.position.y).toBeGreaterThan(-2);
    run(6, { climb: -1 });
    expect(world.whale.position.y).toBeLessThan(-8);
  });

  it('does not raise the flukes when diving straight through the surface from the sky', () => {
    const { world, run, pose } = sea(30);
    world.whale.targetPitch = -1;
    run(1.5, { climb: -1 });
    expect(pose()).toEqual(STILL);
  });

  it('spyhops when looking up while slow at the surface, and stays there', () => {
    const { world, run, pose } = sea();
    run(1.5);
    const { x } = world.whale.position;
    run(3, {}, (w) => (w.whale.targetPitch = 0.9));
    expect(pose().pitch).toBeGreaterThan(1.1);
    expect(Math.abs(world.whale.position.x - x)).toBeLessThan(8);
    expect(world.whale.position.y).toBeLessThan(1);
  });

  it('lets go of the spyhop without a jump when speeding up', () => {
    const { world, run, pose } = sea();
    run(1.5);
    run(3, {}, (w) => (w.whale.targetPitch = 0.9));
    const before = pose().pitch;
    world.whale.targetPitch = 0;
    run(DT, { throttle: 1 });
    expect(Math.abs(pose().pitch - before)).toBeLessThan(0.3);
    run(2, { throttle: 1 });
    expect(pose()).toEqual(STILL);
    expect(world.whale.speed).toBeGreaterThan(8);
  });

  it('lets go of the spyhop when dashing', () => {
    const { world, run, pose } = sea();
    run(1.5);
    run(3, {}, (w) => (w.whale.targetPitch = 0.9));
    world.whale.targetPitch = 0;
    run(2, { dash: 1 });
    expect(pose()).toEqual(STILL);
    expect(world.whale.speed).toBeGreaterThan(60);
  });
});

describe('the sea moves in awkward places', () => {
  const lookUp = (world: World) => (world.whale.targetPitch = 0.9);
  const at = (world: World) => ({ x: world.whale.position.x + world.origin.x, z: world.whale.position.z + world.origin.z });

  it('stays put when the origin is moved under it', () => {
    const { world, run } = sea();
    run(1.5);
    world.whale.position.x = 1023.2;
    const before = at(world);
    run(DT, {}, lookUp);
    run(4);
    expect(world.origin.x).not.toBe(0);
    expect(Math.hypot(at(world).x - before.x, at(world).z - before.z)).toBeLessThan(40);
  });

  it('finds the top of a cloud where the wind has carried it', () => {
    const { world, run, pose } = sea(526);
    world.clock.weatherSeconds = 300;
    const offset = cloudSpaceOffset(world.origin, world.clock.weatherSeconds);
    addCloud(world.clouds, { x: offset.x, z: offset.z, base: 440, puffs: [{ x: 0, y: 480, z: 0, radius: 60 }] });
    run(1.5);
    run(2.5, {}, lookUp);
    expect(pose().pitch).toBeGreaterThan(0.8);
  });

  it('gives the whale back once an ability takes over the body', () => {
    const { world, run, gestures } = sea();
    run(1.5);
    run(DT, {}, lookUp);
    run(1);
    startGesture(gestures, PLAYER_BODY, spiral(), 2.5);
    const { x } = at(world);
    run(2);
    expect(at(world).x - x).toBeGreaterThan(8);
  });

  it('keeps over the same part of a drifting cloud', () => {
    const { world, run } = sea(526);
    addCloud(world.clouds, { x: 0, z: 0, base: 440, puffs: [{ x: 0, y: 480, z: 0, radius: 60 }] });
    run(1.5);
    run(DT, {}, lookUp);
    const inCloud = () => at(world).x - WIND.x * world.clock.weatherSeconds;
    const before = inCloud();
    world.clock.weatherSeconds += 4;
    run(DT);
    expect(Math.abs(inCloud() - before)).toBeLessThan(3);
  });

  it('lets go while the rift takes the whale', () => {
    const { world, run, pose, occupy } = sea();
    run(1.5);
    run(3, {}, lookUp);
    const { x } = at(world);
    occupy();
    run(2);
    expect(pose()).toEqual(STILL);
    expect(at(world).x - x).toBeGreaterThan(8);
  });

  it('does not roll the body past upright while raising the flukes', () => {
    const { world, run, pose } = sea();
    run(1.5);
    let lowest = 0;
    for (let i = 0; i < 200; i++) {
      run(DT, { climb: -1 });
      lowest = Math.min(lowest, bodyPitch(world.whale) + pose().pitch);
    }
    expect(lowest).toBeLessThan(-1.1);
    expect(lowest).toBeGreaterThan(-Math.PI / 2 - 0.05);
  });

  it('ignores a short tap on the way down', () => {
    const { run, pose } = sea();
    run(1.5);
    run(0.2, { climb: -1 });
    run(2);
    expect(pose()).toEqual(STILL);
  });

  it('does not raise the flukes while only passing through the surface', () => {
    const { run, pose, world } = sea(25);
    let raised = 0;
    for (let i = 0; i < 180; i++) {
      run(DT, { climb: -1 });
      raised = Math.min(raised, pose().pitch);
    }
    expect(world.whale.position.y).toBeLessThan(-10);
    expect(raised).toBe(0);
  });

  it('does not raise the flukes where there is no room to dive', () => {
    const { run, pose } = sea(-0.5, -10);
    run(1.5);
    run(1.5, { climb: -1 });
    expect(pose()).toEqual(STILL);
  });

  it('lets go of the flukes when asked to rise', () => {
    const { world, run, pose } = sea();
    run(1.5);
    run(1.5, { climb: -1 });
    run(2, { climb: 1, throttle: 1 });
    expect(pose()).toEqual(STILL);
    expect(world.whale.speed).toBeGreaterThan(8);
  });

  it('lets go of the spyhop when looking down', () => {
    const { world, run, pose } = sea();
    run(1.5);
    run(3, {}, lookUp);
    world.whale.targetPitch = -0.4;
    run(2);
    expect(pose()).toEqual(STILL);
  });

  it('ends the spyhop when the view is lowered little by little', () => {
    const { run, pose } = sea();
    run(1.5);
    run(3, {}, lookUp);
    run(1, {}, (w) => applyLook(w.whale, 0, -0.02));
    run(2);
    expect(pose()).toEqual(STILL);
  });

  it('keeps diving where the view aims after raising the flukes', () => {
    const { world, run } = sea(-0.5);
    run(1.5);
    run(3.5, { climb: -1 });
    world.whale.targetPitch = -1;
    run(8, {}, (w) => applyLook(w.whale, 0, -1e-4));
    expect(world.whale.targetPitch).toBeLessThan(-0.9);
  });

  it('levels off after a long push down is let go', () => {
    const { world, run } = sea();
    run(1.5);
    run(5, { climb: -1 });
    run(3);
    expect(world.whale.targetPitch).toBe(0);
  });

  it('keeps spyhopping through a shaking view', () => {
    const { run, pose } = sea();
    run(1.5);
    run(DT, {}, lookUp);
    let n = 0;
    run(4, {}, (w) => applyLook(w.whale, 0, n++ % 2 ? 0.01 : -0.01));
    expect(pose().pitch).toBeGreaterThan(0.8);
  });

  it('rises gently when the spyhop starts deep', () => {
    const { world, run } = sea(-5.8);
    run(1.5);
    run(DT, {}, lookUp);
    let fastest = 0;
    let y = world.whale.position.y;
    run(2, {}, (w) => {
      fastest = Math.max(fastest, (w.whale.position.y - y) / DT);
      y = w.whale.position.y;
    });
    expect(fastest).toBeLessThan(7);
  });

  it('twists to the side which is pushed, against a turn still going on', () => {
    const { world, gestures, moves } = sea(0.5);
    world.whale.leap = { x: 14, y: 16, z: 0, launch: 16 };
    world.whale.yawRate = -0.5;
    const context = { dt: DT, time: 1, length: LENGTH, ground: () => -100 };
    stepSeaMoves(moves, gestures, world, { ...IDLE, turn: 1 }, context);
    expect(poseAt(gestures, PLAYER_BODY, 1.8).roll).toBeGreaterThan(0);
  });

  it('spyhops after coming to rest a little below the surface', () => {
    const { run, pose } = sea(-4.6);
    run(1.5);
    run(2.5, {}, (w) => {
      if (w.whale.targetPitch === 0 && pose().pitch === 0) w.whale.targetPitch = 0.9;
    });
    expect(pose().pitch).toBeGreaterThan(0.8);
  });

  it('does not cut into an ability with a twist', () => {
    const { world, run, pose, gestures } = sea(0.5);
    startGesture(gestures, PLAYER_BODY, spiral(), 0);
    world.whale.leap = { x: 14, y: 16, z: 0, launch: 16 };
    run(1, { turn: 1 });
    expect(pose().up).toBeGreaterThan(0.5);
  });

  it('twists when the view leads to a side during a leap, as dragging does', () => {
    const { world, run, pose } = sea(0.5);
    world.whale.leap = { x: 14, y: 16, z: 0, launch: 16 };
    world.whale.targetYaw = 0.8;
    run(0.6);
    expect(pose().roll).toBeGreaterThan(0.3);
  });
});

describe('stepNpcMoves', () => {
  const near = (species: Npc['individual']['species']) => {
    const herd = createHerd(1);
    stepHerd(herd, createSurroundings(LENGTH), 0.1, () => -100);
    const npc = herd.pods[0].whales[0];
    npc.individual = { ...npc.individual, species };
    npc.behavior = { kind: 'swim' };
    const gestures = createGestures();
    const player = { ...npc.position };
    const pitches = { most: 0, least: 0 };
    for (let time = 0.1; time < 200; time += 0.1) {
      stepNpcMoves(gestures, herd.pods, player, time, 0.1);
      const { pitch } = poseAt(gestures, npc, time);
      pitches.most = Math.max(pitches.most, pitch);
      pitches.least = Math.min(pitches.least, pitch);
    }
    return pitches;
  };

  it('twists a humpback of the herd as it leaps out of the sea', () => {
    const herd = createHerd(1);
    stepHerd(herd, createSurroundings(LENGTH), 0.1, () => -100);
    const npc = herd.pods[0].whales[0];
    npc.individual = { ...npc.individual, species: 'humpback' };
    npc.behavior = { kind: 'leap', phase: 'air', vy: 16, launch: 16, time: 0 };
    const gestures = createGestures();
    stepNpcMoves(gestures, herd.pods, npc.position, 1, 0.1);
    expect(Math.abs(poseAt(gestures, npc, 2).roll)).toBeGreaterThan(1);
  });

  it('makes each species do what it is known for', () => {
    expect(near('sperm').least).toBeLessThan(-0.8);
    expect(near('orca').most).toBeGreaterThan(0.8);
  });
});
