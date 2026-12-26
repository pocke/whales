import { describe, expect, it } from 'vitest';
import { BIRDS, createWildlife, moveWildlife, stepWildlife, type Flock, type Swimmer } from './wildlife';

const DT = 1 / 30;
const whale = (x = 0, y = 100, z = 0, length = 14): Swimmer => ({ x, y, z, length });
const flat = () => 0;

function run(wildlife: ReturnType<typeof createWildlife>, seconds: number, player = whale(), others: Swimmer[] = [], each = () => {}) {
  for (let t = 0; t < seconds; t += DT) {
    moveWildlife(wildlife, player, others, flat, DT);
    each();
  }
}

/** 先頭から見た後ろと横のずれ */
const inFlockFrame = (flock: Flock, i: number) => {
  const bird = flock.birds[i];
  const dx = bird.x - flock.x;
  const dz = bird.z - flock.z;
  const cos = Math.cos(flock.yaw);
  const sin = Math.sin(flock.yaw);
  return { back: -(dx * cos + dz * sin), side: -dx * sin + dz * cos };
};

describe('bird flocks', () => {
  it('fly as a V behind the leader', () => {
    const wildlife = createWildlife(1);
    run(wildlife, 5, whale(0, -50, 0));
    const flock = wildlife.flocks[0];
    const places = flock.birds.map((_, i) => inFlockFrame(flock, i)).sort((a, b) => a.back - b.back);
    expect(places).toHaveLength(BIRDS);
    expect(places[0].back).toBeLessThan(0.5);
    for (const { back, side } of places.slice(1)) {
      expect(back).toBeGreaterThan(2);
      expect(Math.abs(side) / back).toBeGreaterThan(0.4);
    }
    expect(places.filter((p) => p.side > 1).length).toBeGreaterThan(3);
    expect(places.filter((p) => p.side < -1).length).toBeGreaterThan(3);
  });

  it('change the leader now and then', () => {
    const wildlife = createWildlife(1);
    const flock = wildlife.flocks[0];
    run(wildlife, 1, whale(0, -50, 0));
    const leader = flock.birds.findIndex((b) => b.slot === 0);
    run(wildlife, 40, whale(0, -50, 0));
    expect(flock.birds.findIndex((b) => b.slot === 0)).not.toBe(leader);
    expect(flock.birds.map((b) => b.slot).sort((a, b) => a - b)).toEqual([...Array(BIRDS).keys()]);
  });

  it('give way to a whale without jumping', () => {
    const wildlife = createWildlife(1);
    run(wildlife, 2, whale(0, -50, 0));
    const flock = wildlife.flocks[0];
    const block = whale(flock.x + Math.cos(flock.yaw) * 60, flock.y, flock.z + Math.sin(flock.yaw) * 60);
    let nearest = Infinity;
    let longest = 0;
    let before = flock.birds.map((b) => ({ ...b }));
    run(wildlife, 12, whale(0, -50, 0), [block], () => {
      flock.birds.forEach((b, i) => {
        nearest = Math.min(nearest, Math.hypot(b.x - block.x, b.y - block.y, b.z - block.z));
        longest = Math.max(longest, Math.hypot(b.x - before[i].x, b.y - before[i].y, b.z - before[i].z));
      });
      before = flock.birds.map((b) => ({ ...b }));
    });
    expect(nearest).toBeGreaterThan(block.length * 0.6);
    expect(longest).toBeLessThan(2);
  });

  it('cruise at the height of a player high above', () => {
    const wildlife = createWildlife(1);
    run(wildlife, 1, whale(0, 420, 0));
    for (const flock of wildlife.flocks) expect(flock.y).toBeGreaterThan(400);
  });

  it('never fly backwards or through one another while changing the leader', () => {
    const wildlife = createWildlife(1);
    const low = whale(0, -50, 0);
    run(wildlife, 5, low);
    const flock = wildlife.flocks[0];
    let slowest = Infinity;
    let closest = Infinity;
    let before = flock.birds.map((b) => ({ ...b }));
    run(wildlife, 40, low, [], () => {
      flock.birds.forEach((b, i) => {
        const forward = (b.x - before[i].x) * Math.cos(flock.yaw) + (b.z - before[i].z) * Math.sin(flock.yaw);
        slowest = Math.min(slowest, forward / DT);
        for (const other of flock.birds.slice(i + 1)) closest = Math.min(closest, Math.hypot(b.x - other.x, b.y - other.y, b.z - other.z));
      });
      before = flock.birds.map((b) => ({ ...b }));
    });
    expect(slowest).toBeGreaterThan(0);
    expect(closest).toBeGreaterThan(2);
  });

  it('all pass on the same side of a whale', () => {
    const wildlife = createWildlife(1);
    run(wildlife, 2, whale(0, -50, 0));
    const flock = wildlife.flocks[0];
    const block = whale(flock.x + Math.cos(flock.yaw) * 60, flock.y + 6, flock.z + Math.sin(flock.yaw) * 60);
    let lowest = 0;
    let highest = 0;
    run(wildlife, 8, whale(0, -50, 0), [block], () => {
      for (const b of flock.birds) {
        lowest = Math.min(lowest, b.oy);
        highest = Math.max(highest, b.oy);
      }
    });
    expect(Math.min(highest, -lowest)).toBeLessThan(1);
  });

  it('climb ahead of a mountain', () => {
    const wildlife = createWildlife(1);
    const low = whale(0, -50, 0);
    const ground = (x: number, z: number) => Math.max(0, 300 - Math.hypot(x - 700, z) * 0.8);
    moveWildlife(wildlife, low, [], ground, DT);
    const flock = wildlife.flocks[0];
    Object.assign(flock, { x: 0, z: 0, y: 45, yaw: 0 });
    for (const b of flock.birds) Object.assign(b, { x: -20, y: 45, z: 0 });
    let buried = 0;
    for (let t = 0; t < 80; t += DT) {
      moveWildlife(wildlife, low, [], ground, DT);
      for (const b of flock.birds) buried = Math.min(buried, b.y - ground(b.x, b.z));
    }
    expect(buried).toBe(0);
  });

  it('keep every bird above steep ground', () => {
    const wildlife = createWildlife(1);
    const low = whale(0, -50, 0);
    // 先頭の進路は平らで、列の脇だけが切り立っている
    const ground = (x: number, z: number) => (Math.abs(z) > 10 && x > 100 ? 120 : 0);
    moveWildlife(wildlife, low, [], ground, DT);
    const flock = wildlife.flocks[0];
    Object.assign(flock, { x: 0, z: 0, y: 45, yaw: 0 });
    for (const b of flock.birds) Object.assign(b, { x: -20, y: 45, z: 0 });
    let lowest = Infinity;
    for (let t = 0; t < 30; t += DT) {
      moveWildlife(wildlife, low, [], ground, DT);
      for (const b of flock.birds) lowest = Math.min(lowest, b.y - ground(b.x, b.z));
    }
    expect(lowest).toBeGreaterThan(0);
  });

  it('come back near the player once left far behind', () => {
    const wildlife = createWildlife(1);
    run(wildlife, 1);
    const far = whale(20000, 100, -8000);
    run(wildlife, 1, far);
    for (const flock of wildlife.flocks) expect(Math.hypot(flock.x - far.x, flock.z - far.z)).toBeLessThan(900);
  });
});

