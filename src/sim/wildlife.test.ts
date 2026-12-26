import { describe, expect, it } from 'vitest';
import { wrapAngle } from './math';
import { riverPoint } from './river';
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
    expect(places.filter((p) => p.side > 1).length).toBeGreaterThan(2);
    expect(places.filter((p) => p.side < -1).length).toBeGreaterThan(2);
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

  it.each([1, 2, 3, 4, 5, 6])('never fly backwards or through one another while changing the leader (seed %i)', (seed) => {
    const wildlife = createWildlife(seed);
    const low = whale(0, -50, 0);
    run(wildlife, 5, low);
    const flock = wildlife.flocks[0];
    // クジラから離れ切った群れは置き直されるので、その前まで見る
    const born = flock.born;
    let slowest = Infinity;
    let closest = Infinity;
    let before = flock.birds.map((b) => ({ ...b }));
    run(wildlife, 30, low, [], () => {
      if (flock.born !== born) return;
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
    Object.assign(flock, { x: 0, z: 0, y: 45, yaw: 0, course: 0, bend: 0, level: 45 });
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
    Object.assign(flock, { x: 0, z: 0, y: 45, yaw: 0, course: 0, bend: 0, level: 45 });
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
    run(wildlife, 2, far);
    for (const flock of wildlife.flocks) expect(Math.hypot(flock.x - far.x, flock.z - far.z)).toBeLessThan(2000);
  });
});

describe('whales near the fish', () => {
  it('are handed to the rivers with their headings, nearest first', () => {
    const wildlife = createWildlife(3);
    run(wildlife, 1);
    const [river] = wildlife.rivers;
    const at = riverPoint(river, river.head);
    const around = (distance: number) => ({ ...whale(at.x, at.y + distance, at.z), yaw: 1 });
    const others = [around(80), around(20), around(2000), around(40), around(60), around(50)];
    moveWildlife(wildlife, whale(at.x, at.y + 10, at.z), others, flat, DT);
    expect(wildlife.near).toHaveLength(4);
    expect(wildlife.near.map((w) => Math.round(w.y - at.y))).toEqual([20, 40, 50, 60]);
  });
});

describe('stepWildlife', () => {
  it('reads positions relative to the origin and whales of the herd', () => {
    const wildlife = createWildlife(1);
    const world = { whale: { position: { x: 1, y: 100, z: 2 }, yaw: 0 }, origin: { x: 5000, z: -3000 } };
    const npc = { position: { x: 5010, y: 100, z: -3000 }, yaw: 1, individual: { length: 20 } };
    stepWildlife(wildlife, world, { pods: [{ whales: [npc] }] }, 14, DT, flat);
    expect(wildlife.near.map((w) => [w.x, w.z, w.length])).toEqual([[5010, -3000, 20]]);
    expect(wildlife.wake[0]).toMatchObject({ x: 5001, z: -2998 });
  });
});

/** 群れのいちばん近い鳥までの距離 */
const nearestBird = (flock: Flock, p: { x: number; y: number; z: number }) =>
  Math.min(...flock.birds.map((b) => Math.hypot(b.x - p.x, b.y - p.y, b.z - p.z)));

/** +x へ泳ぎ続ける。each は 1 ステップごとに呼ぶ */
function swim(wildlife: ReturnType<typeof createWildlife>, player: Swimmer, seconds: number, speed: number, each = () => {}) {
  run(wildlife, seconds, player, [], () => {
    player.x += speed * DT;
    each();
  });
}

