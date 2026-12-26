import { describe, expect, it } from 'vitest';
import { individualOf } from '../whale/individual';
import type { FloorHeight, Vec3 } from './flight';
import type { SpeciesId } from '../whale/species';
import { createHerd, createPod, createSurroundings, isHidden, MAX_WHALES, stepHerd, type Npc } from './herd';
import { wrapAngle } from './math';
import { COMPANIONS, createSleep, startSleep, wake } from './sleep';
import { gatherSleepers } from './sleepCompany';
import { createClock } from './time';

const DT = 1 / 30;

function scene({ species = 'orca' as SpeciesId, y = 100, ground = -200 as number | FloorHeight } = {}) {
  const herd = createHerd(1);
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
  startSleep(sleep, createClock(), 8);
  const whales = () => herd.pods.flatMap((pod) => pod.whales);
  const run = (seconds: number, seen: () => void = () => {}) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      stepHerd(herd, around, DT, floor);
      gatherSleepers(sleep, herd, around, player, seabed, DT);
      seen();
    }
  };
  const add = (seed: number, x: number, z: number, kind: SpeciesId = species) =>
    createPod(herd, individualOf(kind, seed), { x, y, z }, 0).whales[0]!;
  return { herd, around, player, sleep, whales, run, add };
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

  it('neither hits the camera nor crosses in front of it when woken early', () => {
    for (const seconds of [2, 3, 4, 4.5, 5, 5.5, 6]) {
      const { around, sleep, whales, run } = scene({ species });
      run(seconds);
      wake(sleep, createClock());
      const from = { ...around.view };
      let time = 0;
      let crossed = Infinity;
      let nearest = Infinity;
      run(8, () => {
        time += DT;
        // bedtime と同じく、起きるとカメラは少し近づいて低くなる
        const near = 0.75 + 0.25 * Math.exp(-time / 0.6);
        const eye = { x: from.x * near, y: around.player.y + (from.y - around.player.y) * near, z: 0 };
        for (const npc of whales()) {
          const { x, y, z } = npc.position;
          nearest = Math.min(nearest, Math.hypot(x - eye.x, y - eye.y, z));
          if (time > 1.5) crossed = Math.min(crossed, fromSight(npc.position, around.player, eye));
        }
      });
      expect(crossed / length, `sight ${seconds}s`).toBeGreaterThan(0.6);
      expect(nearest / length, `camera ${seconds}s`).toBeGreaterThan(0.75);
    }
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
