import type { FloorHeight } from './flight';
import type { Npc } from './herd';
import { approach, clamp, wrapAngle } from './math';

/** 眠りから覚めた仲間が、course の向きへ離れていく */
export interface DepartBehavior {
  kind: 'depart';
  course: number;
  /** はじめに上 (負なら下) へ逃げる速さ (m/s) */
  rise: number;
  time: number;
}

const SECONDS = 6;
const RISE_SECONDS = 4;
const DIVE_ROOM = 15;
const TURN = 0.9;
const CLIMB = 5;
const STEEP_CLIMB = 17;
const LOOK_AHEAD = [0, 10, 25, 45, 70, 100, 140];

/** 群れの泳ぎに戻してよくなったら true。床より clearance 上に出るまでは戻さない */
export function stepDepart(npc: Npc, cruise: number, floor: FloorHeight, clearance: number, dt: number): boolean {
  const behavior = npc.behavior as DepartBehavior;
  const { position } = npc;
  behavior.time += dt;
  const lowest = floor(position.x, position.z) + clearance;
  // 床が海面 (0) なら昇って出る所なので急がない。陸だけを先回りしてよける
  let needed = 0;
  for (const distance of LOOK_AHEAD) {
    const ground = floor(position.x + Math.cos(npc.yaw) * distance, position.z + Math.sin(npc.yaw) * distance);
    if (ground <= 0) continue;
    const seconds = Math.max(distance / Math.max(npc.speed, 1), 1);
    needed = Math.max(needed, (ground + clearance - position.y) / seconds);
  }
  const gentle = clamp((lowest + 2 - position.y) * 0.4, 0, CLIMB);
  const rise = behavior.time < RISE_SECONDS ? behavior.rise : 0;
  const turn = clamp(wrapAngle(behavior.course - npc.yaw) * 1.5, -TURN, TURN);
  npc.yawRate = approach(npc.yawRate, turn, dt, 0.4);
  npc.yaw = wrapAngle(npc.yaw + npc.yawRate * dt);
  npc.speed = approach(npc.speed, needed > 10 ? cruise * 0.6 : cruise * 1.3, dt, 1.5);
  // 下へ逃げるのは、昇る用が無く、床まで余裕があるときだけ
  const level = Math.max(gentle, needed, rise);
  const climbTo = level === 0 && rise < 0 && position.y > lowest + DIVE_ROOM ? rise : Math.min(STEEP_CLIMB, level);
  npc.climb = approach(npc.climb, climbTo, dt, needed > gentle || Math.abs(rise) > CLIMB ? 0.4 : 1);
  npc.pitch = approach(npc.pitch, clamp(Math.atan2(npc.climb, Math.max(npc.speed, 3)), -0.5, 0.8), dt, 1);
  npc.roll = approach(npc.roll, clamp(npc.yawRate * 0.6, -0.4, 0.4), dt, 0.6);
  position.x += Math.cos(npc.yaw) * npc.speed * dt;
  position.y += npc.climb * dt;
  position.z += Math.sin(npc.yaw) * npc.speed * dt;
  npc.swimPhase += (0.5 + 0.09 * npc.speed) * dt;
  npc.swimStrength = approach(npc.swimStrength, 1, dt, 0.5);
  return behavior.time > SECONDS && needed <= CLIMB && position.y >= floor(position.x, position.z) + clearance;
}
