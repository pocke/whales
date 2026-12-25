import { describe, expect, it, vi } from 'vitest';
import type { SpeciesId } from '../whale/species';
import { createAbilities, stepAbility, useAbility, type AbilityContext } from './ability';
import { addCloud, cloudsNear, setCloudAmount, WIND } from './clouds';
import { PLAYER_BODY, poseAt } from './gesture';
import { createHerd, createSurroundings, stepHerd } from './herd';
import { createWorld } from './world';

const DT = 1 / 20;

function scene(species: SpeciesId, hour = 12) {
  const world = createWorld();
  world.clock.hour = hour;
  setCloudAmount(world.clouds, 0);
  const herd = createHerd(1);
  herd.nextSpawn = Infinity;
  const around = createSurroundings(20, species);
  stepHerd(herd, around, DT, () => 0);
  herd.pods = [];
  Object.assign(around.player, { x: 100, y: 800, z: -200, yaw: 0, speed: 14 });
  const context: AbilityContext = { world, herd, around, sky: undefined, tusk: 1 };
  return { context, world, herd, around, abilities: createAbilities(1) };
}

type Scene = ReturnType<typeof scene>;

function run({ abilities, context, herd }: Scene, seconds: number, each = () => {}) {
  for (let i = 0; i < seconds / DT; i++) {
    herd.time += DT;
    context.world.clock.weatherSeconds += DT;
    stepAbility(abilities, context, DT);
    each();
  }
}

/** 世界座標の (x, z) に雲を足す */
function cloudAt({ world }: Scene, x: number, y: number, z: number) {
  const t = world.clock.weatherSeconds;
  return addCloud(world.clouds, {
    x: x - WIND.x * t,
    z: z - WIND.z * t,
    base: y - 40,
    puffs: [{ x: 0, y, z: 0, radius: 50 }],
  });
}

const allClouds = ({ world }: Scene) => cloudsNear(world.clouds, 0, 0, 5000).map(({ cloud }) => cloud);

describe('the blue whale', () => {
  it('swallows a cloud ahead of its mouth, and lets it out again as thin clouds', () => {
    const s = scene('blue');
    const id = cloudAt(s, 160, 800, -200);
    expect(useAbility(s.abilities, s.context)).toBe(true);
    let open = 0;
    run(s, 5, () => (open = Math.max(open, s.abilities.mouth)));
    expect(open).toBeGreaterThan(0.9);
    expect(allClouds(s).map((c) => c.id)).not.toContain(id);
    run(s, 10);
    expect(s.abilities.mouth).toBe(0);
    const breath = allClouds(s);
    expect(breath.length).toBeGreaterThan(0);
    for (const cloud of breath) for (const puff of cloud.puffs) expect(puff.radius).toBeLessThan(20);
  });

  it('only opens its mouth where there is no cloud', () => {
    const s = scene('blue');
    useAbility(s.abilities, s.context);
    let open = 0;
    run(s, 15, () => (open = Math.max(open, s.abilities.mouth)));
    expect(open).toBeGreaterThan(0.9);
    expect(allClouds(s)).toEqual([]);
  });

  it('cannot use it again until it is over', () => {
    const s = scene('blue');
    useAbility(s.abilities, s.context);
    run(s, 1);
    expect(useAbility(s.abilities, s.context)).toBe(false);
    run(s, 12);
    expect(useAbility(s.abilities, s.context)).toBe(true);
  });
});

