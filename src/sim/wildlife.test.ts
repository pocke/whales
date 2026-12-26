import { describe, expect, it } from 'vitest';
import { createCamera, stepCamera, type CameraState } from './camera';
import type { WhaleState } from './flight';
import { wrapAngle } from './math';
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

/** クジラの向きを基準にした、前と横の位置。右が正 */
const seenFrom = (whale: { x: number; z: number }, p: { x: number; z: number }, yaw = 0) => {
  const dx = p.x - whale.x;
  const dz = p.z - whale.z;
  return { ahead: dx * Math.cos(yaw) + dz * Math.sin(yaw), side: -dx * Math.sin(yaw) + dz * Math.cos(yaw) };
};

/** +x へ泳ぎ続ける。each は 1 ステップごとに呼ぶ */
function swim(wildlife: ReturnType<typeof createWildlife>, player: Swimmer, seconds: number, speed: number, each = () => {}) {
  run(wildlife, seconds, player, [], () => {
    player.x += speed * DT;
    each();
  });
}

/** 群れが前方の横に並んでいる */
const beside = (player: Swimmer, flock: Flock) => {
  const { ahead, side } = seenFrom(player, flock);
  return ahead > 12 && ahead < 36 && Math.abs(side) < 16 && flock.y - player.y > 3 && flock.y - player.y < 20;
};

describe('meeting a swimming whale', () => {
  it.each([1, 2, 3, 4])('a flock flies beside it for a long while, then leaves (seed %i)', (seed) => {
    const wildlife = createWildlife(seed);
    const player = whale(0, 100, 0);
    let longest = 0;
    let stretch = 0;
    let apart = 0;
    swim(wildlife, player, 90, 14, () => {
      const near = wildlife.flocks.some((flock) => beside(player, flock));
      stretch = near ? stretch + DT : 0;
      longest = Math.max(longest, stretch);
      if (longest > 15 && !near) apart += DT;
    });
    expect(longest).toBeGreaterThan(18);
    expect(longest).toBeLessThan(40);
    expect(apart).toBeGreaterThan(10);
  });

  it('a flock never hurries or changes speed suddenly to keep up with a whale dashing away', () => {
    const wildlife = createWildlife(1);
    const player = whale(0, 100, 0);
    swim(wildlife, player, 25, 14);
    let fastest = 0;
    let sharpest = 0;
    let before = wildlife.flocks.map((f) => f.speed);
    swim(wildlife, player, 20, 45, () => {
      wildlife.flocks.forEach((f, i) => {
        fastest = Math.max(fastest, f.speed);
        sharpest = Math.max(sharpest, Math.abs(f.speed - before[i]) / DT);
      });
      before = wildlife.flocks.map((f) => f.speed);
    });
    expect(fastest).toBeLessThanOrEqual(30);
    expect(sharpest).toBeLessThan(40);
  });

  it('a flock beside the player leaves when the player dives', () => {
    const wildlife = createWildlife(1);
    const player = whale(0, 100, 0);
    swim(wildlife, player, 20, 14);
    expect(wildlife.flocks.some((f) => f.mode === 'escort')).toBe(true);
    player.y = -40;
    swim(wildlife, player, DT, 14);
    expect(wildlife.flocks.every((f) => f.mode === 'away')).toBe(true);
  });

  it.each([1, 2, 3, 4])('a school comes to circle ahead of it (seed %i)', (seed) => {
    const wildlife = createWildlife(seed);
    const player = whale(0, 100, 0);
    let following = 0;
    const ahead: number[] = [];
    swim(wildlife, player, 60, 14, () => {
      for (const school of wildlife.schools) {
        if (!school.following || school.ring < 0.95) continue;
        following += DT;
        ahead.push(seenFrom(player, school).ahead);
      }
    });
    expect(following).toBeGreaterThan(15);
    // 最初の 5 秒は、定位置へ向かう途中
    expect(Math.min(...ahead.slice(150))).toBeGreaterThan(3);
    expect(Math.max(...ahead.slice(150))).toBeLessThan(16);
  });
});

/** 点から、カメラとクジラを結ぶ線分までの距離 */
function fromSightLine(player: Swimmer, p: { x: number; y: number; z: number }) {
  const whale = { position: player, yaw: player.yaw ?? 0, pitch: 0 } as unknown as WhaleState;
  return fromLine(createCamera(whale), p);
}

