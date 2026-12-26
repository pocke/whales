import type { Individual } from '../whale/individual';
import type { SpeciesId } from '../whale/species';
import { CLOUD_TOP } from './clouds';
import { cutLeap, MIN_SPEED, type FloorHeight } from './flight';
import { stepTailBeat } from './kick';
import { approach, clamp, smoothstep } from './math';
import { hurrySkip, skipHours, stepClock, type Clock } from './time';
import { rebase, stepSkies, type World } from './world';

/** 眠る長さによらず、この秒数で時刻を早送りする */
export const SLEEP_SECONDS = 14;
/** 眠る姿勢に移る秒数と、起きる秒数 */
const SETTLE_SECONDS = 2.5;
/** 途中で起こされたときに、残りの時刻を早送りする秒数 */
const HURRY_SECONDS = 2;
/** 起こされた後、仲間を待つのをあきらめる、眠り始めからの秒数 */
const LONGEST_WAIT = 30;
export const MAX_HOURS = 24;
export const MORNING = 6;
export const EVENING = 17.5;

export interface Sleeper {
  /** 定位置の番号。0 は定位置が無い */
  slot: number;
  /** 眠る姿勢の割合 (0〜1)。定位置に着いてから上がる */
  rest: number;
}

export interface Sleep {
  phase: 'awake' | 'sleeping' | 'waking';
  /** 眠る姿勢の割合 (0〜1) */
  settled: number;
  /** 眠りに入ってからの秒数 */
  time: number;
  /** 起こされて、仲間が着くのを待っている */
  roused: boolean;
  /** 一緒に眠る仲間。眠り始めの最初のフレームで決める */
  company: Map<Individual, Sleeper> | null;
}

export const createSleep = (): Sleep => ({ phase: 'awake', settled: 0, time: 0, roused: false, company: null });

export function startSleep(sleep: Sleep, clock: Clock, hours: number): void {
  sleep.phase = 'sleeping';
  sleep.settled = sleep.time = 0;
  sleep.roused = false;
  sleep.company = null;
  skipHours(clock, clamp(hours, 1 / 60, MAX_HOURS), SLEEP_SECONDS);
}

/**
 * 起きる時刻まで急いで早送りしながら、起き始める。
 * 仲間がまだ着いていなければ (arrival > 0) 早送りだけを始め、起き始めるのは stepSleep が着いたのを見てから
 */
export function wake(sleep: Sleep, clock: Clock, arrival = 0): void {
  if (sleep.phase !== 'sleeping') return;
  sleep.roused = true;
  hurrySkip(clock, Math.max(HURRY_SECONDS, arrival));
  if (arrival <= 0) sleep.phase = 'waking';
}

/** arrival は、仲間の最後の 1 頭が着くまでの残りの秒数。起こされた後だけ見る */
export function stepSleep(sleep: Sleep, clock: Clock, dt: number, arrival = 0): void {
  if (sleep.phase === 'awake') return;
  sleep.time += dt;
  // 仲間がどこかで引っかかっても、いつかは起きる
  const waiting = sleep.roused && arrival > 0 && sleep.time < LONGEST_WAIT;
  if (sleep.roused && !waiting) wake(sleep, clock);
  if (sleep.phase === 'sleeping' && !clock.skip && !waiting) sleep.phase = 'waking';
  const change = dt / SETTLE_SECONDS;
  sleep.settled = clamp(sleep.settled + (sleep.phase === 'sleeping' ? change : -change), 0, 1);
  if (sleep.phase === 'waking' && sleep.settled === 0 && !clock.skip) sleep.phase = 'awake';
}

export const sleepWeight = (sleep: Sleep) => smoothstep(sleep.settled);

/** 今の時刻から target 時までの時間。ちょうど target なら次の日 */
export function hoursUntil(now: number, target: number): number {
  const hours = (((target - now) % 24) + 24) % 24;
  return hours < 1 / 60 ? 24 : hours;
}

/** 眠っている間に流れる速さ (m/s) */
const DRIFT: Record<SpeciesId, number> = { blue: 1.5, humpback: 0.5, sperm: 0.2, orca: 3, narwhal: 0.4 };
/** シロナガスが浮かぶ高さ。上がりきる前に起きても雲の上に出るように、雲の上端より余裕を持たせる */
const ABOVE_CLOUDS = CLOUD_TOP + 150;
const MAX_RISE = 200;

/**
 * 眠っている間の世界を進める。stepWorld の代わりに呼ぶ。
 * クジラは体を水平に戻して漂い、仲間が並ぶ広さに地面があれば浮き上がる。
 * 起きた後は stepWhale がここでの速さから続ける
 */
export function restWorld(
  world: World,
  species: SpeciesId,
  length: number,
  floor: FloorHeight,
  dt: number,
  waking = false,
): void {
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
  cutLeap(whale);
  const { y } = whale.position;
  const clear = ground + length * 0.6 + 8;
  // 海の中で眠ったら、海面へは出ない
  const target =
    y < 0
      ? Math.max(y, Math.min(clear, -length * 0.6))
      : Math.max(y, clear, species === 'blue' ? ABOVE_CLOUDS : y);
  const rise = waking ? 0 : Math.min((target - y) / 3, MAX_RISE);
  whale.verticalSpeed = approach(whale.verticalSpeed, rise, dt, waking || whale.verticalSpeed < 0 ? 0.5 : 1.5);
  whale.position.y += whale.verticalSpeed * dt;
  whale.pitch = whale.targetPitch = approach(whale.pitch, 0, dt, 0.8);
  whale.roll = approach(whale.roll, 0, dt, 0.8);
  whale.targetYaw = whale.yaw;
  whale.yawRate = whale.lift = whale.avoid = 0;
  whale.dash = approach(whale.dash, 0, dt, 0.5);
  const reach = Math.max(length * 3, whale.speed * 3);
  const blocked =
    floor(x + Math.cos(whale.yaw) * reach, z + Math.sin(whale.yaw) * reach) >= whale.position.y - length * 0.6;
  // stepWhale は MIN_SPEED より遅い速さを切り上げるので、起きる間に戻しておく
  const speed = blocked ? 0 : waking ? MIN_SPEED : DRIFT[species];
  whale.speed = approach(whale.speed, speed, dt, blocked ? 0.3 : 1.5);
  whale.position.x += Math.cos(whale.yaw) * whale.speed * dt;
  whale.position.z += Math.sin(whale.yaw) * whale.speed * dt;
  const usual = 2 * restingPose(species, 0, 0).swimStrength;
  stepTailBeat(whale, { held: false, shortfall: 0, tempo: whale.tempo, length, usual }, dt);
  world.time += dt;
  const { hour, skip } = world.clock;
  stepClock(world.clock, dt);
  // 時間の速さを上げていると、起き上がる間に選んだ時刻を過ぎる
  if (waking && !skip) world.clock.hour = hour;
  stepSkies(world, dt, floor);
  rebase(world);
}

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
    [-0.3, -1.35, -0.15],
    [1.4, -0.6, -0.3],
    [-1.3, 1.3, 0.1],
  ],
  orca: [
    [-0.55, 1.15, -0.5],
    [1.1, -0.8, 0.25],
    [-1.35, -0.55, 0.6],
  ],
};

/** 眠るときに寄り添う仲間の数 */
export const COMPANIONS = Object.fromEntries(
  Object.keys(DRIFT).map((species) => [species, SLOTS[species as SpeciesId]?.length ?? 0]),
) as Record<SpeciesId, number>;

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
