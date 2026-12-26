import { describe, expect, it } from 'vitest';
import { createAbilities, useAbility } from './ability';
import { createSeaMoves } from './seaGestures';
import { createPilot, stepDivePilot } from './autopilot';
import { applyPlayerInput } from './input';
import { createCamera, stepCamera } from './camera';
import { addCloud } from './clouds';
import { createHerd, createSurroundings } from './herd';
import { createGestures, PLAYER_BODY } from './gesture';
import { CRUISE_SPEED, NO_CONTROLS } from './flight';
import { createStartControl, relocate } from './startPlace';
import { createTerrain, type Terrain } from './terrain';
import { findSeaStart, findStart, placeAt } from './terrainStart';
import { createWaterStage, stepWaterStage } from './waterStage';
import { createWorld, stepWorld } from './world';

const SEEDS = Array.from({ length: 120 }, (_, i) => i + 1);
const BLUE_LENGTH = 27;

const flat = (height: (x: number, z: number) => number): Terrain => ({ seed: 0, height, moisture: () => 0 });

const storageWith = (saved: Record<string, string> = {}) => {
  const items = new Map(Object.entries(saved));
  const storage = { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) };
  return () => storage;
};

/** クジラを 1 分間、何も操作せずに泳がせる */
function drift(terrain: Terrain) {
  const world = createWorld();
  world.whale.bodyLength = BLUE_LENGTH;
  placeAt(world, findSeaStart(terrain)!);
  const heights: number[] = [];
  for (let i = 0; i < 600; i++) {
    stepWorld(world, NO_CONTROLS, 0.1, terrain.height);
    const { x, y, z } = world.whale.position;
    heights.push(y);
    expect(y - terrain.height(x + world.origin.x, z + world.origin.z)).toBeGreaterThan(5);
  }
  return heights;
}

describe('海の中から始める場所', () => {
  it('どの地形でも、水面と海底から離れた、海底の景色が見える深さになる', () => {
    for (const seed of SEEDS) {
      const terrain = createTerrain(seed);
      const start = findSeaStart(terrain)!;
      expect(start, `seed ${seed}`).not.toBeNull();
      const bed = terrain.height(start.x, start.z);
      expect(bed).toBeLessThanOrEqual(-28);
      expect(bed).toBeGreaterThanOrEqual(-48);
      expect(start.altitude).toBeLessThanOrEqual(-10);
      expect(start.altitude - bed).toBeGreaterThanOrEqual(12);
      for (let d = 0; d <= 800; d += 40) {
        expect(terrain.height(start.x + Math.cos(start.yaw) * d, start.z + Math.sin(start.yaw) * d)).toBeLessThanOrEqual(-24);
      }
    }
  });

  it('同じ地形なら同じ場所になる', () => {
    expect(findSeaStart(createTerrain(3))).toEqual(findSeaStart(createTerrain(3)));
  });

  it('放っておいても、シロナガスが水面に出たり海底に触れたりしない', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const heights = drift(createTerrain(seed));
      expect(Math.max(...heights), `seed ${seed}`).toBeLessThan(-6);
    }
  });

  it('タイトル画面で 10 分泳がせても、海の中にとどまる', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const terrain = createTerrain(seed);
      const world = createWorld();
      world.whale.bodyLength = BLUE_LENGTH;
      placeAt(world, findSeaStart(terrain)!);
      const pilot = createPilot(world.whale);
      const camera = createCamera(world.whale);
      let highest = -Infinity;
      let closest = Infinity;
      for (let i = 0; i < 6000; i++) {
        const input = stepDivePilot(pilot, world, terrain.height, 0.1);
        applyPlayerInput(world.whale, camera, input);
        stepWorld(world, input, 0.1, terrain.height);
        const { x, y, z } = world.whale.position;
        highest = Math.max(highest, y);
        closest = Math.min(closest, y - terrain.height(x + world.origin.x, z + world.origin.z));
      }
      expect(highest, `seed ${seed}`).toBeLessThan(-6);
      expect(closest, `seed ${seed}`).toBeGreaterThan(5);
    }
  });

  it('近くに海が無ければ、遠くまで探す', () => {
    const start = findSeaStart(flat((x) => (x > 25_000 ? -35 : 100)))!;
    expect(start.x).toBeGreaterThan(25_000);
  });

  it('深さの合う海が無ければ、見つからない', () => {
    expect(findSeaStart(flat(() => 100))).toBeNull();
  });
});

