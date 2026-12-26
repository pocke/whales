import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { orientBody } from '../render/orientation';
import { headSwell } from '../whale/headSwell';
import { anchorOf, individualOf } from '../whale/individual';
import { SPECIES, type SpeciesId } from '../whale/species';
import { createHerd, createSurroundings, stepHerd, type Npc } from './herd';
import { createSpoutPool, emitSpout, MIN_SPOUT_INTERVAL, SPOUT_LIFE, stepSpouts } from './spouts';

const npc = (species: SpeciesId, yaw: number, pitch: number, roll: number): Npc => ({
  id: 1,
  individual: individualOf(species, 3),
  behavior: { kind: 'swim' },
  position: { x: 100, y: 200, z: -50 },
  yaw,
  pitch,
  roll,
  yawRate: 0,
  speed: 5,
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

describe('emitSpout', () => {
  it('records how far the enlarged picture book head pushes the blowhole out', () => {
    const whale = npc('humpback', 0, 0, 0);
    const pool = createSpoutPool();
    emitSpout(pool, whale, 12);
    const spout = pool.find((s) => s.start === 12)!;
    const variant = SPECIES.humpback.variants.find((v) => v.id === whale.individual.variant)!;
    const [x, y] = anchorOf(whale.individual, variant.blowhole.position);
    const swell = headSwell(x / (variant.length * whale.individual.scale));
    expect(swell).toBeGreaterThan(1.1);
    expect(spout.swell.y).toBeCloseTo(y * (swell - 1));
    expect(spout.swell.x).toBeCloseTo(0);
  });

  it.each(['blue', 'sperm', 'narwhal'] as const)('starts at the blowhole of a tilted %s', (species) => {
    const whale = npc(species, 2.1, 0.3, -0.4);
    const pool = createSpoutPool();
    emitSpout(pool, whale, 12);
    const spout = pool.find((s) => s.start === 12)!;

    const variant = SPECIES[species].variants.find((v) => v.id === whale.individual.variant)!;
    const body = new THREE.Object3D();
    orientBody(body, whale.yaw, whale.pitch, whale.roll);
    const position = new THREE.Vector3(...anchorOf(whale.individual, variant.blowhole.position))
      .applyQuaternion(body.quaternion)
      .add(new THREE.Vector3(100, 200, -50));
    const direction = new THREE.Vector3(...variant.blowhole.direction).applyQuaternion(body.quaternion);
    for (const axis of ['x', 'y', 'z'] as const) {
      expect(spout.position[axis]).toBeCloseTo(position[axis], 6);
      expect(spout.direction[axis]).toBeCloseTo(direction[axis], 6);
    }
    expect(spout.species).toBe(species);
  });

  it('sends the sperm whale blow forward and to the left', () => {
    const pool = createSpoutPool();
    emitSpout(pool, npc('sperm', 0, 0, 0), 1);
    const { direction } = pool.find((s) => s.start === 1)!;
    expect(direction.x).toBeGreaterThan(0.4);
    expect(direction.z).toBeLessThan(-0.1);
  });
});

describe('herd spouts', () => {
  const run = (seconds: number) => {
    const herd = createHerd(2);
    const around = createSurroundings(14);
    const times = new Map<number, number[]>();
    const podOf = new Map<number, number>();
    for (let i = 0; i < seconds * 20; i++) {
      around.player.x += 0.7;
      around.view.x += 0.7;
      stepHerd(herd, around, 1 / 20, () => 0);
      herd.pods.forEach((pod) => {
        for (const whale of pod.whales) {
          podOf.set(whale.id, pod.whales[0].id);
          const list = times.get(whale.id) ?? [];
          if (whale.lastSpout > 0 && whale.lastSpout !== list.at(-1)) list.push(whale.lastSpout);
          times.set(whale.id, list);
        }
      });
    }
    return { herd, times, podOf };
  };

  it('spouts now and then at irregular intervals', () => {
    const { times } = run(600);
    const intervals = [...times.values()].flatMap((list) => list.slice(1).map((t, i) => t - list[i]));
    expect(intervals.length).toBeGreaterThan(100);
    expect(Math.min(...intervals)).toBeGreaterThanOrEqual(MIN_SPOUT_INTERVAL);
    expect(Math.max(...intervals) - Math.min(...intervals)).toBeGreaterThan(20);
  });

  it('often has a pod mate follow a little later', () => {
    const { times, podOf } = run(600);
    const all = [...times].flatMap(([id, list]) => list.map((t) => ({ id, t })));
    const followed = all.filter((a) =>
      all.some((b) => b.id !== a.id && podOf.get(a.id) === podOf.get(b.id) && b.t - a.t > 0.5 && b.t - a.t < 4.5),
    );
    expect(followed.length / all.length).toBeGreaterThan(0.2);
  });

  it('has slots to spare, so that a blow is not overwritten while it is visible', () => {
    const { herd } = run(60);
    const alive = herd.spouts.filter((s) => herd.time - s.start < SPOUT_LIFE);
    expect(alive.length).toBeLessThan(herd.spouts.length);
  });
});

describe('stepSpouts under the sea', () => {
  it('holds the blow until the whale is back at the surface', () => {
    const pool = createSpoutPool();
    const whale = npc('humpback', 0, 0, 0);
    whale.position.y = -10;
    stepSpouts(pool, [whale], 100, () => 0.5);
    expect(pool.every((spout) => spout.start < 0)).toBe(true);
    whale.position.y = 1;
    stepSpouts(pool, [whale], 101, () => 0.5);
    expect(pool.some((spout) => spout.start === 101)).toBe(true);
  });
});
