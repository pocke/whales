import { describe, expect, it } from 'vitest';
import type { SpeciesId } from '../whale/species';
import { createTrail, recall, slotPosition } from './company';
import { createCamera } from './camera';
import { createHerd, createSurroundings, minimumGap, observe, stepHerd, type Herd, type Surroundings } from './herd';
import { wrapAngle } from './math';
import { createTerrain } from './terrain';
import { createWorld, stepWorld } from './world';

const DT = 1 / 20;

/** 指定の種の 3 頭以上の群れだけを残し、プレイヤーをその横に置く */
function scene(species: SpeciesId, player: SpeciesId = species) {
  const around = createSurroundings(8, player);
  let herd!: Herd;
  const wanted = () => herd.pods.find((pod) => pod.species === species && pod.whales.length >= 3);
  for (let seed = 1; !herd || !wanted(); seed++) {
    herd = createHerd(seed);
    stepHerd(herd, around, DT, () => 0);
  }
  const pod = wanted()!;
  herd.pods = [pod];
  herd.nextSpawn = herd.lastEncounter = Infinity;
  const { position, yaw } = pod;
  const beside = pod.radius + 25;
  Object.assign(around.player, {
    x: position.x - Math.sin(yaw) * beside,
    y: position.y,
    z: position.z + Math.cos(yaw) * beside,
    yaw,
    speed: Math.hypot(pod.velocity.x, pod.velocity.z) || 8,
  });
  return { herd, around, pod };
}

function swim(
  herd: Herd,
  around: Surroundings,
  seconds: number,
  { turn = 0, pitch = 0, dt = DT, each = (_: number) => {} } = {},
) {
  const { player } = around;
  const DT = dt;
  for (let i = 0; i < seconds / DT; i++) {
    player.yaw = wrapAngle(player.yaw + turn * DT);
    player.turn = turn;
    player.pitch = pitch;
    player.roll = turn * 0.6;
    player.climb = Math.sin(pitch) * player.speed;
    player.x += Math.cos(player.yaw) * player.speed * DT;
    player.y += player.climb * DT;
    player.z += Math.sin(player.yaw) * player.speed * DT;
    stepHerd(herd, around, DT, () => -1000);
    player.x += herd.nudge.x;
    player.y += herd.nudge.y;
    player.z += herd.nudge.z;
    each(i * DT);
  }
}

