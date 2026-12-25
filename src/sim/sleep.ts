import type { SpeciesId } from '../whale/species';
import type { FloorHeight } from './flight';
import { approach, clamp, smoothstep } from './math';
import { skipHours, stepClock, type Clock } from './time';
import { rebase, type World } from './world';

/** 眠る長さによらず、この秒数で時刻を早送りする */
export const SLEEP_SECONDS = 14;
/** 眠る姿勢に移る秒数と、起きる秒数 */
const SETTLE_SECONDS = 2.5;
export const MAX_HOURS = 24;
export const MORNING = 6;
export const EVENING = 17.5;

export interface Sleep {
  phase: 'awake' | 'sleeping' | 'waking';
  /** 眠る姿勢の割合 (0〜1) */
  settled: number;
  /** 眠りに入ってからの秒数 */
  time: number;
}

export const createSleep = (): Sleep => ({ phase: 'awake', settled: 0, time: 0 });

export function startSleep(sleep: Sleep, clock: Clock, hours: number): void {
  sleep.phase = 'sleeping';
  sleep.settled = sleep.time = 0;
  skipHours(clock, clamp(hours, 1 / 60, MAX_HOURS), SLEEP_SECONDS);
}

/** 早送りを今の時刻で止めて、起き始める */
export function wake(sleep: Sleep, clock: Clock): void {
  if (sleep.phase !== 'sleeping') return;
  clock.skip = null;
  sleep.phase = 'waking';
}

export function stepSleep(sleep: Sleep, clock: Clock, dt: number): void {
  if (sleep.phase === 'awake') return;
  sleep.time += dt;
  if (sleep.phase === 'sleeping' && !clock.skip) sleep.phase = 'waking';
  const change = dt / SETTLE_SECONDS;
  sleep.settled = clamp(sleep.settled + (sleep.phase === 'sleeping' ? change : -change), 0, 1);
  if (sleep.phase === 'waking' && sleep.settled === 0) sleep.phase = 'awake';
}

export const sleepWeight = (sleep: Sleep) => smoothstep(sleep.settled);

/** 今の時刻から target 時までの時間。ちょうど target なら次の日 */
export function hoursUntil(now: number, target: number): number {
  const hours = (((target - now) % 24) + 24) % 24;
  return hours < 1 / 60 ? 24 : hours;
}

/** 眠っている間に流れる速さ (m/s) */
const DRIFT: Record<SpeciesId, number> = { blue: 1.5, humpback: 0.5, sperm: 0.2, orca: 3, narwhal: 0.4 };
/** シロナガスが浮かぶ高さ。雲の上 */
const ABOVE_CLOUDS = 750;

/**
 * 眠っている間の世界を進める。stepWorld の代わりに呼ぶ。
 * クジラは体を水平に戻して漂い、仲間が並ぶ広さに地面があれば浮き上がる
 */
export function restWorld(world: World, species: SpeciesId, length: number, floor: FloorHeight, dt: number): void {
  const { whale, origin } = world;
  const x = origin.x + whale.position.x;
  const z = origin.z + whale.position.z;
  let ground = floor(x, z);
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    for (const radius of [length, length * 2.5]) {
      ground = Math.max(ground, floor(x + Math.cos(angle) * radius, z + Math.sin(angle) * radius));
    }
  }
  const clear = ground + length * 0.6 + 8;
  const target = species === 'blue' ? Math.max(whale.position.y, clear, ABOVE_CLOUDS) : Math.max(whale.position.y, clear);
  whale.position.y = approach(whale.position.y, target, dt, 2);
  whale.pitch = whale.targetPitch = approach(whale.pitch, 0, dt, 0.8);
  whale.roll = approach(whale.roll, 0, dt, 0.8);
  whale.targetYaw = whale.yaw;
  whale.yawRate = whale.verticalSpeed = 0;
  // 漂う先が高ければ、その場にとどまる
  const ahead = { x: x + Math.cos(whale.yaw) * length * 3, z: z + Math.sin(whale.yaw) * length * 3 };
  if (floor(ahead.x, ahead.z) < whale.position.y - length * 0.6) {
    whale.position.x += Math.cos(whale.yaw) * DRIFT[species] * dt;
    whale.position.z += Math.sin(whale.yaw) * DRIFT[species] * dt;
  }
  world.time += dt;
  stepClock(world.clock, dt);
  rebase(world);
}

/** 眠るときに寄り添う仲間の数 */
export const COMPANIONS: Record<SpeciesId, number> = { blue: 0, humpback: 0, sperm: 4, orca: 3, narwhal: 0 };

export interface RestingPose {
  pitch: number;
  roll: number;
  /** 自分の体長を 1 とした、プレイヤーの向きで前と右と上へのずれ */
  forward: number;
  right: number;
  up: number;
  /** 尾を振る強さ */
  swimStrength: number;
}

const SLOTS: Partial<Record<SpeciesId, [forward: number, right: number, up: number][]>> = {
  sperm: [
    [0.7, 1.1, 0.25],
    [-0.5, -1.3, -0.15],
    [1.4, -0.6, -0.3],
    [-1.3, 0.8, 0.1],
  ],
  orca: [
    [0, 0.9, 0],
    [0, -0.9, 0],
    [0, 1.8, 0],
  ],
};

/** slot 0 はプレイヤー、1 からは仲間。time は呼吸の上下に使う秒数 */
export function restingPose(species: SpeciesId, slot: number, time: number): RestingPose {
  const [forward, right, height] = slot > 0 ? SLOTS[species]![slot - 1]! : [0, 0, 0];
  const breath = Math.sin((time * 2 * Math.PI) / 6 + slot * 1.7);
  const pose = { pitch: 0, roll: 0, forward, right, up: height + breath * 0.025, swimStrength: 0.12 };
  if (species === 'sperm') pose.pitch = Math.PI / 2 - 0.04;
  else if (species === 'humpback') Object.assign(pose, { roll: Math.PI / 2 - 0.03, pitch: -0.06 });
  else if (species === 'narwhal') pose.roll = Math.PI - 0.05;
  else if (species === 'orca') pose.swimStrength = 0.6;
  else pose.roll = 0.08 * Math.sin(time / 5);
  return pose;
}
