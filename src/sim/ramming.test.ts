import { describe, expect, it } from 'vitest';
import { createHerd, createSurroundings, minimumGap, stepHerd, type Npc } from './herd';

const DT = 1 / 30;

/** 一番近いクジラを全速で追い回すプレイヤー */
function harass(seed: number) {
  const herd = createHerd(seed);
  const around = createSurroundings(14);
  const { player } = around;
  player.speed = 28;
  const last = new Map<number, { x: number; y: number; z: number }>();
  const distance = ({ position }: Npc) =>
    Math.hypot(position.x - player.x, position.y - player.y, position.z - player.z);
  let fastest = 0;
  let closest = Infinity;
  const strength = new Map<number, number>();
  /** 泳ぎの強さが 1 ティックで変わった量の最大 */
  let jolt = 0;
  for (let i = 0; i < 600 / DT; i++) {
    const [target] = herd.pods.flatMap((pod) => pod.whales).sort((a, b) => distance(a) - distance(b));
    if (target) {
      player.yaw = Math.atan2(target.position.z - player.z, target.position.x - player.x);
      player.climb = Math.max(-6, Math.min(6, target.position.y - player.y));
      player.y += player.climb * DT;
    }
    player.x += Math.cos(player.yaw) * player.speed * DT;
    player.z += Math.sin(player.yaw) * player.speed * DT;
    stepHerd(herd, around, DT, () => 0);
    player.x += herd.nudge.x;
    player.y += herd.nudge.y;
    player.z += herd.nudge.z;
    for (const pod of herd.pods) {
      for (const whale of pod.whales) {
        const before = last.get(whale.id);
        const { x, y, z } = whale.position;
        if (before) fastest = Math.max(fastest, Math.hypot(x - before.x, y - before.y, z - before.z) / DT);
        last.set(whale.id, { x, y, z });
        jolt = Math.max(jolt, Math.abs(whale.swimStrength - (strength.get(whale.id) ?? whale.swimStrength)));
        strength.set(whale.id, whale.swimStrength);
        closest = Math.min(closest, distance(whale) / minimumGap(whale.individual.length, player.length));
      }
    }
  }
  return { fastest, closest, jolt };
}

describe('a player swimming into whales at full speed', () => {
  it.each([1, 2, 3, 4, 5])('makes them swim out of the way instead of flinging them (seed %i)', (seed) => {
    const { fastest, closest, jolt } = harass(seed);
    expect(jolt).toBeLessThan(0.08);
    expect(fastest).toBeLessThan(35);
    expect(closest).toBeGreaterThan(0.95);
  });
});