describe('選んだ場所', () => {
  const terrain = createTerrain(1);

  it('何も選んでいなければ空', () => {
    const control = createStartControl(storageWith(), terrain);
    expect(control.place).toBe('sky');
    expect(control.start()).toEqual(findStart(terrain));
  });

  it('選んだ場所を覚える', () => {
    const storage = storageWith();
    createStartControl(storage, terrain).choose('sea');
    const control = createStartControl(storage, terrain);
    expect(control.place).toBe('sea');
    expect(control.start()).toEqual(findSeaStart(terrain));
  });

  it('壊れた値は空にする', () => {
    expect(createStartControl(storageWith({ 'whales.startPlace': 'moon' }), terrain).place).toBe('sky');
  });

  it('保存できない環境でも選べる', () => {
    const control = createStartControl(() => {
      throw new Error('denied');
    }, terrain);
    control.choose('sea');
    expect(control.place).toBe('sea');
  });

  it('海が見つからなければ、空から始める', () => {
    const land = flat(() => 100);
    const control = createStartControl(storageWith(), land);
    control.choose('sea');
    expect(control.start()).toEqual(findStart(land));
  });

  it('選択画面で場所を変えて閉じると、新しい場所へ移る', () => {
    const control = createStartControl(storageWith(), terrain);
    control.choose('sea');
    control.settle();
    expect(control.take(false)).toEqual(findSeaStart(terrain));
    expect(control.take(false)).toBeNull();
  });

  it('変えていなければ、今の場所のまま', () => {
    const control = createStartControl(storageWith(), terrain);
    control.choose('sea');
    control.choose('sky');
    control.settle();
    expect(control.take(false)).toBeNull();
  });

  it('移った後で元の場所に戻すと、もう一度移る', () => {
    const control = createStartControl(storageWith(), terrain);
    control.choose('sea');
    control.settle();
    control.take(false);
    control.choose('sky');
    control.settle();
    expect(control.take(false)).toEqual(findStart(terrain));
  });

  it('画風の切り替えの途中は、終わるまで移らない', () => {
    const control = createStartControl(storageWith(), terrain);
    control.choose('sea');
    control.settle();
    expect(control.take(true)).toBeNull();
    expect(control.take(false)).not.toBeNull();
  });

  it('移るのを待っている間に選択画面を開いて閉じただけでは、取り消さない', () => {
    const control = createStartControl(storageWith(), terrain);
    control.choose('sea');
    control.settle();
    control.settle();
    expect(control.take(false)).not.toBeNull();
  });

  it('移る前に元の場所を選び直したら、移らない', () => {
    const control = createStartControl(storageWith(), terrain);
    control.choose('sea');
    control.settle();
    control.choose('sky');
    control.settle();
    expect(control.take(false)).toBeNull();
  });

  it('泳いで着いた場所からは、もう一方を選ぶだけで移る。覚えた場所は変えない', () => {
    const storage = storageWith();
    const control = createStartControl(storage, terrain);
    control.visit('sea');
    expect(control.place).toBe('sea');
    expect(createStartControl(storage, terrain).place).toBe('sky');
    control.choose('sky');
    control.settle();
    expect(control.take(false)).toEqual(findStart(terrain));
  });

  it('移るのを待っている間は、今いる場所で上書きしない', () => {
    const control = createStartControl(storageWith(), terrain);
    control.choose('sea');
    control.settle();
    control.visit('sky');
    expect(control.place).toBe('sea');
    expect(control.take(false)).toEqual(findSeaStart(terrain));
  });
});

describe('場所を移る', () => {
  const terrain = createTerrain(1);

  it.each(['sky', 'sea'] as const)('%s から反対の場所へ移っても、水の音としぶきは出ない', (from) => {
    const world = createWorld();
    const water = createWaterStage(terrain.height);
    const herd = createHerd(1);
    const camera = createCamera(world.whale);
    const starts = { sky: findStart(terrain), sea: findSeaStart(terrain)! };
    const step = () => stepWaterStage(water, world, herd, 14, 0.1, null, createGestures());
    placeAt(world, starts[from]);
    expect(step()).toEqual([]);
    world.whale.speed = 28;
    world.whale.pitch = 0.5;
    world.whale.tempo = 1.45;

    relocate(world, camera, water, createAbilities(1), starts[from === 'sky' ? 'sea' : 'sky']);

    expect(step()).toEqual([]);
    expect(world.whale.pitch).toBe(0);
    expect(world.whale.speed).toBe(CRUISE_SPEED);
    expect(world.whale.tempo).toBe(1.45);
    stepCamera(camera, world.whale, { freeLook: false, title: false }, 0.001, () => -Infinity);
    expect(Math.hypot(camera.position.x - world.whale.position.x, camera.position.z - world.whale.position.z)).toBeLessThan(60);
  });

  it('尾を上げている途中で移っても、元の場所へ引き戻されない', () => {
    const world = createWorld();
    const water = createWaterStage(terrain.height);
    const herd = createHerd(1);
    const abilities = createAbilities(1);
    const sea = findSeaStart(terrain)!;
    placeAt(world, { ...sea, altitude: -0.5 });
    const step = (climb: number) => {
      herd.time += 0.1;
      stepWaterStage(water, world, herd, 14, 0.1, { ...NO_CONTROLS, climb }, abilities.gestures);
    };
    for (let i = 0; i < 40 && !water.moves.held; i++) step(i < 10 ? 0 : -1);
    expect(water.moves.held?.kind).toBe('fluke');

    const sky = findStart(terrain);
    relocate(world, createCamera(world.whale), water, abilities, sky);
    // 下の操作の受け付けや、雲の中にいたかも持ち越さない
    expect(water.moves).toEqual(createSeaMoves());
    step(0);

    expect(world.origin.x + world.whale.position.x).toBeCloseTo(sky.x);
    expect(world.origin.z + world.whale.position.z).toBeCloseTo(sky.z);
    expect(world.whale.position.y).toBeCloseTo(sky.altitude);
    expect(abilities.gestures.has(PLAYER_BODY)).toBe(false);
  });

  it('シロナガスが雲を飲み込んでいる途中で移ったら、やりかけを捨てる', () => {
    const world = createWorld();
    const abilities = createAbilities(1);
    const around = createSurroundings(25, 'blue');
    Object.assign(around.player, { x: 100, y: 800, z: -200, yaw: 0, speed: 14 });
    addCloud(world.clouds, { x: 160, z: -200, base: 760, puffs: [{ x: 0, y: 800, z: 0, radius: 50 }] });
    useAbility(abilities, { world, herd: createHerd(1), around, sky: undefined, tusk: 0 });
    expect(abilities.tasks.length).toBeGreaterThan(0);

    relocate(world, createCamera(world.whale), createWaterStage(terrain.height), abilities, findStart(terrain));

    expect(abilities.tasks).toEqual([]);
    expect(abilities.gestures.has(PLAYER_BODY)).toBe(false);
  });
});
