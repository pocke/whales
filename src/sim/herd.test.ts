import { describe, expect, it } from 'vitest';
import { CEILING, NO_CONTROLS, type FloorHeight } from './flight';
import { createWorld, stepWorld } from './world';
import {
  createHerd,
  createSurroundings,
  floorClearance,
  MAX_WHALES,
  minimumGap,
  observe,
  SPAWN_VISIBLE_DISTANCE,
  stepHerd as step,
  VIEW_COS,
  type Herd,
  type Npc,
  type Surroundings,
} from './herd';

const sea = () => 0;

/** ゲームと同じく、クジラの体に当たったぶんはプレイヤーをずらす */
function stepHerd(...[herd, around, dt, floor]: Parameters<typeof step>) {
  step(herd, around, dt, floor);
  around.player.x += herd.nudge.x;
  around.player.y += herd.nudge.y;
  around.player.z += herd.nudge.z;
}
const DT = 1 / 20;
const whalesOf = (herd: Herd) => herd.pods.flatMap((pod) => pod.whales);
const distance = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** 一定の速さで泳ぎ、turn (rad/s) で曲がるプレイヤー。カメラは後ろから追う */
function swim(around: Surroundings, turn: number, dt: number) {
  const { player, view } = around;
  player.yaw += turn * dt;
  player.x += Math.cos(player.yaw) * player.speed * dt;
  player.z += Math.sin(player.yaw) * player.speed * dt;
  view.dx = Math.cos(player.yaw);
  view.dy = 0;
  view.dz = Math.sin(player.yaw);
  view.x = player.x - view.dx * 30;
  view.y = player.y + 8;
  view.z = player.z - view.dz * 30;
}

function run(
  herd: Herd,
  seconds: number,
  { turn = 0, floor = sea as FloorHeight, around = createSurroundings(14), each = (_: Surroundings, __: number) => {} } = {},
) {
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    swim(around, turn, DT);
    stepHerd(herd, around, DT, floor);
    each(around, i * DT);
  }
  return around;
}

/** プレイヤーを一番近いクジラへ向ける */
function chase({ player }: Surroundings, herd: Herd) {
  const target = whalesOf(herd).reduce<Npc | undefined>(
    (best, w) => (!best || distance(w.position, player) < distance(best.position, player) ? w : best),
    undefined,
  );
  if (!target) return;
  player.yaw = Math.atan2(target.position.z - player.z, target.position.x - player.x);
  player.y += Math.max(-6, Math.min(6, target.position.y - player.y)) * DT;
}

const inView = (around: Surroundings, p: { x: number; y: number; z: number }) => {
  const { view } = around;
  const d = distance(p, view);
  return ((p.x - view.x) * view.dx + (p.y - view.y) * view.dy + (p.z - view.z) * view.dz) / d > VIEW_COS;
};

const summary = (herd: Herd) =>
  whalesOf(herd).map((w) => [w.individual.species, w.position.x, w.position.y, w.position.z, w.yaw]);

