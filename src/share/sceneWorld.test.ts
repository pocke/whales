import { describe, expect, it } from 'vitest';
import { FLOOR_CLEARANCE } from '../sim/flight';
import type { Terrain } from '../sim/terrain';
import { placeAt } from '../sim/terrainStart';
import { createWorld } from '../sim/world';
import { decodeScene, encodeScene } from './scene';
import { sceneOf, sceneStart } from './sceneWorld';

const terrain = (height: number) => ({ height: () => height }) as unknown as Terrain;

describe('a shared scene', () => {
  it('starts where it was shared, even far from the origin and under the sea', () => {
    const world = createWorld();
    world.origin = { x: 40_000, z: -8000 };
    world.whale.position = { x: 12, y: -40, z: 34 };
    world.whale.yaw = 1;
    const scene = sceneOf(world, 5, 'watercolor', { species: 'orca', seed: 3 });
    const opened = createWorld();
    placeAt(opened, sceneStart(decodeScene(encodeScene(scene))!, terrain(-200)));
    expect(opened.origin.x + opened.whale.position.x).toBe(40_012);
    expect(opened.origin.z + opened.whale.position.z).toBe(-7966);
    expect(opened.whale.position.y).toBe(-40);
    expect(opened.whale.yaw).toBeCloseTo(1, 1);
  });

  it('keeps a depth just above the sea bed', () => {
    const scene = sceneOf(createWorld(), 1, 'lowPoly', { species: 'orca', seed: 1 });
    expect(sceneStart({ ...scene, y: -5 }, terrain(-10)).altitude).toBe(-5);
  });

  it('comes up above the ground when the address puts it inside', () => {
    const scene = sceneOf(createWorld(), 1, 'lowPoly', { species: 'blue', seed: 1 });
    expect(sceneStart(scene, terrain(500)).altitude).toBe(500 + FLOOR_CLEARANCE);
  });
});
