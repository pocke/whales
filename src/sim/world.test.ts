import { describe, expect, it } from 'vitest';
import { createCamera, stepCamera } from './camera';
import { addCloud, cloudSpaceOffset } from './clouds';
import { NO_CONTROLS } from './flight';
import { createHerd, type Herd } from './herd';
import { summonAurora, touchSea } from './nightSky';
import { SEA_LEVEL } from './terrain';
import { applyWeatherOptions, cloudDensityAt, createWorld, REBASE_DISTANCE, refreshWeather, stepWorld, wakeHerd } from './world';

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

describe('wakes of the other whales', () => {
  const herdAt = (...positions: [x: number, altitude: number][]): Herd => {
    const herd = createHerd(1);
    const whales = positions.map(([x, altitude]) => ({ position: { x, y: SEA_LEVEL + altitude, z: 0 }, opacity: 1 }));
    herd.pods = [{ whales } as unknown as Herd['pods'][number]];
    return herd;
  };
  const sea = () => SEA_LEVEL - 50;

  it('lights the sea where a whale of a pod skims it', () => {
    const world = createWorld();
    wakeHerd(world, herdAt([100, 10]), sea);
    expect(world.sky.trail).toMatchObject([{ x: 100, z: 0, strength: 1 }]);
  });

  it('leaves no wake high up, over land or far from the player', () => {
    const world = createWorld();
    wakeHerd(world, herdAt([100, 200], [5000, 10]), sea);
    wakeHerd(world, herdAt([100, 10]), () => SEA_LEVEL + 3);
    expect(world.sky.trail).toEqual([]);
  });

  it('leaves no wake while swimming deep under the sea', () => {
    const world = createWorld();
    wakeHerd(world, herdAt([100, -40]), sea);
    expect(world.sky.trail).toEqual([]);
    wakeHerd(world, herdAt([100, -3]), sea);
    expect(world.sky.trail).toMatchObject([{ strength: 1 }]);
  });

  it('does not push out the wake of the player', () => {
    const world = createWorld();
    for (let i = 0; i < 20; i++) touchSea(world.sky, -100 - i * 30, 0, 1);
    const own = world.sky.trail.map((point) => point.x);
    for (let i = 0; i < 40; i++) wakeHerd(world, herdAt([i * 10 - 200, 10]), sea);
    expect(world.sky.trail.map((point) => point.x)).toEqual(expect.arrayContaining(own));
    expect(world.sky.trail.length).toBeLessThanOrEqual(32);
  });
});