describe('fish schools', () => {
  const nearSchool = () => {
    const wildlife = createWildlife(3);
    run(wildlife, 1);
    const school = wildlife.schools[0];
    return { wildlife, school, player: whale(school.x + 30, school.y, school.z) };
  };

  it('follow a whale which comes near, and leave it after a while', () => {
    const { wildlife, school, player } = nearSchool();
    run(wildlife, 8, player);
    expect(school.following).toBe(true);
    expect(Math.hypot(school.x - player.x, school.y - player.y, school.z - player.z)).toBeLessThan(25);
    run(wildlife, 45, player);
    expect(school.following).toBe(false);
  });

  it('keep up with a swimming whale', () => {
    const { wildlife, school, player } = nearSchool();
    run(wildlife, 3, player);
    run(wildlife, 10, player, [], () => (player.x += 14 * DT));
    expect(Math.hypot(school.x - player.x, school.z - player.z)).toBeLessThan(40);
  });

  it('stay around a whale at full speed', () => {
    const { wildlife, school, player } = nearSchool();
    run(wildlife, 6, player);
    run(wildlife, 10, player, [], () => (player.x += 28 * DT));
    expect(Math.hypot(school.x - player.x, school.z - player.z)).toBeLessThan(15);
  });

  it('gather into a ring around a small whale too', () => {
    const { wildlife, school, player } = nearSchool();
    player.length = 5;
    run(wildlife, 10, player);
    expect(school.ring).toBeGreaterThan(0.9);
  });

  it('drift towards the height of the whale', () => {
    const { wildlife, school, player } = nearSchool();
    player.y = 800;
    run(wildlife, 120, player);
    expect(school.y).toBeGreaterThan(600);
  });

  it('stay in the air while the whale dives', () => {
    const { wildlife, school, player } = nearSchool();
    run(wildlife, 3, player);
    player.y = -40;
    run(wildlife, 5, player);
    expect(school.y).toBeGreaterThan(5);
  });

  it('spread around a whale according to its size', () => {
    const { wildlife, school, player } = nearSchool();
    player.length = 25;
    run(wildlife, 10, player);
    expect(school.radius).toBeGreaterThan(16);
  });
});