describe('a migrating flock', () => {
  it('flies the same course whatever the player does', () => {
    const calm = createWildlife(1);
    const busy = createWildlife(1);
    run(calm, DT);
    run(busy, DT);
    const flock = busy.flocks[0];
    const born = flock.born;
    const player = whale();
    for (let t = 0; t < 12; t += DT) {
      const yaw = Math.atan2(flock.z - player.z, flock.x - player.x) + Math.sin(t);
      Object.assign(player, { x: player.x + Math.cos(yaw) * 28 * DT, z: player.z + Math.sin(yaw) * 28 * DT, y: flock.y, yaw });
      moveWildlife(busy, player, [], flat, DT);
      run(calm, DT);
    }
    expect(flock.born).toBe(born);
    expect([flock.x, flock.z, flock.yaw, flock.speed]).toEqual([calm.flocks[0].x, calm.flocks[0].z, calm.flocks[0].yaw, calm.flocks[0].speed]);
  });

  it.each([1, 2, 3, 4, 5, 6])('keeps an unhurried speed and only meanders (seed %i)', (seed) => {
    const wildlife = createWildlife(seed);
    run(wildlife, DT);
    for (const flock of wildlife.flocks) {
      expect(flock.speed).toBeGreaterThanOrEqual(9);
      expect(flock.speed).toBeLessThanOrEqual(14);
    }
    const [flock] = wildlife.flocks;
    let before = flock.yaw;
    let sharpest = 0;
    run(wildlife, 15, whale(), [], () => {
      sharpest = Math.max(sharpest, Math.abs(wrapAngle(flock.yaw - before)) / DT);
      before = flock.yaw;
    });
    expect(sharpest).toBeLessThan(0.05);
  });

  describe.each([6, 14, 28])('with a whale swimming at %i m/s', (speed) => {
    it.each([1, 2, 3, 4, 5, 6])('comes close every minute or two (seed %i)', (seed) => {
      const wildlife = createWildlife(seed);
      const player = whale();
      let alone = 0;
      let longest = 0;
      swim(wildlife, player, 600, speed, () => {
        const met = wildlife.flocks.some((flock) => nearestBird(flock, player) < 60);
        alone = met ? 0 : alone + DT;
        longest = Math.max(longest, alone);
      });
      expect(longest).toBeLessThan(120);
    });

    it('never appears or vanishes where it can be seen', () => {
      for (const seed of [1, 2, 3, 4]) {
        const wildlife = createWildlife(seed);
        const player = whale();
        run(wildlife, DT, player);
        let before = wildlife.flocks.map((f) => ({ born: f.born, gap: nearestBird(f, player) }));
        let closest = Infinity;
        swim(wildlife, player, 600, speed, () => {
          wildlife.flocks.forEach((flock, i) => {
            if (flock.born !== before[i].born) closest = Math.min(closest, before[i].gap, nearestBird(flock, player));
          });
          before = wildlife.flocks.map((f) => ({ born: f.born, gap: nearestBird(f, player) }));
        });
        expect(closest).toBeGreaterThan(420);
      }
    });
  });

  it('is met both crossing and going the same way', () => {
    const angles: number[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const wildlife = createWildlife(seed);
      const player = whale();
      swim(wildlife, player, 600, 14, () => {
        for (const flock of wildlife.flocks) if (nearestBird(flock, player) < 60) angles.push(Math.abs(wrapAngle(flock.yaw)));
      });
    }
    expect(angles.filter((a) => a < 0.5).length).toBeGreaterThan(0);
    expect(angles.filter((a) => a > 1 && a < 2.1).length).toBeGreaterThan(0);
  });

  it.each([1, 2, 3])('lets a dashing whale through without jumping, then forms up again (seed %i)', (seed) => {
    const wildlife = createWildlife(seed);
    run(wildlife, DT);
    const flock = wildlife.flocks[0];
    // 1.5 秒後に群れの真ん中を通る向きでダッシュする
    const player = { ...whale(flock.x + Math.cos(flock.yaw) * flock.speed * 1.5, flock.y, flock.z + Math.sin(flock.yaw) * flock.speed * 1.5 - 120), yaw: Math.PI / 2 };
    Object.assign(wildlife.last, player);
    let before = flock.birds.map((b) => ({ ...b }));
    let longest = 0;
    let furthest = 0;
    run(wildlife, 4, player, [], () => {
      player.z += 80 * DT;
      flock.birds.forEach((b, i) => {
        longest = Math.max(longest, Math.hypot(b.x - before[i].x, b.y - before[i].y, b.z - before[i].z) / DT);
        furthest = Math.max(furthest, Math.hypot(b.ox, b.oy, b.oz));
      });
      before = flock.birds.map((b) => ({ ...b }));
    });
    expect(furthest).toBeGreaterThan(4);
    expect(longest).toBeLessThan(35);
    run(wildlife, 12, player);
    for (const b of flock.birds) expect(Math.hypot(b.ox, b.oy, b.oz)).toBeLessThan(1);
  });
});

