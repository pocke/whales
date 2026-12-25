import type { Individual } from '../whale/individual';
import type { FloorHeight, Vec3 } from './flight';
import type { Herd, Npc } from './herd';
import { approach, clamp, wrapAngle } from './math';
import { COMPANIONS, restingPose, type Sleep } from './sleep';
import type { World } from './world';

/** この体長の何倍かより近くにいる同じ種の仲間も、一緒に眠る */
const NEARBY = 8;
/** 定位置へ寄るときの速さの上限 (m/s)。プレイヤーの巡航より遅くする */
const MAX_APPROACH = 12;
const TURN_RATE = 1.2;

const velocities = new WeakMap<Npc, Vec3>();

function choose(herd: Herd, at: Vec3, player: Individual) {
  const distance = ({ position }: Npc) => Math.hypot(position.x - at.x, position.z - at.z);
  const near = herd.pods
    .flatMap((pod) => pod.whales)
    .filter((npc) => npc.individual.species === player.species && distance(npc) < player.length * NEARBY)
    .sort((a, b) => distance(a) - distance(b));
  const slots = COMPANIONS[player.species];
  for (const npc of near) {
    velocities.set(npc, {
      x: Math.cos(npc.yaw) * npc.speed,
      y: npc.climb,
      z: Math.sin(npc.yaw) * npc.speed,
    });
    if (npc.behavior.kind === 'leap') npc.behavior = { kind: 'swim' };
  }
  return new Map(near.map((npc, i) => [npc.individual, i < slots ? i + 1 : 0]));
}

/**
 * 一緒に眠る仲間を、群れのシミュレーションの上で定位置へ泳がせる。stepHerd の後に呼ぶ。
 * 起き始めたら手を離すので、仲間はその場所から泳ぎ出す
 */
export function gatherSleepers(
  sleep: Sleep,
  herd: Herd,
  { whale, origin }: World,
  player: Individual,
  floor: FloorHeight,
  dt: number,
): void {
  if (sleep.phase !== 'sleeping') return;
  const at = { x: whale.position.x + origin.x, y: whale.position.y, z: whale.position.z + origin.z };
  const company = (sleep.company ??= choose(herd, at, player));
  const cos = Math.cos(whale.yaw);
  const sin = Math.sin(whale.yaw);
  for (const pod of herd.pods) {
    for (const npc of pod.whales) {
      const slot = company.get(npc.individual);
      const velocity = velocities.get(npc);
      if (slot === undefined || !velocity) continue;
      const { position } = npc;
      const pose = restingPose(player.species, slot, sleep.time);
      // slot 0 は定位置が無いので、その場で止まる
      const goal =
        slot === 0
          ? position
          : {
              x: at.x + (cos * pose.forward - sin * pose.right) * player.length,
              y: at.y + pose.up * player.length,
              z: at.z + (sin * pose.forward + cos * pose.right) * player.length,
            };
      const toward = { x: goal.x - position.x, y: goal.y - position.y, z: goal.z - position.z };
      const distance = Math.hypot(toward.x, toward.y, toward.z);
      const speed = distance > 0 ? Math.min(MAX_APPROACH, distance * 0.8) / distance : 0;
      for (const axis of ['x', 'y', 'z'] as const) {
        velocity[axis] = approach(velocity[axis], toward[axis] * speed, dt, 1);
      }
      const excess = Math.max(1, Math.hypot(velocity.x, velocity.y, velocity.z) / MAX_APPROACH);
      position.x += (velocity.x / excess) * dt;
      position.z += (velocity.z / excess) * dt;
      const lowest = floor(position.x, position.z) + npc.individual.length * 0.6;
      position.y = Math.max(position.y + (velocity.y / excess) * dt, Math.min(lowest, at.y));
      const turn = TURN_RATE * dt;
      npc.yaw = wrapAngle(npc.yaw + clamp(wrapAngle(whale.yaw - npc.yaw), -turn, turn));
      npc.speed = Math.hypot(velocity.x, velocity.z) / excess;
      npc.climb = velocity.y / excess;
      npc.pitch = approach(npc.pitch, 0, dt, 0.8);
      npc.roll = approach(npc.roll, 0, dt, 0.8);
      npc.yawRate = 0;
      for (const offset of [npc.drift, npc.evade]) offset.x = offset.y = offset.z = 0;
      npc.nextSpout = Math.max(npc.nextSpout, herd.time + 1);
      // 群れの中心が先へ行くと、起きた後に追いかけて急ぐことになる
      Object.assign(pod.position, position);
      pod.yaw = pod.course = whale.yaw;
    }
  }
}
