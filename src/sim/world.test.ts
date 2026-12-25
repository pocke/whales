import { describe, expect, it } from 'vitest';
import { createCamera, stepCamera } from './camera';
import { cloudsAround } from './clouds';
import { NO_CONTROLS } from './flight';
import { createWorld, REBASE_DISTANCE, stepWorld } from './world';
import { shiftCamera } from './camera';

describe('floating origin', () => {
  it('keeps world positions and the camera offset when the origin moves', () => {
    const world = createWorld();
    const whale = world.whale;
    whale.position.x = REBASE_DISTANCE - 0.1;
    const camera = createCamera(whale);
    stepCamera(camera, whale, { freeLook: false, title: false }, 1 / 60, () => 0);
    const offset = camera.position.x - whale.position.x;
    const worldX = whale.position.x + world.origin.x;

    const shift = stepWorld(world, NO_CONTROLS, 0.05, () => 0);
    expect(shift).not.toBeNull();
    shiftCamera(camera, shift!);

    expect(Math.abs(whale.position.x)).toBeLessThan(REBASE_DISTANCE / 2);
    expect(whale.position.x + world.origin.x).toBeCloseTo(worldX + whale.speed * 0.05, 1);
    expect(camera.position.x - (whale.position.x - whale.speed * 0.05)).toBeCloseTo(offset, 1);
  });

  it('does not move the origin near the center', () => {
    expect(stepWorld(createWorld(), NO_CONTROLS, 0.05, () => 0)).toBeNull();
  });

  it('passes world coordinates to the floor function', () => {
    const world = createWorld();
    world.origin.x = 4096;
    const seen: number[] = [];
    stepWorld(world, NO_CONTROLS, 0.05, (x) => (seen.push(x), 0));
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(4096);
  });
});

describe('placeholder clouds', () => {
  it('are the same puffs for the same place, from any nearby viewpoint', () => {
    const key = (c: { x: number; y: number; z: number }) => `${c.x},${c.y},${c.z}`;
    const a = cloudsAround(100_000, 200_000, 3000);
    const b = new Set(cloudsAround(100_500, 200_000, 3000).map(key));
    expect(a.length).toBeGreaterThan(20);
    expect(a.filter((c) => b.has(key(c))).length).toBeGreaterThan(a.length * 0.7);
  });
});