describe('a special move', () => {
  it('leaves a cloud behind the mouth alone', () => {
    const s = scene('blue');
    const id = cloudAt(s, 40, 800, -200);
    useAbility(s.abilities, s.context);
    run(s, 6);
    expect(allClouds(s).map((c) => c.id)).toContain(id);
  });

  it('is dropped when the player changes into another whale', () => {
    const s = scene('blue');
    cloudAt(s, 160, 800, -200);
    useAbility(s.abilities, s.context);
    run(s, 1.5);
    s.around.player.species = 'orca';
    run(s, 10);
    expect(s.abilities.mouth).toBe(0);
    expect(allClouds(s)).toEqual([]);
    s.around.player.species = 'humpback';
    useAbility(s.abilities, s.context);
    s.around.player.species = 'sperm';
    expect(useAbility(s.abilities, s.context)).toBe(true);
    expect(poseAt(s.abilities.gestures, PLAYER_BODY, s.herd.time + 1).roll).toBe(0);
  });
});

describe('the humpback', () => {
  it('spirals and leaves a ring of clouds ahead, keeping only a few rings', () => {
    const s = scene('humpback');
    useAbility(s.abilities, s.context);
    run(s, 1.5);
    expect(Math.abs(poseAt(s.abilities.gestures, PLAYER_BODY, s.herd.time).roll)).toBeGreaterThan(0.3);
    run(s, 8);
    const [ring] = allClouds(s);
    expect(ring.x + WIND.x * s.world.clock.weatherSeconds).toBeGreaterThan(s.around.player.x);
    const middle = ring.puffs.reduce((sum, p) => sum + p.y, 0) / ring.puffs.length;
    for (const p of ring.puffs) expect(Math.hypot(p.z, p.y - middle)).toBeCloseTo(45, 0);
    // 雲は風で流れるので、泡も一緒に流れる
    const drifted = () =>
      s.abilities.motes
        .filter((m) => m.size > 4 && s.herd.time - m.born < m.life)
        .map((m) => m.from.x + ((m.to.x - m.from.x) * (s.herd.time - m.born)) / m.life - ring.x - WIND.x * s.world.clock.weatherSeconds);
    run(s, 3);
    for (const offset of drifted()) expect(Math.abs(offset)).toBeLessThan(1);
    // 雲だけだと輪の形が読めないので、泡の粒も輪に沿って並ぶ
    expect(drifted().length).toBeGreaterThan(30);
    for (let i = 0; i < 5; i++) {
      useAbility(s.abilities, s.context);
      run(s, 10);
    }
    expect(allClouds(s).length).toBeLessThanOrEqual(3);
  });
});

describe('the bubble ring while the clock is stopped', () => {
  it('still drifts with its cloud, which the wind keeps moving', () => {
    const s = scene('humpback');
    s.world.clock.speed = 0;
    useAbility(s.abilities, s.context);
    run(s, 16);
    const [ring] = allClouds(s);
    const x = ring.x + WIND.x * s.world.clock.weatherSeconds;
    for (const { born, life, from, to, size } of s.abilities.motes) {
      const age = (s.herd.time - born) / life;
      if (size > 4 && age < 1) expect(Math.abs(from.x + (to.x - from.x) * age - x)).toBeLessThan(1);
    }
  });
});

describe('the sperm whale', () => {
  it('sends a wave forward which travels and then fades', () => {
    const s = scene('sperm');
    useAbility(s.abilities, s.context);
    const { echo } = s.abilities;
    expect(echo.direction.x).toBeCloseTo(1);
    run(s, 0.5);
    const early = echo.radius;
    run(s, 1);
    expect(echo.radius).toBeGreaterThan(early + 300);
    expect(echo.strength).toBeGreaterThan(0.5);
    run(s, 8);
    expect(echo.strength).toBe(0);
  });
});

