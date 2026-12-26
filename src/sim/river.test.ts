import { describe, expect, it } from 'vitest';
import { createPilot, stepPilot } from './autopilot';
import { createCamera } from './camera';
import { DASH_SPEED } from './flight';
import { applyPlayerInput } from './input';
import { wrapAngle } from './math';
import { HIDDEN, riverPoint, riverWake, type River } from './river';
import { createTerrain, SEA_LEVEL } from './terrain';
import { findStart, placeAt } from './terrainStart';
import { createWildlife, moveWildlife, stepWildlife, type Swimmer, type Wildlife } from './wildlife';
import { createWorld, stepWorld } from './world';

const DT = 1 / 30;
const flat = () => 0;
const whale = (x = 0, y = 100, z = 0, length = 14) => ({ x, y, z, length, yaw: 0 });

/** 帯が占める弧長を step おきに並べた道筋の点 */
const band = (river: River, step = 10) =>
  Array.from({ length: Math.floor(river.length / step) + 1 }, (_, i) => riverPoint(river, river.head - i * step));

const gap = (river: River, p: { x: number; y: number; z: number }) =>
  Math.min(...band(river).map((q) => Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z)));

/** turning は 40 秒ごとに 6 秒向きを変える */
function cruise(
  wildlife: Wildlife,
  player: Required<Swimmer>,
  seconds: number,
  speed: number,
  each: (t: number) => void = () => {},
  turning = false,
  ground: (x: number, z: number) => number = flat,
) {
  for (let t = 0; t < seconds; t += DT) {
    if (turning && t % 40 < 6) player.yaw = wrapAngle(player.yaw + 0.3 * DT);
    player.x += Math.cos(player.yaw) * speed * DT;
    player.z += Math.sin(player.yaw) * speed * DT;
    moveWildlife(wildlife, player, [], ground, DT);
    each(t);
  }
}

