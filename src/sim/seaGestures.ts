import type { SpeciesId } from '../whale/species';
import { cloudDensity } from './clouds';
import { CRUISE_SPEED, MIN_SPEED, type Controls, type FloorHeight, type Vec3 } from './flight';
import { PLAYER_BODY, poseAt, startGesture, type Gesture, type Gestures, type Pose } from './gesture';
import type { Npc } from './herd';
import { approach, clamp, smoothstep } from './math';
import { LEAP_GRAVITY } from './water';
import type { World } from './world';

/** 0 から立ち上がって rise で 1 になり、fall から 1 に向けて 0 へ戻る */
const envelope = (p: number, rise: number, fall: number) => smoothstep(clamp(p / rise, 0, 1)) * (1 - smoothstep(clamp((p - fall) / (1 - fall), 0, 1)));

/** 跳ねながら、進む向きの周りに 1 回ひねる */
export const twistLeap = (side: 1 | -1, duration: number): Gesture => ({
  duration,
  at: (p) => ({ roll: side * 2 * Math.PI * smoothstep(p) }),
});

/** 頭から潜りながら、尾びれを高く上げ、ゆっくり滑り込ませる */
export const fluke = (length: number): Gesture => ({
  duration: 6,
  at(p) {
    return { pitch: -1.35 * envelope(p, 0.32, 0.68), up: -0.45 * length * envelope(clamp((p - 0.4) / 0.6, 0, 1), 0.55, 0.55) };
  },
});

/** 体を立てて頭を出し、ゆっくり見回す */
export const spyhop = (length: number, side: 1 | -1): Gesture => ({
  duration: 8,
  at(p) {
    const stand = envelope(p, 0.25, 0.78);
    return { pitch: 1.4 * stand, up: -0.18 * length * stand, yaw: side * 1.2 * envelope(clamp((p - 0.25) / 0.6, 0, 1), 0.45, 0.55) };
  },
});

/** 途中でやめるときに、今の姿勢から戻す */
const letGo = (from: Pose): Gesture => ({
  duration: 1.2,
  at(p) {
    const rest = 1 - smoothstep(p);
    return { pitch: from.pitch * rest, yaw: from.yaw * rest, up: from.up * rest };
  },
});

type Held = { kind: 'fluke' | 'spyhop'; start: number; x: number; y: number; z: number };

export interface SeaMoves {
  /** 水面 (か雲の上) にいる秒数 */
  settled: number;
  held: Held | null;
  /** 次の仕草を始められる時刻 */
  ready: number;
  twisted: boolean;
  inCloud: boolean;
}

export const createSeaMoves = (): SeaMoves => ({ settled: 0, held: null, ready: 0, twisted: false, inCloud: false });

/** 尾を上げる間、水面の近くに留まる割合 */
const FLUKE_HOLD = 0.55;
const SETTLE_SECONDS = 0.8;
const SLOW = MIN_SPEED + (CRUISE_SPEED - MIN_SPEED) * 0.55;

export interface MoveContext {
  dt: number;
  /** 仕草の時刻 (herd.time) */
  time: number;
  length: number;
  /** 地面の高さ。world の座標 */
  ground: FloorHeight;
}

/** 海の水面か、雲の上の面にいる */
function atSurface(world: World, ground: FloorHeight) {
  const { x, y, z } = world.whale.position;
  const wx = x + world.origin.x;
  const wz = z + world.origin.z;
  if (y > -4 && y < 3) return ground(x, z) < -6;
  if (y < 100) return false;
  return cloudDensity(world.clouds, wx, y - 4, wz) > 0.3 && cloudDensity(world.clouds, wx, y + 8, wz) < 0.1;
}