describe('the narwhal', () => {
  const sky = () => ({ summonAurora: vi.fn(), summonShootingStar: vi.fn() });

  it('calls the lights of the sky at night', () => {
    const s = scene('narwhal', 23);
    s.context.sky = sky();
    useAbility(s.abilities, s.context);
    run(s, 1);
    expect(s.abilities.glow).toBeGreaterThan(0.5);
    expect(s.context.sky.summonAurora).toHaveBeenCalledWith({ x: 1, z: 0 }, 1);
    expect(s.context.sky.summonShootingStar).toHaveBeenCalledOnce();
  });

  it.each([
    ['tip of a level tusk', 1, 0, 4.75, 0],
    ['head without a tusk', 0, 0, 2.5, 0],
    ['tip of a raised tusk', 1, 0.5, 4.75 * Math.cos(0.5), 4.75 * Math.sin(0.5)],
  ])('sends the light from the %s', (_, tusk, pitch, ahead, up) => {
    const s = scene('narwhal');
    Object.assign(s.around.player, { length: 5, pitch });
    s.context.tusk = tusk;
    useAbility(s.abilities, s.context);
    run(s, 0.5);
    const [spark] = s.abilities.motes.filter((m) => m.kind === 'spark' && s.herd.time - m.born < m.life);
    expect(spark.from.x - s.around.player.x).toBeCloseTo(ahead, 1);
    expect(spark.from.y - s.around.player.y).toBeCloseTo(up, 1);
  });

  it('lets grains of light flow from its tusk by day', () => {
    const s = scene('narwhal', 12);
    s.context.sky = sky();
    useAbility(s.abilities, s.context);
    run(s, 1);
    expect(s.abilities.motes.filter((m) => m.kind === 'spark' && s.herd.time - m.born < m.life).length).toBeGreaterThan(5);
    expect(s.context.sky.summonAurora).not.toHaveBeenCalled();
    run(s, 8);
    expect(s.abilities.glow).toBe(0);
  });
});

describe('the orca', () => {
  it('twists together with its pod, one after another', () => {
    const s = scene('orca');
    for (let seed = 1; !s.herd.pods.some((p) => p.species === 'orca' && p.whales.length >= 3); seed++) {
      const other = createHerd(seed);
      stepHerd(other, s.around, DT, () => 0);
      s.herd.pods = other.pods.filter((p) => p.species === 'orca').slice(0, 1);
    }
    const [pod] = s.herd.pods;
    pod.company = { slot: { x: 0, y: 0, z: 0 }, strayed: 0 };
    useAbility(s.abilities, s.context);
    const bodies = [PLAYER_BODY, ...pod.whales];
    const started = bodies.map(() => Infinity);
    run(s, 8, () =>
      bodies.forEach((body, i) => {
        if (Math.abs(poseAt(s.abilities.gestures, body, s.herd.time).roll) > 0.3) started[i] = Math.min(started[i], s.herd.time);
      }),
    );
    for (let i = 1; i < started.length; i++) expect(started[i]).toBeGreaterThan(started[i - 1] + 0.1);
  });

  it('does not let a whale jump back when it is used again and again', () => {
    const s = scene('orca');
    for (let seed = 1; !s.herd.pods.some((p) => p.species === 'orca' && p.whales.length >= 3); seed++) {
      const other = createHerd(seed);
      stepHerd(other, s.around, DT, () => 0);
      s.herd.pods = other.pods.filter((p) => p.species === 'orca').slice(0, 1);
    }
    const [pod] = s.herd.pods;
    pod.company = { slot: { x: 0, y: 0, z: 0 }, strayed: 0 };
    pod.whales = Array.from({ length: 8 }, () => ({ ...pod.whales[0] }));
    const rolls = pod.whales.map(() => 0);
    run(s, 16, () => {
      useAbility(s.abilities, s.context);
      pod.whales.forEach((whale, i) => {
        const { roll } = poseAt(s.abilities.gestures, whale, s.herd.time);
        expect(Math.abs(Math.atan2(Math.sin(roll - rolls[i]), Math.cos(roll - rolls[i])))).toBeLessThan(0.4);
        rolls[i] = roll;
      });
    });
  });

  it('twists alone without a pod', () => {
    const s = scene('orca');
    expect(useAbility(s.abilities, s.context)).toBe(true);
    run(s, 1);
    expect(Math.abs(poseAt(s.abilities.gestures, PLAYER_BODY, s.herd.time).roll)).toBeGreaterThan(0.3);
  });
});
