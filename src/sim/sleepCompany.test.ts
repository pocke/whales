import { describe, expect, it } from 'vitest';
import { individualOf } from '../whale/individual';
import type { FloorHeight, Vec3 } from './flight';
import type { SpeciesId } from '../whale/species';
import { SPECIES } from '../whale/species';
import { cameraScaleFor, createCamera, stepCamera } from './camera';
import { createHerd, createPod, createSurroundings, isHidden, MAX_WHALES, observe, stepHerd, type Npc } from './herd';
import { wrapAngle } from './math';
import { COMPANIONS, createSleep, startSleep, stepSleep, wake } from './sleep';
import { steerSleepCamera } from './sleepCamera';
import { arrivalSeconds, eyeAfterWaking, gatherSleepers, rehearse } from './sleepCompany';
import { createClock, stepClock } from './time';
import { createWorld } from './world';

const DT = 1 / 30;

function scene({ species = 'orca' as SpeciesId, y = 100, ground = -200 as number | FloorHeight, seed = 1, look = null as number | null } = {}) {
  const herd = createHerd(seed);
  herd.time = 1;
  herd.nextSpawn = Infinity;
  const player = individualOf(species, 1);
  const around = createSurroundings(player.length, species);
  Object.assign(around.player, { x: 0, y, z: 0, yaw: 0, speed: 0 });
  const distance = 25 * (player.length / 7) ** 0.7;
  Object.assign(around.view, { x: -distance, y: y + distance * 0.3, z: 0, dx: 0.958, dy: -0.287, dz: 0 });
  const seabed: FloorHeight = typeof ground === 'number' ? () => ground : ground;
  // main と同じく、群れには海面より下を床にしない
  const floor: FloorHeight = (x, z) => Math.max(0, seabed(x, z));
  const sleep = createSleep();
  const clock = createClock();
  startSleep(sleep, clock, 8);
  const whales = () => herd.pods.flatMap((pod) => pod.whales);
  const world = createWorld();
  const swimmer = world.whale;
  swimmer.position = { x: 0, y, z: 0 };
  swimmer.yaw = swimmer.targetYaw = swimmer.pitch = swimmer.targetPitch = 0;
  const camera = createCamera(swimmer, cameraScaleFor(SPECIES[species].length));
  camera.lookYaw = look ?? 0;
  const resting = camera.targetDistance;
  const film = () => {
    if (sleep.phase === 'sleeping') sleep.settled = Math.min(1, sleep.settled + DT / 2.5);
    steerSleepCamera(camera, sleep, species, resting, DT);
    stepCamera(camera, swimmer, { freeLook: true, title: false }, DT, () => -Infinity);
    const { speed } = around.player;
    observe(around, world, camera);
    Object.assign(around.player, { x: 0, y, z: 0, yaw: 0, speed });
  };
  /** look を指定したら、眠りの画面と同じようにカメラを動かす */
  if (look !== null) {
    stepCamera(camera, swimmer, { freeLook: true, title: false }, 1e-6, () => -Infinity);
    observe(around, world, camera);
    Object.assign(around.player, { x: 0, y, z: 0, yaw: 0, speed: 0 });
  }
  const run = (seconds: number, seen: () => void = () => {}) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      if (look !== null) film();
      stepHerd(herd, around, DT, floor);
      gatherSleepers(sleep, herd, around, player, seabed, DT);
      seen();
    }
  };
  const add = (seed: number, x: number, z: number, kind: SpeciesId = species) =>
    createPod(herd, individualOf(kind, seed), { x, y, z }, 0).whales[0]!;
  return { herd, around, player, sleep, clock, whales, run, add };
}

/** 1 フレームごとの位置と向きの変化の最大値 */
function track(whales: () => Npc[]) {
  const last = new Map<Npc, { x: number; y: number; z: number; yaw: number }>();
  const worst = { moved: 0, turned: 0, faded: 0, slip: 0 };
  const seen = () => {
    for (const npc of whales()) {
      const before = last.get(npc);
      const { x, y, z } = npc.position;
      if (before) {
        const moved = Math.hypot(x - before.x, y - before.y, z - before.z);
        worst.moved = Math.max(worst.moved, moved / DT);
        worst.turned = Math.max(worst.turned, Math.abs(wrapAngle(npc.yaw - before.yaw)) / DT);
        const forward = (x - before.x) * Math.cos(npc.yaw) + (z - before.z) * Math.sin(npc.yaw);
        const sideways = (z - before.z) * Math.cos(npc.yaw) - (x - before.x) * Math.sin(npc.yaw);
        if (Math.hypot(forward, sideways) / DT > 5) worst.slip = Math.max(worst.slip, Math.abs(Math.atan2(sideways, forward)));
      }
      worst.faded = Math.max(worst.faded, 1 - npc.opacity);
      last.set(npc, { x, y, z, yaw: npc.yaw });
    }
  };
  return { worst, seen };
}

