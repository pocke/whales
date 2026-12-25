import { describe, expect, it } from 'vitest';
import { individualOf } from '../whale/individual';
import { createHerd, type Npc, type Pod } from './herd';
import { createSleep, startSleep, wake } from './sleep';
import { gatherSleepers } from './sleepCompany';
import { createWorld } from './world';

const npcAt = (seed: number, x: number, z: number): Npc => ({
  id: seed,
  individual: individualOf('orca', seed),
  behavior: { kind: 'swim' },
  position: { x, y: 100, z },
  yaw: Math.PI,
  pitch: 0,
  roll: 0,
  yawRate: 0,
  speed: 8,
  drift: { x: 0, y: 0, z: 0 },
  evade: { x: 0, y: 0, z: 0 },
  climb: 0,
  slot: { x: 0, y: 0, z: 0 },
  swimPhase: 0,
  swimStrength: 1,
  opacity: 1,
  nextSpout: 0,
  lastSpout: 0,
  answering: false,
});

function scene(...whales: Npc[]) {
  const herd = createHerd(1);
  const pod = { species: 'orca', position: { x: 0, y: 100, z: 0 }, yaw: Math.PI, course: Math.PI, whales } as Pod;
  herd.pods.push(pod);
  const world = createWorld();
  world.whale.position = { x: 0, y: 100, z: 0 };
  const sleep = createSleep();
  startSleep(sleep, world.clock, 8);
  const player = individualOf('orca', 1);
  const run = (seconds: number, seen: () => void = () => {}) => {
    for (let i = 0; i < seconds * 30; i++) {
      gatherSleepers(sleep, herd, world, player, () => -200, 1 / 30);
      seen();
    }
  };
  return { herd, pod, world, sleep, run };
}

describe('gatherSleepers', () => {
  it('chooses the nearby whales of the same species once, and gives them places', () => {
    const near = npcAt(2, 20, 30);
    const far = npcAt(3, 500, 0);
    const { sleep, run } = scene(near, far);
    run(1);
    far.position.x = 10;
    run(1);
    expect([...sleep.company!.keys()]).toEqual([near.individual]);
    expect(sleep.company!.get(near.individual)).toBe(1);
  });

  it('swims them to their places no faster than a whale swims', () => {
    const whale = npcAt(2, 40, 30);
    const { world, run } = scene(whale);
    let last = { ...whale.position };
    let fastest = 0;
    run(14, () => {
      fastest = Math.max(fastest, Math.hypot(whale.position.x - last.x, whale.position.z - last.z) * 30);
      last = { ...whale.position };
    });
    expect(fastest).toBeLessThanOrEqual(12.01);
    const { length } = individualOf('orca', 1);
    expect(Math.abs(whale.position.x - world.whale.position.x)).toBeLessThan(1);
    expect(whale.position.z - world.whale.position.z).toBeCloseTo(0.9 * length, 0);
    expect(Math.cos(whale.yaw)).toBeCloseTo(1, 2);
  });

  it('takes the centre of the pod along, so that they swim on from there', () => {
    const whale = npcAt(2, 20, 30);
    const { pod, run } = scene(whale);
    run(10);
    expect(pod.position).toEqual(whale.position);
    expect(Math.cos(pod.course)).toBeCloseTo(1, 6);
  });

  it('holds back their spouts while asleep', () => {
    const whale = npcAt(2, 20, 30);
    const { herd, run } = scene(whale);
    run(1);
    expect(whale.nextSpout).toBeGreaterThan(herd.time);
  });

  it('lets them go from where they are as soon as the player wakes', () => {
    const whale = npcAt(2, 40, 30);
    const { sleep, world, run } = scene(whale);
    run(2);
    wake(sleep, world.clock);
    const left = { ...whale.position };
    run(1);
    expect(whale.position).toEqual(left);
  });
});