function fromLine({ position: a, target: b }: CameraState, p: { x: number; y: number; z: number }) {
  const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const along = ((p.x - a.x) * d.x + (p.y - a.y) * d.y + (p.z - a.z) * d.z) / (d.x * d.x + d.y * d.y + d.z * d.z);
  const t = Math.min(1, Math.max(0, along));
  return Math.hypot(p.x - a.x - d.x * t, p.y - a.y - d.y * t, p.z - a.z - d.z * t);
}

describe('out of the way of the camera', () => {
  it.each([6, 14, 24, 28])('no bird crosses the view of the whale swimming at %i m/s', (speed) => {
    for (const seed of [1, 2, 3]) {
      const wildlife = createWildlife(seed);
      const player = whale(0, 100, 0);
      let closest = Infinity;
      swim(wildlife, player, 180, speed, () => {
        for (const flock of wildlife.flocks) for (const bird of flock.birds) closest = Math.min(closest, fromSightLine(player, bird));
      });
      expect(closest).toBeGreaterThan(5);
    }
  });

  it.each([6, 14, 28])('a school which has left does not pass in front of the whale swimming at %i m/s', (speed) => {
    for (const seed of [1, 2, 3, 4]) {
      const wildlife = createWildlife(seed);
      const player = whale(0, 100, 0);
      const followed = new Set<number>();
      let closest = Infinity;
      swim(wildlife, player, 180, speed, () => {
        wildlife.schools.forEach((school, i) => {
          if (school.following) followed.add(i);
          else if (followed.has(i)) {
            const { ahead, side } = seenFrom(player, school);
            if (ahead > -30 && ahead < 5) closest = Math.min(closest, Math.abs(side));
          }
        });
      });
      expect(followed.size).toBeGreaterThan(0);
      expect(closest).toBeGreaterThan(12);
    }
  });
});

describe('beside a slow whale', () => {
  it.each([6, 8])('a flock keeps heading the way of the whale at %i m/s', (speed) => {
    for (const seed of [1, 2, 3]) {
      const wildlife = createWildlife(seed);
      const player = whale(0, 100, 0);
      let widest = 0;
      let slowest = Infinity;
      let escorting = 0;
      let before = wildlife.flocks.map((f) => f.birds.map((b) => ({ ...b })));
      swim(wildlife, player, 90, speed, () => {
        wildlife.flocks.forEach((flock, i) => {
          if (flock.mode === 'escort') {
            escorting += DT;
            widest = Math.max(widest, Math.abs(wrapAngle(flock.yaw)));
            flock.birds.forEach((b, j) => {
              const was = before[i][j];
              slowest = Math.min(slowest, ((b.x - was.x) * Math.cos(flock.yaw) + (b.z - was.z) * Math.sin(flock.yaw)) / DT);
            });
          }
        });
        before = wildlife.flocks.map((f) => f.birds.map((b) => ({ ...b })));
      });
      expect(escorting).toBeGreaterThan(20);
      expect(widest).toBeLessThan(0.6);
      expect(slowest).toBeGreaterThan(0);
    }
  });
});

describe('a whale which outruns the wildlife', () => {
  const followed = () => {
    const wildlife = createWildlife(1);
    const player = whale(0, 100, 0);
    for (let t = 0; t < 60 && !wildlife.schools.some((s) => s.ring > 0.9); t += DT) swim(wildlife, player, DT, 14);
    return { wildlife, player, school: wildlife.schools.find((s) => s.following)! };
  };

  it.each([45, 60])('leaves its school when it dashes at %i m/s', (speed) => {
    const { wildlife, player, school } = followed();
    swim(wildlife, player, 3, speed);
    expect(school.following).toBe(false);
  });

  it('is not chased at a great speed after jumping a short way', () => {
    const { wildlife, player, school } = followed();
    player.x += 300;
    let fastest = 0;
    let before = school.x;
    run(wildlife, 5, player, [], () => {
      fastest = Math.max(fastest, Math.abs(school.x - before) / DT);
      before = school.x;
    });
    expect(school.following).toBe(false);
    expect(fastest).toBeLessThan(40);
  });
});