describe.each(['orca', 'sperm'] as const)('the company which comes to a sleeping %s', (species) => {
  it.each<[number, number?]>([[0.1], [0.5], [4], [5], [9], [1, 8], [1, 9.5]])('does not wake before the last one has arrived, pressed after %s and %s seconds', (seconds, again) => {
    const { sleep, clock, whales, run } = scene({ species });
    const tick = () => {
      stepClock(clock, DT);
      stepSleep(sleep, clock, DT, arrivalSeconds(sleep, species));
    };
    let speeds: number[] | undefined;
    const watch = () => {
      tick();
      if (sleep.phase !== 'sleeping') speeds ??= whales().map((npc) => npc.speed);
    };
    run(seconds, tick);
    wake(sleep, clock, arrivalSeconds(sleep, species));
    if (again !== undefined) {
      run(again - seconds, watch);
      wake(sleep, clock, arrivalSeconds(sleep, species));
    }
    run(20, watch);

    expect(speeds).toHaveLength(COMPANIONS[species]);
    expect(Math.max(...speeds!)).toBeLessThan(1);
  });

  it('waits on for the last one when it takes longer than first reckoned', () => {
    const { sleep, clock, whales, run } = scene({ species });
    let speeds: number[] | undefined;
    const tick = () => {
      stepClock(clock, DT);
      stepSleep(sleep, clock, DT, arrivalSeconds(sleep, species));
      if (sleep.phase !== 'sleeping') speeds ??= whales().map((npc) => npc.speed);
    };
    run(0.65, tick);
    wake(sleep, clock, 1);
    run(30, tick);

    expect(speeds).toHaveLength(COMPANIONS[species]);
    expect(Math.max(...speeds!)).toBeLessThan(1);
  });

  it('appears out of sight, and never by fading', () => {
    const { around, player, whales, run } = scene({ species });
    const known = new Set<Npc>();
    const { worst, seen } = track(whales);
    run(14, () => {
      seen();
      for (const npc of whales()) {
        if (known.has(npc)) continue;
        known.add(npc);
        expect(isHidden(around, npc.position, player.length * 0.5)).toBe(true);
      }
    });
    expect(known.size).toBe(COMPANIONS[species]);
    expect(worst.faded).toBe(0);
  });

  it('swims in without jumping, snapping round or sliding sideways', () => {
    const { whales, run } = scene({ species });
    const { worst, seen } = track(whales);
    run(14, seen);
    expect(worst.moved).toBeLessThan(30);
    expect(worst.turned).toBeLessThan(1.3);
    expect(worst.slip).toBeLessThan(0.4);
  });

  it('is settled by its places before the sleep ends', () => {
    const { around, player, sleep, whales, run } = scene({ species });
    run(13.5);
    expect([...sleep.company!.values()].map((s) => s.rest)).toEqual(whales().map(() => 1));
    for (const npc of whales()) {
      expect(Math.hypot(npc.position.x - around.player.x, npc.position.z - around.player.z)).toBeLessThan(player.length * 2.5);
      expect(Math.abs(wrapAngle(npc.yaw))).toBeLessThan(0.3);
    }
  });

  it.runIf(species === 'orca')('does not look like a row from the side', () => {
    const { around, player, whales, run } = scene({ species });
    run(13.5);
    const all = [...whales().map((w) => w.position), around.player];
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        for (let k = j + 1; k < all.length; k++) {
          const [a, b, c] = [all[i]!, all[j]!, all[k]!];
          const cross = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
          expect(cross / Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThan(player.length * 0.2);
        }
      }
    }
  });

  it('does not overlap, nor line up', () => {
    const { around, player, whales, run } = scene({ species });
    run(13.5);
    const all = [...whales().map((w) => w.position), around.player];
    for (const [i, a] of all.entries()) {
      for (const b of all.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeGreaterThan(player.length);
      }
    }
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        for (let k = j + 1; k < all.length; k++) {
          const [a, b, c] = [all[i]!, all[j]!, all[k]!];
          const cross = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
          expect(cross / Math.hypot(b.x - a.x, b.z - a.z)).toBeGreaterThan(player.length * 0.3);
        }
      }
    }
  });

  it('scatters and swims away on waking, without crossing behind the player', () => {
    const { around, player, sleep, whales, run } = scene({ species });
    run(13.5);
    const company = whales();
    const before = company.map((npc) => Math.hypot(npc.position.x, npc.position.z));
    wake(sleep, createClock());
    const { worst, seen } = track(whales);
    run(15, () => {
      seen();
      for (const npc of company) {
        if (npc.position.x < -player.length * 2) expect(Math.abs(npc.position.z)).toBeGreaterThan(player.length * 0.8);
      }
    });
    for (const [i, npc] of company.entries()) {
      expect(Math.hypot(npc.position.x - around.player.x, npc.position.z - around.player.z)).toBeGreaterThan(before[i]! + 25);
    }
    expect(new Set(company.map((npc) => Math.round(npc.yaw * 5))).size).toBeGreaterThan(1);
    expect(worst.moved).toBeLessThan(30);
    expect(worst.turned).toBeLessThan(1.3);
  });

  it('turns away those still on their way when woken early', () => {
    const { sleep, whales, run } = scene({ species });
    run(3);
    const coming = whales();
    wake(sleep, createClock());
    const { worst, seen } = track(whales);
    run(12, seen);
    expect(whales()).toHaveLength(coming.length);
    for (const npc of coming) expect(Math.hypot(npc.position.x, npc.position.z)).toBeGreaterThan(20);
    expect(worst.moved).toBeLessThan(30);
    expect(worst.turned).toBeLessThan(1.3);
    expect(worst.faded).toBe(0);
  });

  it('stays between the ground and the sea when the player sleeps under it', () => {
    const { sleep, whales, run } = scene({ species, y: -individualOf(species, 1).length * 0.8, ground: -60 });
    run(14, () => {
      for (const npc of whales()) {
        expect(npc.position.y).toBeLessThan(0);
        expect(npc.position.y).toBeGreaterThan(-60);
      }
    });
    wake(sleep, createClock());
    const { worst, seen } = track(whales);
    run(20, seen);
    expect(worst.moved).toBeLessThan(30);
  });

  it('keeps clear of the ground', () => {
    const { player, whales, run } = scene({ species, y: 100, ground: 90 });
    run(14, () => {
      for (const npc of whales()) expect(npc.position.y).toBeGreaterThan(90 + player.length * 0.4);
    });
  });
});

