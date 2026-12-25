import { describe, expect, it } from 'vitest';
import type { SpeciesId } from '../whale/species';
import { slotPosition } from './company';
import { createHerd, createSurroundings, minimumGap, stepHerd, type Herd, type Surroundings } from './herd';
import { wrapAngle } from './math';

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
  { turn = 0, pitch = 0, each = (_: number) => {} } = {},
) {
  const { player } = around;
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
});
