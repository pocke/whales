import type { FloorHeight, Vec3 } from './flight';
import type { Npc } from './herd';
import { approach } from './math';
import { LEAP_GRAVITY } from './water';

/** 海へ潜り、跳ねて、空へ戻るまで */
export interface LeapBehavior {
  kind: 'leap';
  phase: 'dive' | 'rise' | 'air' | 'return';
  /** 跳ねている間の上下の速さ */
  vy: number;
  /** phase に入ってからの秒数 */
  time: number;
}

/** 1 頭に順番が回る間隔 (秒) */
const PERIOD = 200;
const LOW_ENOUGH = 170;
const NEAR_PLAYER = 1200;
const DEPTH = 18;
const RETURN_HEIGHT = 30;
const SPEED = 15;

/** 低い所で深い海の上にいるクジラに、順番が回ってきたか。乱数は使わないので、群れの現れ方は変わらない */
export function leapDue(npc: Npc, time: number, dt: number, player: Vec3, seabed: FloorHeight): boolean {
  const turn = (t: number) => Math.floor(t / PERIOD + npc.id * 0.618);
  if (turn(time) === turn(time - dt)) return false;
  const { x, y, z } = npc.position;
  return y < LOW_ENOUGH && seabed(x, z) < -DEPTH - 12 && Math.hypot(x - player.x, z - player.z) < NEAR_PLAYER;
}

export function stepLeap(npc: Npc, dt: number): void {
  const behavior = npc.behavior as LeapBehavior;
  const { position } = npc;
  behavior.time += dt;
  const enter = (phase: LeapBehavior['phase']) => {
    behavior.phase = phase;
    behavior.time = 0;
  };
  if (behavior.phase === 'air') {
    behavior.vy -= LEAP_GRAVITY * dt;
    npc.pitch = Math.max(-1, Math.min(1, Math.atan2(behavior.vy, npc.speed)));
    npc.roll += 1.1 * dt;
    position.y += behavior.vy * dt;
    if (position.y < 0 && behavior.vy < 0) enter('return');
  } else {
    const aim = behavior.phase === 'dive' ? -0.7 : behavior.phase === 'rise' ? 1 : position.y < 0 ? 0.15 : 0.45;
    npc.pitch = approach(npc.pitch, aim, dt, 1.2);
    npc.roll = approach(npc.roll, 0, dt, 1);
    npc.speed = approach(npc.speed, behavior.phase === 'return' ? 7 : SPEED, dt, 1.5);
    position.y += npc.speed * Math.sin(npc.pitch) * dt;
    if (behavior.phase === 'dive' && position.y < -DEPTH) enter('rise');
    else if (behavior.phase === 'rise' && position.y >= 0) {
      behavior.vy = 13 + 0.2 * npc.individual.length;
      enter('air');
    } else if (behavior.phase === 'return' && position.y > RETURN_HEIGHT) {
      npc.climb = npc.speed * Math.sin(npc.pitch);
      npc.behavior = { kind: 'swim' };
    }
  }
  const forward = npc.speed * Math.cos(npc.pitch) * dt;
  position.x += Math.cos(npc.yaw) * forward;
  position.z += Math.sin(npc.yaw) * forward;
  npc.yawRate = approach(npc.yawRate, 0, dt, 0.5);
  npc.swimPhase += 1.2 * dt;
  npc.swimStrength = 1;
}

/** 子連れの母と、プレイヤーに付いてくる群れは潜らせない。空に残る相手と離れてしまう */
export function mayLeap(pod: { whales: readonly Npc[]; company?: unknown }, npc: Npc): boolean {
  return (
    !pod.company &&
    npc.behavior.kind === 'swim' &&
    !pod.whales.some((other) => other.behavior.kind === 'calf' && other.behavior.mother === npc)
  );
}