describe('gatherSleepers', () => {
  it('uses the whales of the same species already nearby, and calls only the rest', () => {
    const { sleep, whales, run, add } = scene();
    const near = add(2, 20, 30);
    const far = add(3, 1500, 0);
    run(13.5);
    expect(sleep.company!.get(near.individual)!.slot).toBe(1);
    expect(sleep.company!.has(far.individual)).toBe(false);
    expect(whales()).toHaveLength(COMPANIONS.orca + 1);
  });

  it('lets the nearby whales stop where they are when the species has no places', () => {
    const { sleep, whales, run, add } = scene({ species: 'humpback' });
    const near = add(2, 30, 30);
    run(6);
    expect(sleep.company!.get(near.individual)!.slot).toBe(0);
    expect(near.speed).toBeLessThan(0.1);
    expect(whales()).toHaveLength(1);
  });

  it('holds back their spouts while asleep', () => {
    const { herd, run, add } = scene();
    const whale = add(2, 20, 30);
    run(1);
    expect(whale.nextSpout).toBeGreaterThan(herd.time);
  });

  it('clears a far pod out of sight when the herd is full', () => {
    const { herd, whales, run, add } = scene();
    for (let i = 0; i < MAX_WHALES; i++) add(10 + i, -2000, i * 100, 'blue');
    run(5);
    expect(whales().filter((w) => w.individual.species === 'orca')).toHaveLength(COMPANIONS.orca);
    expect(whales()).toHaveLength(MAX_WHALES);
    expect(herd.pods.length).toBe(MAX_WHALES);
  });

  it('calls fewer when nothing can be cleared', () => {
    const { whales, run, add } = scene();
    for (let i = 0; i < MAX_WHALES - 1; i++) add(10 + i, 400, i * 60 - 800, 'blue');
    run(5);
    expect(whales()).toHaveLength(MAX_WHALES);
  });

  it('keeps those which stayed near for the next sleep', () => {
    const { sleep, whales, run } = scene();
    run(13.5);
    const first = whales();
    wake(sleep, createClock());
    run(0.2);
    startSleep(sleep, createClock(), 8);
    run(13.5);
    expect(whales()).toEqual(first);
  });
});