it('moves a flock or a school away only while it is behind, out of view', () => {
  for (const speed of [14, 28, 45]) {
    const wildlife = createWildlife(2);
    const player = whale(0, 100, 0);
    const places = () => [...wildlife.flocks, ...wildlife.schools].map((g) => ({ x: g.x, z: g.z }));
    swim(wildlife, player, DT, speed);
    let before = places();
    let seen = 0;
    swim(wildlife, player, 120, speed, () => {
      places().forEach((p, i) => {
        if (Math.hypot(p.x - before[i].x, p.z - before[i].z) > 20 && seenFrom(player, before[i]).ahead > 0) seen++;
      });
      before = places();
    });
    expect(seen).toBe(0);
  }
});

it('a flock beside the player does not climb out of sight of a whale swimming along', () => {
  for (const seed of [1, 2, 3]) {
    const wildlife = createWildlife(seed);
    const player = whale(0, 100, 0);
    const other = { ...whale(0, 100, 45), yaw: 0 };
    let highest = 0;
    run(wildlife, 120, player, [other], () => {
      player.x += 10 * DT;
      other.x += 10 * DT;
      for (const flock of wildlife.flocks) if (flock.mode !== 'away') for (const b of flock.birds) highest = Math.max(highest, b.y - player.y);
    });
    expect(highest).toBeLessThan(30);
  }
});

it('no bird crosses the view of a whale which keeps turning', () => {
  for (const seed of [1, 2, 3]) {
    const wildlife = createWildlife(seed);
    const player = { ...whale(0, 100, 0), yaw: 0 };
    const body = { position: player, yaw: 0, pitch: 0 } as unknown as WhaleState;
    const camera = createCamera(body);
    let closest = Infinity;
    run(wildlife, 180, player, [], () => {
      player.yaw = wrapAngle(player.yaw + 0.25 * DT);
      player.x += Math.cos(player.yaw) * 14 * DT;
      player.z += Math.sin(player.yaw) * 14 * DT;
      body.yaw = player.yaw;
      stepCamera(camera, body, { freeLook: false, title: false }, DT, flat);
      for (const flock of wildlife.flocks) {
        for (const bird of flock.birds) {
          const { x, y, z } = camera.position;
          // カメラのすぐ前の鳥は、頂点シェーダーが縮める
          if (Math.hypot(bird.x - x, bird.y - y, bird.z - z) > 12) closest = Math.min(closest, fromLine(camera, bird));
        }
      }
    });
    expect(closest).toBeGreaterThan(4);
  }
});

describe('over ten minutes a flock comes beside again and again', () => {
  const swims: [string, number, (t: number) => number][] = [
    ['slowly', 6, () => 0],
    ['straight', 14, () => 0],
    ['turning gently', 14, () => 0.1],
    ['turning now and then', 14, (t) => (t % 40 < 6 ? 0.5 : 0)],
  ];
  it.each(swims)('to a whale swimming %s', (_, speed, turn) => {
    for (const seed of [1, 2, 3, 4]) {
      const wildlife = createWildlife(seed);
      const player = { ...whale(0, 100, 0), yaw: 0 };
      let t = 0;
      let escorting = 0;
      let alone = 0;
      let longest = 0;
      run(wildlife, 600, player, [], () => {
        t += DT;
        player.yaw = wrapAngle(player.yaw + turn(t) * DT);
        player.x += Math.cos(player.yaw) * speed * DT;
        player.z += Math.sin(player.yaw) * speed * DT;
        const beside = wildlife.flocks.some((f) => f.mode === 'escort');
        if (beside) escorting += DT;
        alone = beside ? 0 : alone + DT;
        longest = Math.max(longest, alone);
      });
      expect(escorting / 600).toBeGreaterThan(0.3);
      expect(longest).toBeLessThan(90);
    }
  });
});

it.each([6, 14])('a flock which has left turns smoothly beside a whale swimming at %i m/s', (speed) => {
  const wildlife = createWildlife(1);
  const player = whale(0, 100, 0);
  let before = wildlife.flocks.map((f) => ({ yaw: f.yaw, turn: 0 }));
  let reversals = 0;
  swim(wildlife, player, 600, speed, () => {
    before = wildlife.flocks.map((f, i) => {
      const turn = wrapAngle(f.yaw - before[i].yaw);
      if (f.mode === 'away' && turn * before[i].turn < 0 && Math.abs(turn) > 0.001) reversals++;
      return { yaw: f.yaw, turn };
    });
  });
  expect(reversals).toBeLessThan(100);
});