describe('a river of fish', () => {
  it('runs the same course whatever the player does', () => {
    const calm = createWildlife(1);
    const busy = createWildlife(1);
    moveWildlife(calm, whale(), [], flat, DT);
    moveWildlife(busy, whale(), [], flat, DT);
    const near = busy.rivers[0];
    const born = near.born;
    const player = whale();
    for (let t = 0; t < 20; t += DT) {
      // 川の中へダッシュで突っ込んで、向きを変えながら泳ぎ回る
      const to = riverPoint(near, near.head - near.length / 2);
      const yaw = Math.atan2(to.z - player.z, to.x - player.x) + Math.sin(t);
      player.x += Math.cos(yaw) * DASH_SPEED * DT;
      player.z += Math.sin(yaw) * DASH_SPEED * DT;
      player.y = to.y;
      player.yaw = yaw;
      moveWildlife(busy, player, [], flat, DT);
      moveWildlife(calm, whale(), [], flat, DT);
    }
    expect(near.born).toBe(born);
    expect(near.head).toBeCloseTo(calm.rivers[0].head, 6);
    expect(band(near)).toEqual(band(calm.rivers[0]));
  });

  it.each([1, 2, 3, 4, 5, 6])('flows at its own unhurried speed (seed %i)', (seed) => {
    const wildlife = createWildlife(seed);
    const player = whale();
    moveWildlife(wildlife, player, [], flat, DT);
    for (const { speed } of wildlife.rivers) {
      expect(speed).toBeGreaterThanOrEqual(6);
      expect(speed).toBeLessThanOrEqual(10);
    }
    const [river] = wildlife.rivers;
    const { head, speed } = river;
    cruise(wildlife, player, 3, 0);
    expect(river.head - head).toBeCloseTo(speed * 3, 0);
  });

  it.each([1, 2, 3, 4])('is a long gently winding band (seed %i)', (seed) => {
    const wildlife = createWildlife(seed);
    moveWildlife(wildlife, whale(), [], flat, DT);
    for (const river of wildlife.rivers) {
      expect(river.length).toBeGreaterThanOrEqual(200);
      expect(river.length).toBeLessThanOrEqual(400);
      const points = band(river);
      const yaws = points.slice(1).map((p, i) => Math.atan2(points[i].z - p.z, points[i].x - p.x));
      const turns = yaws.slice(1).map((yaw, i) => Math.abs(wrapAngle(yaw - yaws[i])));
      expect(Math.max(...turns)).toBeLessThan(0.2);
      expect(turns.reduce((a, b) => a + b)).toBeGreaterThan(0.3);
    }
  });

  it('keeps flowing along the same line as the band advances', () => {
    const wildlife = createWildlife(1);
    const player = whale();
    moveWildlife(wildlife, player, [], flat, DT);
    const [river] = wildlife.rivers;
    const { born } = river;
    const s = river.head;
    const before = riverPoint(river, s);
    cruise(wildlife, player, 8, 0);
    expect(river.born).toBe(born);
    const after = riverPoint(river, s);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.z).toBeCloseTo(before.z, 6);
  });

  describe.each([6, 14, 28])('with a whale swimming at %i m/s', (speed) => {
    it.each([1, 2, 3, 4, 5, 6])('is met every minute or two on a straight course (seed %i)', (seed) => {
      const wildlife = createWildlife(seed);
      const player = whale();
      let alone = 0;
      let longest = 0;
      cruise(wildlife, player, 600, speed, () => {
        const met = wildlife.rivers.some((river) => gap(river, player) < 60);
        alone = met ? 0 : alone + DT;
        longest = Math.max(longest, alone);
      });
      expect(longest).toBeLessThan(120);
    });

    it('never appears or vanishes where it can be seen', () => {
      for (const seed of [1, 2, 3, 4]) {
        const wildlife = createWildlife(seed);
        const player = whale();
        moveWildlife(wildlife, player, [], flat, DT);
        let before = wildlife.rivers.map((river) => ({ born: river.born, points: band(river) }));
        let closest = Infinity;
        cruise(wildlife, player, 600, speed, () => {
          wildlife.rivers.forEach((river, i) => {
            if (river.born === before[i].born) return;
            for (const p of [...before[i].points, ...band(river)]) {
              closest = Math.min(closest, Math.hypot(p.x - player.x, p.y - player.y, p.z - player.z));
            }
          });
          before = wildlife.rivers.map((river) => ({ born: river.born, points: band(river) }));
        });
        expect(closest).toBeGreaterThan(HIDDEN - 30);
      }
    });
  });

  it.each([1, 2, 3, 4])('comes close to a whale on autopilot every minute or two (world %i)', (seed) => {
    const terrain = createTerrain(seed);
    const floor = (x: number, z: number) => Math.max(SEA_LEVEL, terrain.height(x, z));
    const world = createWorld();
    placeAt(world, findStart(terrain));
    const camera = createCamera(world.whale);
    const pilot = createPilot(world.whale);
    const wildlife = createWildlife(seed);
    let alone = 0;
    let longest = 0;
    let meetings = 0;
    for (let t = 0; t < 1200; t += 0.1) {
      const input = stepPilot(pilot, world, floor, 0.1);
      applyPlayerInput(world.whale, camera, input);
      stepWorld(world, input, 0.1, floor);
      stepWildlife(wildlife, world, { pods: [] }, 14, 0.1, floor);
      const { position } = world.whale;
      const player = { x: position.x + world.origin.x, y: position.y, z: position.z + world.origin.z };
      // 100m より近ければ、流れの中の魚が 1 匹ずつ見分けられる
      const met = wildlife.rivers.some((river) => gap(river, player) < 100);
      if (met && alone > 10) meetings++;
      alone = met ? 0 : alone + 0.1;
      longest = Math.max(longest, alone);
    }
    expect(1200 / meetings).toBeLessThan(120);
    expect(longest).toBeLessThan(240);
  });

  it.each([1, 2, 3, 4])('reaches a whale which keeps circling (seed %i)', (seed) => {
    const wildlife = createWildlife(seed);
    const player = whale();
    let fish = 0;
    let birds = 0;
    cruise(wildlife, player, 900, 14, () => {
      player.yaw = wrapAngle(player.yaw + 0.25 * DT);
      if (wildlife.rivers.some((river) => gap(river, player) < 60)) fish += DT;
      if (wildlife.flocks.some((f) => f.birds.some((b) => Math.hypot(b.x - player.x, b.y - player.y, b.z - player.z) < 60))) birds += DT;
    });
    expect(fish).toBeGreaterThan(60);
    expect(birds).toBeGreaterThan(30);
  });

  it('still reaches a whale which turns very gently', () => {
    let meetings = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const wildlife = createWildlife(seed);
      const player = whale();
      cruise(wildlife, player, 900, 14, (t) => {
        player.yaw = wrapAngle(player.yaw + 0.05 * DT);
        // 泳ぎ始めに置く川は数えない
        if (t > 300 && wildlife.rivers.some((river) => gap(river, player) < 100)) meetings += DT;
      });
    }
    expect(meetings).toBeGreaterThan(60);
  });

  it.each([
    ['turns back every minute', (t: number) => (Math.floor(t / 60) % 2 ? Math.PI : 0), () => 14],
    ['dashes now and then', () => 0, (t: number) => (t % 40 < 8 ? DASH_SPEED : 14)],
  ])('keeps meeting a whale which %s', (_, heading, speed) => {
    const gaps: number[] = [];
    for (let seed = 1; seed <= 6; seed++) {
      const wildlife = createWildlife(seed);
      const player = whale();
      let last = 0;
      let longest = 0;
      for (let t = 0; t < 900; t += DT) {
        // U ターンは 0.6 rad/s で回る
        const turn = wrapAngle(heading(t) - player.yaw);
        player.yaw = wrapAngle(player.yaw + Math.max(-0.6 * DT, Math.min(0.6 * DT, turn)));
        player.x += Math.cos(player.yaw) * speed(t) * DT;
        player.z += Math.sin(player.yaw) * speed(t) * DT;
        moveWildlife(wildlife, player, [], flat, DT);
        if (wildlife.rivers.some((river) => gap(river, player) < 100)) last = t;
        longest = Math.max(longest, t - last);
      }
      gaps.push(longest);
    }
    gaps.sort((a, b) => a - b);
    expect(gaps[3]).toBeLessThan(240);
  });

  it('does not take a slow change of heading for circling', () => {
    const wildlife = createWildlife(1);
    const player = whale();
    for (let t = 0; t < 40; t += DT) {
      player.yaw += t > 20 && t < 30 ? 0.1 * DT : 0;
      player.x += Math.cos(player.yaw) * 14 * DT;
      player.z += Math.sin(player.yaw) * 14 * DT;
      moveWildlife(wildlife, player, [], flat, DT);
      if (t > 10) expect(Math.hypot(wildlife.heading.x, wildlife.heading.z)).toBeGreaterThan(5);
    }
  });

  it('flows past on a different heading from time to time', () => {
    const angles: number[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const wildlife = createWildlife(seed);
      const player = whale();
      cruise(wildlife, player, 600, 14, () => {
        for (const river of wildlife.rivers) {
          const s = river.head - river.length / 2;
          const at = riverPoint(river, s);
          if (Math.hypot(at.x - player.x, at.z - player.z) > 50) continue;
          const to = riverPoint(river, s + 5);
          angles.push(Math.abs(wrapAngle(Math.atan2(to.z - at.z, to.x - at.x) - player.yaw)));
        }
      });
    }
    expect(angles.filter((a) => a < 0.5).length).toBeGreaterThan(0);
    expect(angles.filter((a) => a > 1 && a < 2.1).length).toBeGreaterThan(0);
  });

  it('stays above steep ground and the sea', () => {
    // 切り立った尾根が 700m おきに並ぶ
    const ground = (x: number, z: number) => Math.max(-40, 220 * Math.sin((x + z * 0.6) / 110) - 20);
    for (const seed of [1, 2, 3]) {
      const wildlife = createWildlife(seed);
      const player = whale(0, 100, 0);
      let lowest = Infinity;
      cruise(
        wildlife,
        player,
        200,
        14,
        () => {
          for (const river of wildlife.rivers) {
            for (const p of band(river, 5)) lowest = Math.min(lowest, p.y - Math.max(0, ground(p.x, p.z)));
          }
        },
        true,
        ground,
      );
      expect(lowest).toBeGreaterThan(7);
    }
  });

  it('comes to the height of the whale', () => {
    const wildlife = createWildlife(1);
    const player = whale(0, 600, 0);
    moveWildlife(wildlife, player, [], flat, DT);
    for (const river of wildlife.rivers) expect(Math.abs(riverPoint(river, river.head).y - 600)).toBeLessThan(30);
  });

  it('is not moved by a change of the origin', () => {
    const moved = createWildlife(1);
    const still = createWildlife(1);
    const herd = { pods: [] };
    const at = (x: number, origin: number) => ({ whale: { position: { x: x - origin, y: 100, z: 0 }, yaw: 0 }, origin: { x: origin, z: 0 } });
    for (let t = 0; t < 30; t += DT) {
      stepWildlife(still, at(1000 + t * 14, 0), herd, 14, DT, flat);
      stepWildlife(moved, at(1000 + t * 14, t > 10 ? 1024 : 0), herd, 14, DT, flat);
    }
    moved.rivers.forEach((river, i) => {
      expect(river.born).toBe(still.rivers[i].born);
      expect(river.head).toBeCloseTo(still.rivers[i].head, 6);
      river.path.forEach((p, j) => expect(Math.hypot(p.x - still.rivers[i].path[j].x, p.z - still.rivers[i].path[j].z)).toBeLessThan(1e-6));
    });
    moved.wake.forEach((p, i) => expect(Math.abs(p.x - still.wake[i].x)).toBeLessThan(1e-6));
  });
});