/** 体の中心から、体長の share 倍だけ頭の側へ進んだ点 */
function along({ position, yaw, pitch, individual }: Npc, share: number): Vec3 {
  const reach = share * individual.length;
  return {
    x: position.x + Math.cos(yaw) * Math.cos(pitch) * reach,
    y: position.y + Math.sin(pitch) * reach,
    z: position.z + Math.sin(yaw) * Math.cos(pitch) * reach,
  };
}

/** 点から、尾から頭までの体軸への距離 */
const fromBody = (point: Vec3, npc: Npc) => fromSight(point, along(npc, -0.5), along(npc, 0.5));

/** 点から、プレイヤーとカメラを結ぶ線分までの距離 */
function fromSight(point: Vec3, player: Vec3, camera: Vec3) {
  const d = { x: camera.x - player.x, y: camera.y - player.y, z: camera.z - player.z };
  const p = { x: point.x - player.x, y: point.y - player.y, z: point.z - player.z };
  const t = Math.min(1, Math.max(0, (p.x * d.x + p.y * d.y + p.z * d.z) / (d.x * d.x + d.y * d.y + d.z * d.z)));
  return Math.hypot(p.x - d.x * t, p.y - d.y * t, p.z - d.z * t);
}

describe.each(['orca', 'sperm'] as const)('%s company in harder places', (species) => {
  const { length } = individualOf(species, 1);

  it('does not pass through bodies when those nearby come from the other side', () => {
    for (let trial = 0; trial < 24; trial++) {
      const { around, whales, run, add } = scene({ species });
      for (let i = 0; i < 3; i++) {
        const angle = trial * 0.77 + i * 2.1;
        const radius = length * (2 + ((trial + i * 3) % 5));
        add(10 + i, Math.cos(angle) * radius, Math.sin(angle) * radius);
      }
      let time = 0;
      let closest = Infinity;
      run(14, () => {
        if ((time += DT) < 1) return;
        const all = [...whales().map((w) => w.position), around.player];
        for (const [i, a] of all.entries()) {
          for (const b of all.slice(i + 1)) closest = Math.min(closest, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
        }
      });
      expect(closest / length, `trial ${trial}`).toBeGreaterThan(0.6);
    }
  });

  it('keeps out of the line of sight while the camera circles', () => {
    const { around, run, whales } = scene({ species });
    const start = { x: around.view.x, z: around.view.z };
    let time = 0;
    run(14, () => {
      const angle = 0.12 * (time += DT);
      // 眠る間のカメラは 30 から 40 へ離れる
      const pull = 1 + Math.min(1, time / 4) / 3;
      Object.assign(around.view, {
        x: (start.x * Math.cos(angle) - start.z * Math.sin(angle)) * pull,
        z: (start.x * Math.sin(angle) + start.z * Math.cos(angle)) * pull,
        dx: 0.958 * Math.cos(angle),
        dz: 0.958 * Math.sin(angle),
      });
      // 眠る姿勢に入った後の定位置は、どこかの向きから必ず重なる
      if (time > 7) return;
      for (const npc of whales()) expect(fromSight(npc.position, around.player, around.view)).toBeGreaterThan(length * 0.6);
    });
  });

  it('does not pass through the camera when woken early', () => {
    const hits: string[] = [];
    for (const look of [0, 0.7, -0.7, 1.57]) {
      for (const seconds of [2, 3, 4, 4.5, 5, 5.5, 6]) {
        for (const seed of [1, 2, 3]) {
          const { around, sleep, whales, run } = scene({ species, look, seed });
          run(seconds);
          wake(sleep, createClock());
          let nearest = Infinity;
          run(4, () => {
            for (const npc of whales()) nearest = Math.min(nearest, fromBody(around.view, npc));
          });
          if (nearest < length * 0.3) hits.push(`look ${look} ${seconds}s seed ${seed}: ${(nearest / length).toFixed(2)}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it('does not pass through the camera swinging round from behind when woken early', () => {
    const hits: string[] = [];
    for (const look of [Math.PI, -1.57]) {
      for (const seconds of [3, 3.5, 4, 4.5, 5, 5.5, 6]) {
        for (const seed of [1, 2, 3, 4, 5, 6]) {
          const { around, sleep, whales, run } = scene({ species, look, seed });
          run(seconds);
          wake(sleep, createClock());
          let nearest = Infinity;
          run(8, () => {
            for (const npc of whales()) nearest = Math.min(nearest, fromBody(around.view, npc));
          });
          if (nearest < length * 0.3) hits.push(`look ${look} ${seconds}s seed ${seed}: ${(nearest / length).toFixed(2)}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it('does not pass through the camera when woken under water after a full sleep', () => {
    const hits: string[] = [];
    for (const degrees of [150, 165, 180]) {
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const { around, sleep, whales, run } = scene({ species, y: -25, ground: -150, look: (degrees * Math.PI) / 180, seed });
        run(14);
        wake(sleep, createClock());
        let nearest = Infinity;
        run(4, () => {
          for (const npc of whales()) nearest = Math.min(nearest, fromBody(around.view, npc));
        });
        if (nearest < length * 0.3) hits.push(`${degrees} seed ${seed}: ${(nearest / length).toFixed(2)}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('does not slide tail first on the way in', () => {
    const slid: string[] = [];
    for (const degrees of [-150, -135]) {
      for (const seed of [1, 2, 3, 4]) {
        const { around, whales, run } = scene({ species, look: (degrees * Math.PI) / 180, seed });
        const before = new Map<Npc, Vec3>();
        const sliding = new Map<Npc, number>();
        run(14, () => {
          for (const npc of whales()) {
            const last = before.get(npc);
            before.set(npc, { ...npc.position });
            if (!last || isHidden(around, npc.position, npc.individual.length / 2)) continue;
            const dx = npc.position.x - last.x;
            const dz = npc.position.z - last.z;
            const off = Math.abs(wrapAngle(Math.atan2(dz, dx) - npc.yaw));
            if (Math.hypot(dx, dz) > 5 * DT && off > 1) sliding.set(npc, (sliding.get(npc) ?? 0) + DT);
          }
        });
        const longest = Math.max(0, ...sliding.values());
        if (longest > 0.3) slid.push(`${degrees} seed ${seed}: ${longest.toFixed(2)}s`);
      }
    }
    expect(slid).toEqual([]);
  });

  it('turns back without sliding sideways when one nearby is ahead', () => {
    const slid: string[] = [];
    for (const degrees of [-75, -45, -15, 15, 45, 75]) {
      for (const far of [2, 5]) {
        for (const heading of [0, Math.PI]) {
          const { herd, sleep, whales, run } = scene({ species });
          const angle = (degrees * Math.PI) / 180;
          const at = { x: Math.cos(angle) * far * length, y: 100, z: Math.sin(angle) * far * length };
          createPod(herd, individualOf(species, 20), at, heading);
          const npc = whales()[0]!;
          let last: Vec3 | undefined;
          let time = 0;
          run(14, () => {
            if (last) {
              const dx = npc.position.x - last.x;
              const dz = npc.position.z - last.z;
              const off = Math.abs(wrapAngle(Math.atan2(dz, dx) - npc.yaw));
              if (Math.hypot(dx, dz) > 5 * DT && off > 0.7) time += DT;
            }
            last = { ...npc.position };
          });
          const rest = sleep.company!.get(npc.individual)!.rest;
          if (time > 0.35 || rest < 0.5) slid.push(`${degrees} ${far}L ${heading}: ${time.toFixed(2)}s rest ${rest.toFixed(1)}`);
        }
      }
    }
    expect(slid).toEqual([]);
  });

  it('gets to its place from whichever way it was heading', () => {
    const stuck: string[] = [];
    for (const degrees of [-165, -30, 0, 30, 165]) {
      for (const far of [1.5, 2, 4]) {
        for (const [heading, count] of [[Math.PI / 2, 1], [-Math.PI / 2, 1], [Math.PI / 2, 2], [-Math.PI / 2, 2]] as const) {
          const { herd, sleep, whales, run } = scene({ species });
          for (let i = 0; i < count; i++) {
            const angle = (degrees * Math.PI) / 180 + i * 0.5;
            const at = { x: Math.cos(angle) * far * length, y: 100, z: Math.sin(angle) * far * length };
            createPod(herd, individualOf(species, 20 + i), at, heading);
          }
          const near = whales().slice();
          run(14);
          if (near.some((npc) => sleep.company!.get(npc.individual)!.rest < 0.5)) stuck.push(`${degrees} ${far}L ${heading.toFixed(2)} x${count}`);
        }
      }
    }
    expect(stuck).toEqual([]);
  });

  it('does not wag from side to side on its way to its place', () => {
    const wagged: string[] = [];
    for (const [degrees, far, heading] of [[-135, 3, -Math.PI / 2], [135, 1.5, 0]] as const) {
      const { herd, whales, run } = scene({ species });
      for (let i = 0; i < 2; i++) {
        const angle = (degrees * Math.PI) / 180 + i * 0.5;
        const at = { x: Math.cos(angle) * far * length, y: 100, z: Math.sin(angle) * far * length };
        createPod(herd, individualOf(species, 20 + i), at, heading);
      }
      const near = whales().slice();
      const turning = new Map<Npc, { way: number; flips: number[] }>();
      let time = 0;
      run(14, () => {
        time += DT;
        for (const npc of near) {
          const state = turning.get(npc) ?? { way: 0, flips: [] };
          turning.set(npc, state);
          const way = Math.abs(npc.yawRate) > 0.3 ? Math.sign(npc.yawRate) : 0;
          if (way !== 0 && state.way !== 0 && way !== state.way) state.flips.push(time);
          if (way !== 0) state.way = way;
        }
      });
      for (const { flips } of turning.values()) {
        const most = Math.max(0, ...flips.map((at) => flips.filter((t) => t >= at && t < at + 1).length));
        if (most > 3) wagged.push(`${degrees} ${far}L: ${most} flips in a second`);
      }
    }
    expect(wagged).toEqual([]);
  });

  it('brings the whole company whichever way the camera looks', () => {
    const short: string[] = [];
    for (let degrees = -180; degrees < 180; degrees += 30) {
      const { whales, run } = scene({ species, look: (degrees * Math.PI) / 180 });
      run(16);
      if (whales().length < COMPANIONS[species]) short.push(`${degrees}: ${whales().length}`);
    }
    expect(short).toEqual([]);
  });

  it('has everyone in place when the sleeper starts to wake by itself', () => {
    const late: string[] = [];
    for (let degrees = -180; degrees < 180; degrees += 30) {
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const { sleep, clock, whales, run } = scene({ species, seed, look: (degrees * Math.PI) / 180 });
        let left: number | null = null;
        run(15, () => {
          stepClock(clock, DT);
          stepSleep(sleep, clock, DT);
          if (sleep.phase !== 'sleeping') left ??= arrivalSeconds(sleep, species);
        });
        if (left !== 0 || whales().length < COMPANIONS[species]) late.push(`${degrees} seed ${seed}: ${left}s, ${whales().length}`);
      }
    }
    expect(late).toEqual([]);
  });

  it.runIf(species === 'sperm')('brings everyone when roused early, as it can wait for them', () => {
    // この向きとシードでは、眠りの長さのうちに来られる道が 1 頭ぶん見つからない
    for (const seed of [3, 5, 6]) {
      const { sleep, clock, whales, run } = scene({ species, seed, look: (-165 * Math.PI) / 180 });
      const tick = () => {
        stepClock(clock, DT);
        stepSleep(sleep, clock, DT, arrivalSeconds(sleep, species));
      };
      run(1, tick);
      wake(sleep, clock, arrivalSeconds(sleep, species));
      run(25, tick);
      expect(whales(), `seed ${seed}`).toHaveLength(COMPANIONS[species]);
    }
  });

  it('keeps the bodies apart while they are on their way', () => {
    const touching: string[] = [];
    for (let seed = 1; seed <= 20; seed++) {
      const { whales, run } = scene({ species, seed, look: 0 });
      let closest = Infinity;
      run(14, () => {
        const all = whales();
        for (const [i, a] of all.entries()) {
          for (const b of all.slice(i + 1)) {
            for (let k = -5; k <= 5; k++) closest = Math.min(closest, fromBody(along(a, k / 10), b));
          }
        }
      });
      if (closest < length * 0.2) touching.push(`seed ${seed}: ${(closest / length).toFixed(2)}`);
    }
    expect(touching).toEqual([]);
  });

  it('swims over a mountain, not into it, after waking', () => {
    for (const heading of [0, 1.5, 3, 4.5]) {
      const slope = (x: number, z: number) =>
        Math.max(0, (x * Math.cos(heading) + z * Math.sin(heading)) * 2 + 140);
      const { herd, around, sleep, whales, player, run } = scene({ species, y: 180, ground: slope });
      run(13.5);
      wake(sleep, createClock());
      let lowest = Infinity;
      run(25, () => {
        for (const npc of whales()) lowest = Math.min(lowest, npc.position.y - slope(npc.position.x, npc.position.z));
      });
      expect(lowest, `${heading}`).toBeGreaterThan(player.length * 0.3);
      expect(herd.pods.length).toBeGreaterThan(0);
      expect(around.player.y).toBe(180);
    }
  });

  it('does not rise out of the land beside the sea', () => {
    const shore = (x: number) => (x < -length * 3 ? 45 : -60);
    const { whales, run } = scene({ species, y: -length * 0.8, ground: shore });
    run(14, () => {
      for (const npc of whales()) expect(npc.position.y).toBeGreaterThan(shore(npc.position.x));
    });
  });

  it('does not come back to swim alongside after leaving', () => {
    const { herd, around, sleep, run } = scene({ species });
    run(13.5);
    wake(sleep, createClock());
    around.player.speed = 8;
    run(90, () => {
      around.player.x += 8 * DT;
      expect(herd.pods.every((pod) => !pod.company)).toBe(true);
    });
  });
});

describe('gatherSleepers in corners', () => {
  it.each([0, 1.57, Math.PI])('foresees where the camera goes on waking after looking %d rad aside', (look) => {
    const { around, sleep, run } = scene({ look });
    run(3);
    const eye = () => ({ x: around.view.x - around.player.x, y: around.view.y - around.player.y, z: around.view.z - around.player.z });
    const from = eye();
    wake(sleep, createClock());
    for (const time of [0.5, 1, 1.5]) {
      run(0.5);
      const seen = eye();
      const foreseen = eyeAfterWaking(from, around, time);
      expect(Math.abs(foreseen.y - seen.y), `${time}s`).toBeLessThan(5);
    }
  });

  it('tries out the way to leave over the same floor as the herd swims', () => {
    const { around, add } = scene({ y: -13 });
    const npc = add(2, 20, 30);
    const shore: FloorHeight = (x) => (x < -100 ? 45 : -60);
    const path = rehearse(npc, { kind: 'depart', course: 0.5, rise: 0, time: 0 }, around, shore);
    expect(path.at(-1)!.y + around.player.y).toBeGreaterThan(0);
  });

  it.each([
    ['mother', 12, 30],
    ['calf', 30, 12],
  ])('keeps a calf with its mother on waking when the %s is nearer', (_, motherAt, calfAt) => {
    const { herd, sleep, run, add } = scene();
    const mother = add(2, motherAt, 20);
    const calf = add(3, calfAt, 30);
    const pod = herd.pods[0]!;
    herd.pods.length = 1;
    pod.whales.push(calf);
    calf.behavior = { kind: 'calf', mother, side: 1, playing: false, until: Infinity };
    run(5);
    wake(sleep, createClock());
    run(0.1);
    expect(sleep.company!.has(calf.individual)).toBe(false);
    expect(mother.behavior.kind).toBe('depart');
    const home = herd.pods.find((p) => p.whales.includes(mother))!;
    expect(home.whales).toContain(calf);
    expect(calf.behavior.kind).toBe('calf');
  });

  it('survives a frame which takes no time', () => {
    const { around, player, sleep, herd, whales, run } = scene();
    run(3);
    gatherSleepers(sleep, herd, around, player, () => -200, 0);
    run(1);
    for (const npc of whales()) expect(Number.isFinite(npc.position.x + npc.yaw + npc.pitch)).toBe(true);
  });

  it('clears a pod out of sight which is not very far when the herd is full', () => {
    const { whales, run, add } = scene();
    for (let i = 0; i < MAX_WHALES; i++) add(10 + i, -700, i * 40 - 500, 'blue');
    run(6);
    expect(whales().filter((w) => w.individual.species === 'orca')).toHaveLength(COMPANIONS.orca);
  });
});