describe('swimming with a pod', () => {
  it('is accepted after a while by a pod of the same species', () => {
    const { herd, around, pod } = scene('orca');
    swim(herd, around, 5);
    expect(pod.company).toBeUndefined();
    swim(herd, around, 25);
    expect(pod.company).toBeDefined();
  });

  it('stops another pod from matching once one has accepted the player', () => {
    const { herd, around, pod } = scene('orca');
    swim(herd, around, 30);
    expect(pod.company).toBeDefined();
    const other = { ...pod, company: undefined, near: 6, whales: pod.whales.map((w) => ({ ...w, position: { ...w.position } })) };
    herd.pods.push(other);
    swim(herd, around, 1);
    expect(other.near).toBe(0);
  });

  it('is not accepted by a pod of another species', () => {
    const { herd, around, pod } = scene('narwhal', 'orca');
    swim(herd, around, 40);
    expect(pod.company).toBeUndefined();
  });

  it.each(['blue', 'humpback', 'sperm', 'orca', 'narwhal'] as const)(
    'keeps a place for the player while they turn at cruising speed (%s)',
    (species) => {
      const { herd, around, pod } = scene(species);
      swim(herd, around, 30);
      around.player.speed = 14;
      swim(herd, around, 20, { turn: 0.05 });
      swim(herd, around, 20);
      expect(pod.company).toBeDefined();
      const place = slotPosition(pod);
      const { player } = around;
      expect(Math.hypot(place.x - player.x, place.y - player.y, place.z - player.z)).toBeLessThan(40);
      for (const whale of pod.whales) {
        expect(Math.cos(whale.yaw - player.yaw)).toBeGreaterThan(0.9);
        expect(Math.abs(whale.speed - 14)).toBeLessThan(5);
        expect(Math.hypot(whale.position.x - player.x, whale.position.y - player.y, whale.position.z - player.z)).toBeGreaterThan(
          minimumGap(whale.individual.length, player.length) * 0.95,
        );
      }
    },
  );

  it('ends by itself when the player swims away', () => {
    const { herd, around, pod } = scene('orca');
    swim(herd, around, 30);
    around.player.speed = 28;
    around.player.yaw += Math.PI / 2;
    swim(herd, around, 30);
    expect(pod.company).toBeUndefined();
  });

  it('lets orcas copy the movements of an orca player one after another', () => {
    const { herd, around, pod } = scene('orca');
    swim(herd, around, 40);
    const started = pod.whales.map(() => Infinity);
    swim(herd, around, 6, {
      pitch: 0.4,
      each: (time) => {
        pod.whales.forEach((w, i) => {
          if (w.behavior.kind === 'swim' && w.pitch > 0.2) started[i] = Math.min(started[i], time);
        });
      },
    });
    const times = started.filter((_, i) => pod.whales[i].behavior.kind === 'swim');
    expect(Math.min(...times)).toBeGreaterThan(0.3);
    expect(Math.max(...times)).toBeLessThan(5);
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThan(times[i - 1] + 0.2);
  });

  it('lets the orcas start to rise one after another', () => {
    const { herd, around, pod } = scene('orca');
    swim(herd, around, 40);
    const adults = pod.whales.filter((w) => w.behavior.kind === 'swim');
    const from = adults.map((w) => w.position.y);
    const risen = adults.map(() => Infinity);
    swim(herd, around, 10, {
      pitch: 0.4,
      each: (time) =>
        adults.forEach((w, i) => {
          if (w.position.y - from[i] > 3) risen[i] = Math.min(risen[i], time);
        }),
    });
    for (let i = 1; i < risen.length; i++) expect(risen[i]).toBeGreaterThan(risen[i - 1] + 0.2);
  });

  it.each(['orca', 'humpback', 'narwhal'] as const)('does not make the whales tremble (%s)', (species) => {
    const { herd, around, pod } = scene(species);
    around.player.speed = species === 'orca' ? 12 : 8.5;
    const yaw = pod.whales.map((w) => w.yaw);
    const step = pod.whales.map(() => 0);
    const flips = pod.whales.map(() => 0);
    let worst = 0;
    swim(herd, around, 40, {
      dt: 1 / 60,
      each: () =>
        pod.whales.forEach((w, i) => {
          const next = wrapAngle(w.yaw - yaw[i]);
          flips[i] = next * step[i] < -1e-8 ? flips[i] + 1 : 0;
          worst = Math.max(worst, flips[i]);
          yaw[i] = w.yaw;
          step[i] = next;
        }),
    });
    expect(pod.company).toBeDefined();
    expect(worst).toBeLessThan(8);
  });

  it('keeps together through a full turn made with the keys', () => {
    const { herd, around, pod } = scene('orca');
    swim(herd, around, 30);
    let together = true;
    swim(herd, around, 6, { turn: 0.6, each: () => (together &&= pod.company !== undefined) });
    swim(herd, around, 15, { each: () => (together &&= pod.company !== undefined) });
    expect(together).toBe(true);
    for (const whale of pod.whales) expect(Math.cos(whale.yaw - around.player.yaw)).toBeGreaterThan(0.9);
  });

  it('stops copying the player once it is leaving', () => {
    const { herd, around, pod } = scene('orca');
    swim(herd, around, 30);
    // よける動きが混ざらないように、群れの上で向きを変える
    around.player.y += 100;
    around.player.yaw += 2;
    swim(herd, around, 1.9);
    expect(pod.company).toBeDefined();
    for (const whale of pod.whales) expect(Math.abs(wrapAngle(whale.yaw - pod.yaw))).toBeLessThan(0.3);
  });

  it.each(['blue', 'humpback', 'sperm', 'orca', 'narwhal'] as const)(
    'is joined by swimming alongside at cruising speed (%s)',
    (species) => {
      const { herd, around, pod } = scene(species);
      around.player.speed = 14;
      swim(herd, around, 30);
      expect(pod.company).toBeDefined();
    },
  );

  it.each([
    ['crossing its way', 1.3, 14],
    ['coming the other way', Math.PI, 8],
    ['rushing by', 0, 28],
  ])('is not joined by %s', (_, angle, speed) => {
    const { herd, around, pod } = scene('orca');
    const { player } = around;
    player.speed = speed;
    player.yaw += angle;
    // 5 秒後に群れのすぐそばを通る
    player.x = pod.position.x - Math.cos(player.yaw) * speed * 5 + 30;
    player.z = pod.position.z - Math.sin(player.yaw) * speed * 5 + 30;
    let joined = false;
    let nearest = Infinity;
    swim(herd, around, 30, {
      each: () => {
        joined ||= pod.company !== undefined;
        for (const w of pod.whales) {
          nearest = Math.min(nearest, Math.hypot(w.position.x - player.x, w.position.y - player.y, w.position.z - player.z));
        }
      },
    });
    expect(nearest).toBeLessThan(90);
    expect(joined).toBe(false);
  });

  it.each(['blue', 'humpback', 'orca'] as const)('makes room smoothly instead of pushing the player (%s)', (species) => {
    const { herd, around, pod } = scene(species);
    const { player } = around;
    player.speed = 14;
    swim(herd, around, 40);
    expect(pod.company).toBeDefined();
    player.speed = 18;
    const target = pod.whales[0];
    let shove = 0;
    let closest = Infinity;
    let together = 0;
    for (let i = 0; i < 15 / DT; i++) {
      const toward = wrapAngle(Math.atan2(target.position.z - player.z, target.position.x - player.x) - pod.yaw);
      player.yaw = wrapAngle(pod.yaw + Math.max(-0.65, Math.min(0.65, toward)));
      player.y += Math.max(-4, Math.min(4, target.position.y - player.y)) * DT;
      player.x += Math.cos(player.yaw) * player.speed * DT;
      player.z += Math.sin(player.yaw) * player.speed * DT;
      stepHerd(herd, around, DT, () => -1000);
      player.x += herd.nudge.x;
      player.y += herd.nudge.y;
      player.z += herd.nudge.z;
      shove = Math.max(shove, Math.hypot(herd.nudge.x, herd.nudge.y, herd.nudge.z) / DT);
      const gap = minimumGap(target.individual.length, player.length);
      const d = Math.hypot(target.position.x - player.x, target.position.y - player.y, target.position.z - player.z);
      closest = Math.min(closest, d / gap);
      if (pod.company) together += DT;
    }
    expect(together).toBeGreaterThan(12);
    expect(closest).toBeLessThan(2);
    expect(closest).toBeGreaterThan(0.95);
    expect(shove).toBeLessThan(2);
  });

  it.each([
    ['turns away', (around: Surroundings) => (around.player.yaw += 2)],
    ['speeds away', (around: Surroundings) => (around.player.speed = 28)],
  ])('lets the player go without chasing when the player %s', (_, leave) => {
    const { herd, around, pod } = scene('orca');
    swim(herd, around, 30);
    expect(pod.company).toBeDefined();
    const course = pod.yaw;
    leave(around);
    swim(herd, around, 4);
    expect(pod.company).toBeUndefined();
    expect(Math.abs(wrapAngle(pod.yaw - course))).toBeLessThan(1);
  });

  it.each(['orca', 'humpback', 'blue'] as const)('climbs over mountains without jumping (%s)', (species) => {
    const terrain = createTerrain(1);
    const peaks: { height: number; x: number; z: number }[] = [];
    for (let x = -40000; x < 40000; x += 1000) {
      for (let z = -40000; z < 40000; z += 1000) peaks.push({ height: terrain.height(x, z), x, z });
    }
    peaks.sort((a, b) => b.height - a.height);
    for (const peak of [peaks[0], peaks[20], peaks[40]]) {
      const { herd, around, pod } = scene(species);
      around.player.speed = 8.5;
      swim(herd, around, 30);
      expect(pod.company).toBeDefined();
      // 群れごと、頂の 3000m 手前の空へ移して、下げ舵のまま山へ向かう
      const { player } = around;
      const ahead = { x: peak.x - Math.cos(player.yaw) * 3000, z: peak.z - Math.sin(player.yaw) * 3000 };
      const shift = { x: ahead.x - player.x, z: ahead.z - player.z };
      const floor = (x: number, z: number) => Math.max(0, terrain.height(x, z));
      const height = floor(ahead.x, ahead.z) + 150;
      const rise = height - player.y;
      for (const moved of [player, pod.position, ...pod.whales.map((w) => w.position)]) {
        moved.x += shift.x;
        moved.y += rise;
        moved.z += shift.z;
      }
      pod.altitude = pod.position.y;
      const world = createWorld();
      const camera = createCamera(world.whale, 1);
      const { whale, origin } = world;
      const { length } = player;
      origin.x = player.x;
      origin.z = player.z;
      whale.position.y = player.y;
      whale.yaw = whale.targetYaw = player.yaw;
      const before = pod.whales.map((w) => w.position.y);
      let fastest = 0;
      let together = true;
      for (let i = 0; i < 300 / DT; i++) {
        stepWorld(world, { turn: 0, climb: -0.8, throttle: 0 }, DT, floor);
        observe(around, world, camera);
        player.length = length;
        stepHerd(herd, around, DT, floor);
        whale.position.x += herd.nudge.x;
        whale.position.y += herd.nudge.y;
        whale.position.z += herd.nudge.z;
        together &&= pod.company !== undefined;
        pod.whales.forEach((w, j) => {
          // 移した直後は定位置へ集まり直すので数えない
          if (i * DT > 10) fastest = Math.max(fastest, Math.abs(w.position.y - before[j]) / DT);
          before[j] = w.position.y;
        });
      }
      expect(together).toBe(true);
      expect(fastest).toBeLessThan(18);
    }
  }, 120_000);
});

describe('the trail of the player', () => {
  it('is read smoothly between its samples', () => {
    const trail = createTrail();
    Object.assign(trail.samples[0], { time: 1, yaw: 3.1, y: 10, climb: 0 });
    Object.assign(trail.samples[1], { time: 1.1, yaw: -3.1, y: 12, climb: 2 });
    trail.next = 2;
    const middle = recall(trail, 1.05);
    expect(Math.abs(middle.yaw)).toBeCloseTo(Math.PI, 5);
    expect(middle.y).toBeCloseTo(11);
  });
});