describe('whales near the fish', () => {
  it('are handed to the schools with their headings, nearest first', () => {
    const wildlife = createWildlife(3);
    run(wildlife, 1);
    const school = wildlife.schools[0];
    const around = (distance: number) => ({ ...whale(school.x + distance, school.y, school.z), yaw: 1 });
    const others = [around(80), around(20), around(2000), around(40), around(60), around(50)];
    moveWildlife(wildlife, whale(school.x, school.y, school.z + 10), others, flat, DT);
    expect(wildlife.near).toHaveLength(4);
    expect(wildlife.near[0].z - school.z).toBeCloseTo(10, 0);
    expect(wildlife.near[1].x - school.x).toBeCloseTo(20, 0);
  });
});

describe('stepWildlife', () => {
  it('reads positions relative to the origin and whales of the herd', () => {
    const wildlife = createWildlife(1);
    const world = { whale: { position: { x: 1, y: 100, z: 2 }, yaw: 0 }, origin: { x: 5000, z: -3000 } };
    const npc = { position: { x: 5010, y: 100, z: -3000 }, yaw: 1, individual: { length: 20 } };
    stepWildlife(wildlife, world, { pods: [{ whales: [npc] }] }, 14, DT, flat);
    expect(wildlife.near.map((w) => [w.x, w.z, w.length]).sort()).toEqual([
      [5001, -2998, 14],
      [5010, -3000, 20],
    ]);
  });
});

it('keeps the speed of a following school when no time has passed', () => {
  const wildlife = createWildlife(1);
  const player = whale();
  const [school] = wildlife.schools;
  for (let t = 0; t < 60 && !school.following; t += DT) {
    Object.assign(player, { x: school.x, y: school.y, z: school.z });
    moveWildlife(wildlife, player, [], flat, DT);
  }
  moveWildlife(wildlife, player, [], flat, DT);
  expect(school.following).toBe(true);
  moveWildlife(wildlife, player, [], flat, 0);
  expect([school.vx, school.vz].every(Number.isFinite)).toBe(true);
});
