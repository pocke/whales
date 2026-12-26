import { describe, expect, it } from 'vitest';
import { applyTakeover, createPilot, createTakeover, releaseCamera, stepPilot } from './autopilot';
import { createCamera } from './camera';
import { IDLE_INPUT, applyPlayerInput } from './input';
import { wrapAngle } from './math';
import { createTerrain, SEA_LEVEL } from './terrain';
import { findStart, placeAt } from './terrainStart';
import { createWorld, stepWorld } from './world';
import { addCloud, setCloudAmount } from './clouds';

/** seconds 秒を自動で泳がせて、毎ステップの様子を返す */
function swim(seed: number, seconds: number) {
  const terrain = createTerrain(seed);
  const floor = (x: number, z: number) => Math.max(SEA_LEVEL, terrain.height(x, z));
  const world = createWorld();
  placeAt(world, findStart(terrain));
  const camera = createCamera(world.whale);
  const pilot = createPilot(world.whale);
  const dt = 0.1;
  const track: { x: number; y: number; z: number; clearance: number; yawRate: number; speed: number }[] = [];
  for (let i = 0; i < seconds / dt; i++) {
    const input = stepPilot(pilot, world, floor, dt);
    applyPlayerInput(world.whale, camera, input);
    stepWorld(world, input, dt, floor);
    const { position, yawRate, speed } = world.whale;
    const x = position.x + world.origin.x;
    const z = position.z + world.origin.z;
    track.push({ x, y: position.y, z, clearance: position.y - floor(x, position.z + world.origin.z), yawRate, speed });
  }
  return track;
}

const distance = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

// 30 分は、ゲーム内の 36 時間にあたる
// 4, 12, 37 は、島の周りを回り続けやすかった地形
describe.each([1, 2, 3, 4, 12, 37])('autopilot in world %i over 36 game hours', (seed) => {
  const track = swim(seed, 1800);

  it('never touches the ground', () => {
    expect(Math.min(...track.map((p) => p.clearance))).toBeGreaterThan(8);
  });

  it('never stops and never turns sharply', () => {
    expect(Math.min(...track.map((p) => p.speed))).toBeGreaterThan(8);
    expect(Math.max(...track.map((p) => Math.abs(p.yawRate)))).toBeLessThan(0.2);
  });

  it('keeps moving on to new places instead of circling', () => {
    const window = 3000;
    for (let start = 0; start + window <= track.length; start += window) {
      expect(distance(track[start]!, track[start + window - 1]!)).toBeGreaterThan(1200);
    }
    expect(distance(track[0]!, track.at(-1)!)).toBeGreaterThan(8000);
  });

  it('changes its height slowly over a wide range', () => {
    const heights = track.map((p) => p.y);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(100);
    // 雲は 520m より上にあるので、そこまで上がらないと雲の間を抜けられない
    expect(Math.max(...heights)).toBeGreaterThan(600);
    const steps = heights.slice(1).map((y, i) => Math.abs(y - heights[i]!) / 0.1);
    expect(steps.sort((a, b) => a - b)[Math.floor(steps.length * 0.99)]).toBeLessThan(15);
  });
});

describe('stepPilot', () => {
  /** 雲の無い世界で、最初に選ぶ向きが今の向き (+x) からどちらへ何 rad ずれるか */
  const chosen = (floor: (x: number, z: number) => number, prepare?: (world: ReturnType<typeof createWorld>) => void) => {
    const world = createWorld();
    setCloudAmount(world.clouds, 0);
    prepare?.(world);
    const pilot = createPilot(world.whale);
    stepPilot(pilot, world, floor, 0.1);
    return pilot.heading - world.whale.yaw;
  };

  it('goes straight over open sea', () => {
    expect(chosen(() => 0)).toBe(0);
  });

  it('turns toward a coast to follow it', () => {
    expect(chosen((_, z) => (z > 450 ? 30 : 0))).toBeGreaterThan(0);
    expect(chosen((_, z) => (z < -450 ? 30 : 0))).toBeLessThan(0);
  });

  it('goes around a mountain ahead', () => {
    const offset = chosen((x, z) => (x > 250 && x < 1300 && z > -700 && z < 250 ? 600 : 0));
    expect(offset).toBeGreaterThan(0);
  });

  it('passes beside a cloud rather than through it', () => {
    const offset = chosen(
      () => 0,
      (world) => {
        const { y } = world.whale.position;
        addCloud(world.clouds, { x: 600, z: 0, base: y - 100, puffs: [{ x: 0, y: 100, z: 0, radius: 220 }] });
      },
    );
    expect(offset).not.toBe(0);
  });

  it('turns toward the open heading without jumping the target', () => {
    const world = createWorld();
    const pilot = createPilot(world.whale);
    const input = stepPilot(pilot, world, () => 0, 0.1);
    expect(Math.abs(wrapAngle(input.steerYaw))).toBeLessThanOrEqual(0.015);
  });
});

describe('applyTakeover', () => {
  it('gives the whale back when the player dashes', () => {
    expect(applyTakeover(createTakeover(), { ...IDLE_INPUT, dash: 1 }, 1 / 60)).toBe(true);
  });

  const nudge = { ...IDLE_INPUT, steerYaw: 0.004, steerPitch: 0.003 };

  it('ignores the slight shaking of a mouse, however long it goes on', () => {
    const takeover = createTakeover();
    for (let i = 0; i < 600; i++) {
      expect(applyTakeover(takeover, i % 2 ? nudge : IDLE_INPUT, 1 / 60)).toBe(false);
    }
  });

  it('hands over on a deliberate drag', () => {
    const takeover = createTakeover();
    const drag = { ...IDLE_INPUT, steerYaw: 0.05 };
    const results = Array.from({ length: 6 }, () => applyTakeover(takeover, drag, 1 / 60));
    expect(results).toContain(true);
  });

  it.each([{ turn: 1 }, { climb: -1 }, { throttle: 1 }, { zoom: 0.1 }, { lookingAround: true }])(
    'hands over at once on %o',
    (part) => {
      expect(applyTakeover(createTakeover(), { ...IDLE_INPUT, ...part }, 1 / 60)).toBe(true);
    },
  );
});

describe('releaseCamera', () => {
  it('brings the view behind the whale without whipping around', () => {
    const camera = createCamera(createWorld().whale);
    camera.lookYaw = 1.6;
    camera.lookPitch = -0.1;
    let fastest = 0;
    let frames = 0;
    for (let turning = true; turning; frames++) {
      const before = camera.lookYaw;
      turning = releaseCamera(camera, 1 / 60);
      fastest = Math.max(fastest, Math.abs(camera.lookYaw - before) * 60);
    }
    expect(fastest).toBeLessThan(1.3);
    expect(Math.abs(camera.lookYaw)).toBeLessThan(0.03);
    expect(frames).toBeLessThan(60 * 10);
  });
});