describe('the wake of the whale', () => {
  const dash = () => {
    const wildlife = createWildlife(1);
    const player = whale();
    cruise(wildlife, player, 6, 14);
    return { wildlife, player };
  };

  it('reaches ahead of the whale and fades away behind it', () => {
    const { wildlife, player } = dash();
    cruise(wildlife, player, 6, 14);
    const wake = riverWake(wildlife);
    const [ahead, here, ...behind] = wake;
    expect(ahead.x).toBeGreaterThan(player.x + 5);
    expect(here).toMatchObject({ x: player.x, strength: 1 });
    expect(ahead.strength).toBe(0);
    const strengths = behind.map((p) => p.strength);
    expect([...strengths].sort((a, b) => b - a)).toEqual(strengths);
    expect(strengths.at(-1)).toBe(0);
    expect(behind.at(-1)!.x).toBeLessThan(player.x - 40);
  });

  it('parts the fish in front of the head, even of a big and slow whale', () => {
    const wildlife = createWildlife(1);
    const player = { ...whale(), length: 26 };
    cruise(wildlife, player, 6, 6);
    const [ahead] = riverWake(wildlife);
    expect(ahead.x).toBeGreaterThan(player.x + 26 / 2 + 5);
  });

  it('moves and fades little by little even in a dash', () => {
    const { wildlife, player } = dash();
    let speed = 14;
    let before = riverWake(wildlife);
    let jump = 0;
    let flicker = 0;
    for (let t = 0; t < 4; t += DT) {
      speed += (DASH_SPEED - speed) * (DT / 0.35);
      cruise(wildlife, player, DT, speed);
      const wake = riverWake(wildlife);
      // 標本を足すと並びが 1 つずれるので、同じ場所の点どうしを比べる
      for (const p of wake.slice(2)) {
        const same = before.slice(1).find((q) => Math.hypot(q.x - p.x, q.z - p.z) < 0.01);
        if (same) flicker = Math.max(flicker, Math.abs(same.strength - p.strength));
      }
      jump = Math.max(jump, Math.abs(wake[0].x - before[0].x));
      before = wake;
    }
    expect(jump).toBeLessThan(8);
    expect(flicker).toBeLessThan(0.05);
  });

  it('is forgotten after moving to another place', () => {
    const { wildlife, player } = dash();
    player.x += 3000;
    cruise(wildlife, player, DT, 14);
    for (const p of riverWake(wildlife)) expect(Math.abs(p.x - player.x)).toBeLessThan(20);
  });
});