describe('herd', () => {
  it('gives the same whales for the same seed and inputs', () => {
    const a = createHerd(5);
    const b = createHerd(5);
    run(a, 60, { turn: 0.02 });
    run(b, 60, { turn: 0.02 });
    expect(summary(a)).toEqual(summary(b));
    const other = createHerd(6);
    run(other, 60, { turn: 0.02 });
    expect(summary(other)).not.toEqual(summary(a));
  });

  it('keeps a crowd of several species within the limit, in pods and alone', () => {
    const herd = createHerd(1);
    const species = new Set<string>();
    const sizes = new Set<number>();
    let fewest = Infinity;
    let most = 0;
    run(herd, 1200, {
      turn: 0.01,
      each: () => {
        const count = whalesOf(herd).filter((w) => w.behavior.kind === 'swim').length;
        fewest = Math.min(fewest, count);
        most = Math.max(most, count);
        for (const pod of herd.pods) {
          species.add(pod.species);
          sizes.add(pod.whales.length);
        }
      },
    });
    expect(most).toBeLessThanOrEqual(MAX_WHALES);
    expect(fewest).toBeGreaterThanOrEqual(10);
    expect(species.size).toBe(5);
    expect(sizes.has(1)).toBe(true);
    expect(Math.max(...sizes)).toBeGreaterThanOrEqual(4);
  });

  it.each([1, 2, 3])('brings a whale near every few minutes without crowding the player (seed %i)', { timeout: 60_000 }, (seed) => {
    const herd = createHerd(seed);
    let last = 0;
    let longestGap = 0;
    let crowded = 0;
    run(herd, 1800, {
      turn: 0.004,
      each: (around, time) => {
        const nearest = Math.min(...whalesOf(herd).map((w) => distance(w.position, around.player)));
        if (nearest < 400) {
          longestGap = Math.max(longestGap, time - last);
          last = time;
        }
        // そばを泳いで加わった群れは、近くにいるのが望みどおり
        const others = herd.pods.filter((pod) => !pod.company).flatMap((pod) => pod.whales);
        if (others.some((w) => distance(w.position, around.player) < 100)) crowded += DT;
      },
    });
    expect(Math.max(longestGap, 1800 - last)).toBeLessThan(300);
    expect(crowded).toBeLessThan(1800 * 0.3);
  });

  it('never lets whales touch each other or the player, even when the player swims at them', () => {
    for (const seed of [1, 2]) {
      const herd = createHerd(seed);
      const around = createSurroundings(14);
      around.player.speed = 28;
      let closest = Infinity;
      for (let i = 0; i < 600 / DT; i++) {
        const { player } = around;
        chase(around, herd);
        swim(around, 0, DT);
        stepHerd(herd, around, DT, sea);
        for (const [n, a] of whalesOf(herd).entries()) {
          closest = Math.min(closest, distance(a.position, player) / minimumGap(a.individual.length, 14));
          for (const b of whalesOf(herd).slice(n + 1)) {
            closest = Math.min(
              closest,
              distance(a.position, b.position) / minimumGap(a.individual.length, b.individual.length),
            );
          }
        }
      }
      expect(closest).toBeGreaterThan(0.95);
    }
  });

  it('keeps every whale above a bumpy floor and below the ceiling', () => {
    const floor = (x: number, z: number) => 90 + 80 * Math.sin(x / 300) * Math.cos(z / 260);
    const herd = createHerd(3);
    const around = createSurroundings(14);
    around.player.y = 180;
    let lowest = Infinity;
    let highest = 0;
    run(herd, 600, {
      floor,
      around,
      each: () => {
        for (const w of whalesOf(herd)) {
          const { x, y, z } = w.position;
          lowest = Math.min(lowest, y - floor(x, z) - floorClearance(w.individual.length));
          highest = Math.max(highest, y);
        }
      },
    });
    expect(lowest).toBeGreaterThan(-0.01);
    expect(highest).toBeLessThan(CEILING);
  });

  it('never makes a whale appear or vanish in front of the camera', () => {
    const herd = createHerd(4);
    const around = createSurroundings(14);
    const known = new Map<number, Npc>();
    let appeared = 0;
    let started = false;
    // ときどき急に向きを変えて、視界を振る
    for (let i = 0; i < 900 / DT; i++) {
      swim(around, Math.floor(i * DT) % 40 < 3 ? 0.8 : 0, DT);
      stepHerd(herd, around, DT, sea);
      const present = new Set<number>();
      for (const whale of whalesOf(herd)) {
        present.add(whale.id);
        if (!known.has(whale.id) && started) {
          appeared++;
          expect(whale.opacity).toBeLessThan(0.05);
          if (inView(around, whale.position)) {
            expect(distance(whale.position, around.view)).toBeGreaterThanOrEqual(SPAWN_VISIBLE_DISTANCE);
          }
        }
        known.set(whale.id, whale);
      }
      for (const [id, whale] of known) {
        if (present.has(id)) continue;
        if (inView(around, whale.position)) expect(whale.opacity).toBe(0);
        known.delete(id);
      }
      started = true;
    }
    expect(appeared).toBeGreaterThan(5);
  });

  it('turns longer whales more slowly and moves them smoothly', () => {
    const herd = createHerd(2);
    const fastest = new Map<string, number>();
    const before = new Map<number, [number, number, number, number]>();
    let jump = 0;
    run(herd, 600, {
      each: ({ player }) => {
        // 子は体が小さいので、体長に反比例させた上限より速く曲がる
        for (const w of whalesOf(herd).filter((w) => w.behavior.kind !== 'calf')) {
          const { x, y, z } = w.position;
          const previous = before.get(w.id);
          // プレイヤーをかわすときは、ふだんより速く曲がる
          if (previous && distance(w.position, player) > 200) {
            const turn = Math.abs(Math.atan2(Math.sin(w.yaw - previous[3]), Math.cos(w.yaw - previous[3]))) / DT;
            const turned = turn * w.individual.length;
            fastest.set(w.individual.species, Math.max(turned, fastest.get(w.individual.species) ?? 0));
            jump = Math.max(jump, Math.hypot(x - previous[0], y - previous[1], z - previous[2]) / DT);
          }
          before.set(w.id, [x, y, z, w.yaw]);
        }
      },
    });
    for (const turned of fastest.values()) expect(turned).toBeLessThan(2);
    expect(jump).toBeLessThan(25);
  });

  it('sees the player at the same place in the world after the origin moves', () => {
    const world = createWorld();
    const around = createSurroundings(14);
    const camera = { position: { x: 0, y: 128, z: 0 }, target: { x: 30, y: 120, z: 0 } };
    const travelled: number[] = [];
    for (let i = 0; i < 200 * 10; i++) {
      stepWorld(world, NO_CONTROLS, 0.1, sea);
      observe(around, world, camera);
      travelled.push(around.player.x);
    }
    expect(world.origin.x).toBeGreaterThan(0);
    expect(Math.max(...travelled.slice(1).map((x, i) => Math.abs(x - travelled[i])))).toBeLessThan(2);
  });

  it('turns towards where it yields instead of sliding sideways', () => {
    let sideways = 0;
    for (const seed of [1, 2, 3]) {
      const herd = createHerd(seed);
      const around = createSurroundings(14);
      for (let i = 0; i < 600 / DT; i++) {
        // 一番近いクジラへ向かって泳ぎ続けて、よけさせる
        chase(around, herd);
        swim(around, 0, DT);
        stepHerd(herd, around, DT, sea);
        for (const w of whalesOf(herd)) {
          const across = Math.abs(w.drift.z * Math.cos(w.yaw) - w.drift.x * Math.sin(w.yaw));
          sideways = Math.max(sideways, across / w.speed);
        }
      }
    }
    expect(sideways).toBeLessThan(0.55);
  });

  it('changes how fast it turns little by little', () => {
    let jerk = 0;
    for (const seed of [1, 2, 3]) {
      const herd = createHerd(seed);
      const around = createSurroundings(14);
      const before = new Map<number, number>();
      for (let i = 0; i < 600 / DT; i++) {
        chase(around, herd);
        swim(around, 0, DT);
        stepHerd(herd, around, DT, sea);
        for (const w of whalesOf(herd)) {
          jerk = Math.max(jerk, Math.abs(w.yawRate - (before.get(w.id) ?? w.yawRate)) / DT);
          before.set(w.id, w.yawRate);
        }
      }
    }
    expect(jerk).toBeLessThan(2);
  });

  it('sends only one pod at a time to meet the player', { timeout: 60_000 }, () => {
    let most = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const herd = createHerd(seed);
      const around = createSurroundings(14);
      for (let i = 0; i < 1200 / DT; i++) {
        // 向きを何度も大きく変えて、向かわせた群れが会えなくなる状況を作る
        swim(around, Math.floor((i * DT) / 40) % 2 ? 0.3 : 0, DT);
        stepHerd(herd, around, DT, sea);
        most = Math.max(most, herd.pods.filter((pod) => pod.visiting).length);
      }
    }
    expect(most).toBe(1);
  });

  it('starts to yield to a player diving from above before they get close', () => {
    const herd = createHerd(1);
    const around = createSurroundings(14);
    stepHerd(herd, around, DT, sea);
    const [pod] = herd.pods;
    herd.pods.length = 1;
    herd.nextSpawn = Infinity;
    herd.lastEncounter = Infinity;
    pod.whales.length = 1;
    const [whale] = pod.whales;
    const { player } = around;
    // 8 秒後に、真上から降りてきたプレイヤーと同じ場所になる
    player.speed = 2;
    player.climb = -20;
    player.x = whale.position.x + Math.cos(whale.yaw) * whale.speed * 8 - 16;
    player.z = whale.position.z + Math.sin(whale.yaw) * whale.speed * 8;
    player.y = whale.position.y + 160;
    for (let i = 0; i < 2 / DT; i++) stepHerd(herd, around, DT, sea);
    expect(Math.hypot(whale.drift.x, whale.drift.y, whale.drift.z)).toBeGreaterThan(0.3);
  });
});
