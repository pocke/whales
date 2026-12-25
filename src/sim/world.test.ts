import { describe, expect, it } from 'vitest';
import { createCamera, stepCamera } from './camera';
import { CLOUD_FADE, CLOUD_REPLACE_STEP, CLOUD_VIEW_RADIUS, cloudsAround } from './clouds';
import { NO_CONTROLS } from './flight';
import { createWorld, REBASE_DISTANCE, stepWorld } from './world';

describe('floating origin', () => {
  it('keeps world positions and the camera offset when the origin moves', () => {
    const world = createWorld();
    const whale = world.whale;
    whale.position.x = REBASE_DISTANCE - 0.1;
    const camera = createCamera(whale);
    const look = () => stepCamera(camera, whale, { freeLook: false, title: false }, 1 / 60, () => 0);
    look();
    const offset = camera.position.x - whale.position.x;
    const worldX = whale.position.x + world.origin.x;

    stepWorld(world, NO_CONTROLS, 0.05, () => 0);
    look();

    expect(Math.abs(whale.position.x)).toBeLessThan(REBASE_DISTANCE / 2);
    expect(whale.position.x + world.origin.x).toBeCloseTo(worldX + whale.speed * 0.05, 1);
    expect(camera.position.x - whale.position.x).toBeCloseTo(offset, 1);
  });

  it('does not move the origin near the center', () => {
    const world = createWorld();
    stepWorld(world, NO_CONTROLS, 0.05, () => 0);
    expect(world.origin).toEqual({ x: 0, z: 0 });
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

  it('only appear or vanish farther away than they are drawn', () => {
    const key = (c: { x: number; y: number; z: number }) => `${c.x},${c.y},${c.z}`;
    let nearest = Infinity;
    for (let step = 0; step < 100; step++) {
      const from = step * CLOUD_REPLACE_STEP;
      const to = from + CLOUD_REPLACE_STEP;
      const before = cloudsAround(from, from, CLOUD_VIEW_RADIUS);
      const after = cloudsAround(to, to, CLOUD_VIEW_RADIUS);
      const kept = new Set(before.map(key));
      const next = new Set(after.map(key));
      for (const puff of [...before.filter((c) => !next.has(key(c))), ...after.filter((c) => !kept.has(key(c)))]) {
        nearest = Math.min(nearest, Math.hypot(puff.x - from, puff.z - from), Math.hypot(puff.x - to, puff.z - to));
      }
    }
    expect(nearest).toBeGreaterThan(CLOUD_FADE.end);
  });
});