/** プレイヤーの操作の流れから仕草を始める。stepWorld の後に呼ぶ */
export function stepSeaMoves(moves: SeaMoves, gestures: Gestures, world: World, controls: Controls, context: MoveContext): void {
  const { dt, time, length, ground } = context;
  const { whale } = world;
  const side = controls.turn < 0 || whale.yawRate < 0 ? -1 : 1;

  if (!whale.leap) moves.twisted = false;
  else if (!moves.twisted && controls.turn !== 0 && whale.leap.y > 3) {
    moves.twisted = true;
    startGesture(gestures, PLAYER_BODY, twistLeap(controls.turn < 0 ? -1 : 1, clamp((2 * whale.leap.y) / LEAP_GRAVITY, 1.2, 3)), time);
  }

  if (whale.position.y >= 100) {
    const { x, y, z } = whale.position;
    const density = cloudDensity(world.clouds, x + world.origin.x, y, z + world.origin.z);
    if (moves.inCloud && density < 0.05 && whale.verticalSpeed > 8 && controls.turn !== 0 && time >= moves.ready) {
      moves.ready = time + 4;
      startGesture(gestures, PLAYER_BODY, twistLeap(controls.turn < 0 ? -1 : 1, 2.6), time);
    }
    if (density > 0.3) moves.inCloud = true;
    else if (density < 0.05) moves.inCloud = false;
  }

  // 再生中の仕草 (特技を含む) を差し替えると、姿勢が跳ぶ
  const still = () => Object.values(poseAt(gestures, PLAYER_BODY, time)).every((v) => v === 0);

  if (moves.held) {
    hold(moves, moves.held, gestures, world, controls, context);
    return;
  }
  moves.settled = !whale.leap && atSurface(world, ground) ? moves.settled + dt : 0;
  if (moves.settled < SETTLE_SECONDS || time < moves.ready || !still()) return;
  const down = controls.climb < 0 || whale.targetPitch < -0.7;
  const lookingUp = whale.targetPitch > 0.55 && controls.climb === 0 && controls.throttle <= 0 && whale.speed < SLOW;
  if (!down && !lookingUp) return;
  const kind = down ? 'fluke' : 'spyhop';
  const { x, y, z } = whale.position;
  // 雲の上では、始めた高さに留まる
  moves.held = { kind, start: time, x, y: y < 3 ? -0.5 : y, z };
  if (down) whale.targetPitch = Math.min(whale.targetPitch, -0.9);
  startGesture(gestures, PLAYER_BODY, down ? fluke(length) : spyhop(length, side), time);
}

function hold(moves: SeaMoves, held: Held, gestures: Gestures, world: World, controls: Controls, context: MoveContext) {
  const { dt, time, length } = context;
  const { whale } = world;
  const duration = (held.kind === 'fluke' ? fluke(length) : spyhop(length, 1)).duration;
  const elapsed = time - held.start;
  const cancelled = held.kind === 'spyhop' && (controls.throttle > 0 || controls.climb !== 0);
  if (cancelled) startGesture(gestures, PLAYER_BODY, letGo(poseAt(gestures, PLAYER_BODY, time)), time - dt);
  if (cancelled || elapsed >= duration * (held.kind === 'fluke' ? FLUKE_HOLD : 1)) {
    moves.held = null;
    moves.settled = 0;
    moves.ready = time + 4;
    return;
  }
  // 少しだけ前へ進みながら、高さを保つ
  held.x += Math.cos(whale.yaw) * dt;
  held.z += Math.sin(whale.yaw) * dt;
  whale.position.x = held.x;
  whale.position.z = held.z;
  whale.position.y = approach(whale.position.y, held.y, dt, 0.3);
  whale.pitch = 0;
  whale.lift = whale.avoid = whale.verticalSpeed = 0;
  whale.speed = approach(whale.speed, MIN_SPEED, dt, 0.5);
  if (held.kind === 'spyhop') whale.targetPitch = 0;
}

/** 種ごとの得意な仕草。尾を上げて潜るのはマッコウ・ザトウ・シロナガス、頭を出すのはシャチ・イッカク・ザトウ */
const FAVORITES: Record<SpeciesId, Array<'fluke' | 'spyhop' | 'twist'>> = {
  blue: ['fluke'],
  humpback: ['twist', 'fluke', 'spyhop'],
  sperm: ['fluke'],
  orca: ['spyhop', 'twist'],
  narwhal: ['spyhop'],
};
/** 1 頭に順番が回る間隔 (秒) */
const PERIOD = 70;
const NEAR_PLAYER = 600;

/** 群れのクジラが時々仕草をする。順番は乱数を使わないので、群れの現れ方は変わらない */
export function stepNpcMoves(gestures: Gestures, pods: ReadonlyArray<{ whales: readonly Npc[] }>, player: Vec3, time: number, dt: number): void {
  for (const pod of pods) {
    for (const npc of pod.whales) {
      const { species } = npc.individual;
      const { behavior } = npc;
      const side = npc.id % 2 ? 1 : -1;
      if (behavior.kind === 'leap' && behavior.phase === 'air' && behavior.time === 0 && FAVORITES[species].includes('twist')) {
        startGesture(gestures, npc, twistLeap(side, 2.4), time);
      }
      const turn = Math.floor(time / PERIOD + npc.id * 0.618);
      const { kind } = behavior;
      if (turn === Math.floor((time - dt) / PERIOD + npc.id * 0.618) || (kind !== 'swim' && kind !== 'calf')) continue;
      const { x, z } = npc.position;
      if (Math.hypot(x - player.x, z - player.z) > NEAR_PLAYER) continue;
      const favorites = FAVORITES[species];
      const move = favorites[(turn + npc.id) % favorites.length];
      const { length } = npc.individual;
      // 空の上では水面が無いので、沈み込みは付けない
      const inAir = (gesture: Gesture): Gesture => ({ duration: gesture.duration, at: (p) => ({ ...gesture.at(p), up: 0 }) });
      startGesture(gestures, npc, move === 'twist' ? twistLeap(side, 3) : inAir(move === 'fluke' ? fluke(length) : spyhop(length, side)), time);
    }
  }
}
