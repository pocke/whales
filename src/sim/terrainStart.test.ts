import { describe, expect, it } from 'vitest';
import { createTerrain } from './terrain';
import { FLOOR_CLEARANCE } from './flight';
import { findStart, overrideStart, placeAt } from './terrainStart';
import { createWorld, REBASE_DISTANCE } from './world';

describe('start location', () => {
  it.each([1, 2, 3, 42])('looks over sea, islands and mountains (seed %d)', (seed) => {
    const terrain = createTerrain(seed);
    const start = findStart(terrain);
    expect(start).toEqual(findStart(terrain));
    expect(terrain.height(start.x, start.z)).toBeLessThan(start.altitude - 100);
    for (let a = 0; a < 6.28; a += 0.2) {
      for (let d = 0; d <= 2000; d += 250) {
        expect(terrain.height(start.x + Math.cos(a) * d, start.z + Math.sin(a) * d)).toBeLessThan(start.altitude - 50);
      }
    }
    let water = 0;
    let land = 0;
    let peak = 0;
    for (let d = 500; d <= 12_000; d += 250) {
      for (let a = -0.6; a <= 0.6; a += 0.1) {
        const h = terrain.height(start.x + Math.cos(start.yaw + a) * d, start.z + Math.sin(start.yaw + a) * d);
        if (h < 0) water++;
        else land++;
        peak = Math.max(peak, h);
      }
    }
    expect(water / (water + land)).toBeGreaterThan(0.2);
    expect(water / (water + land)).toBeLessThan(0.8);
    expect(peak).toBeGreaterThan(800);
  });

  it('starts above the ground even where no place is open', () => {
    const plateau = { seed: 0, height: () => 1000, moisture: () => 0 };
    expect(findStart(plateau).altitude).toBeGreaterThan(1000);
  });

  it('places the whale there, facing the view, with a rebased origin', () => {
    const world = createWorld();
    placeAt(world, { x: 10_000, z: -20_000, yaw: 1.2, altitude: 300 });
    expect(world.origin.x + world.whale.position.x).toBe(10_000);
    expect(world.origin.z + world.whale.position.z).toBe(-20_000);
    expect(Math.abs(world.whale.position.x)).toBeLessThanOrEqual(REBASE_DISTANCE);
    expect(world.whale.position.y).toBe(300);
    expect([world.whale.yaw, world.whale.targetYaw]).toEqual([1.2, 1.2]);
  });
});

describe('start given in the URL', () => {
  const found = { x: 100, z: 200, yaw: 1, altitude: 420 };
  const hill = (x: number) => (x > 0 ? 900 : 0);

  it('keeps the found start when nothing is given', () => {
    expect(overrideStart(found, { at: null, yaw: null }, hill)).toEqual(found);
  });

  it('takes the position and the direction which are given', () => {
    const at = { x: -5000, y: 700, z: 30 };
    expect(overrideStart(found, { at, yaw: 2 }, hill)).toEqual({ x: -5000, z: 30, yaw: 2, altitude: 700 });
  });

  it('lifts a position under the ground above it', () => {
    const at = { x: 5000, y: 100, z: 0 };
    expect(overrideStart(found, { at, yaw: null }, hill)).toMatchObject({ yaw: 1, altitude: 900 + FLOOR_CLEARANCE });
  });
});
