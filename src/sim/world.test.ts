import { describe, expect, it } from 'vitest';
import { createCamera, stepCamera } from './camera';
import { addCloud, cloudSpaceOffset } from './clouds';
import { NO_CONTROLS } from './flight';
import { summonAurora } from './nightSky';
import { applyWeatherOptions, cloudDensityAt, createWorld, REBASE_DISTANCE, refreshWeather, stepWorld } from './world';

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

describe('clouds around the whale', () => {
  it('keeps the same density at a world position across an origin move', () => {
    const world = createWorld();
    world.clouds.amount = 0;
    const offset = cloudSpaceOffset(world.origin, world.clock.weatherSeconds);
    addCloud(world.clouds, {
      x: REBASE_DISTANCE + offset.x,
      z: offset.z,
      base: 40,
      puffs: [{ x: 0, y: 120, z: 0, radius: 300 }],
    });
    world.whale.position.x = REBASE_DISTANCE - 0.1;
    expect(cloudDensityAt(world, world.whale.position)).toBeCloseTo(1, 6);
    stepWorld(world, NO_CONTROLS, 0.05, () => 0);
    expect(world.origin.x).toBe(REBASE_DISTANCE);
    expect(cloudDensityAt(world, world.whale.position)).toBeCloseTo(1, 6);
  });
});

describe('weather and night sky', () => {
  it('gathers clouds when the weather turns to rain', () => {
    const world = createWorld();
    world.weather.override = 'rain';
    stepWorld(world, NO_CONTROLS, 0.05, () => 0);
    expect(world.clouds.amount).toBeGreaterThan(1.4);
    const revision = world.clouds.revision;
    stepWorld(world, NO_CONTROLS, 0.05, () => 0);
    expect(world.clouds.revision).toBe(revision);
  });

  it('shows the aurora above the rain clouds', () => {
    const world = createWorld();
    world.weather.override = 'rain';
    world.clock.hour = 0;
    world.clock.speed = 0;
    world.whale.position.y = 2100;
    summonAurora(world.sky, { x: 0, z: -1 }, 1);
    for (let i = 0; i < 100; i++) stepWorld(world, NO_CONTROLS, 0.05, () => 0);
    expect(world.sky.aurora).toBeGreaterThan(0.3);
  });

  it('applies the URL choices at once', () => {
    const world = createWorld();
    stepWorld(world, NO_CONTROLS, 0.05, () => 0);
    applyWeatherOptions(world, { weather: 'rainbow', aurora: true });
    refreshWeather(world);
    expect(world.weather).toMatchObject({ override: 'clear', wet: 1, rain: 0 });
    expect(world.sky.auroraAim.x).toBeCloseTo(Math.cos(world.whale.yaw));
  });

  it('leaves a glow where the whale skims the sea, but not over land or up high', () => {
    const skim = (altitude: number, ground: number) => {
      const world = createWorld();
      world.whale.position.y = altitude;
      stepWorld(world, NO_CONTROLS, 0.01, () => ground);
      return world.sky.trail.length;
    };
    expect(skim(14, 0)).toBe(1);
    expect(skim(300, 0)).toBe(0);
    expect(skim(14, 5)).toBe(0);
  });
});
