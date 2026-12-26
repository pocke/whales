import { cloudSpaceOffset } from './clouds';
import type { SpeciesId } from '../whale/species';
import { CRUISE_SPEED, MIN_SPEED, type Controls, type FloorHeight, type Vec3 } from './flight';
import { PLAYER_BODY, poseAt, startGesture, type Gesture, type Gestures, type Pose } from './gesture';
import type { Npc } from './herd';
import { approach, clamp, smoothstep } from './math';
import { LEAP_GRAVITY } from './water';
import { cloudDensityAt, type World } from './world';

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
    return { pitch: -1.35 * envelope(p, 0.3, 0.45), up: -0.45 * length * envelope(clamp((p - 0.4) / 0.6, 0, 1), 0.55, 0.55) };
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
    const roll = Math.atan2(Math.sin(from.roll), Math.cos(from.roll));
    return { roll: roll * rest, pitch: from.pitch * rest, yaw: from.yaw * rest, right: from.right * rest, up: from.up * rest };
  },
});

/** 再生中か、これから始まる仕草がある */
const playing = (gestures: Gestures, body: object, time: number) => {
  const current = gestures.get(body);
  return current !== undefined && time < current.start + current.gesture.duration;
};

interface Held {
  kind: 'fluke' | 'spyhop';
  gesture: Gesture;
  start: number;
  /** 原点の移動に影響されないワールド座標。雲の上では、雲と一緒に流れる座標 */
  x: number;
  y: number;
  z: number;
  /** 見回している間に下へ向けようとした量の合計 */
  lowered: number;
}

export interface SeaMoves {
  /** 水面 (か雲の上) に落ち着いている秒数 */
  settled: number;
  /** 下へ押し続けている秒数 */
  pushing: number;
  held: Held | null;
  /** 尾を上げた後、下の操作を一度離すまで次を始めない */
  armed: boolean;
  /** この時刻を過ぎて下の操作が無ければ、潜る向きを水平へ戻す */
  levelAt: number | null;
  /** 尾を上げ終えたときに向けた、潜る向き */
  diveAim: number;
  /** 次の仕草を始められる時刻 */
  ready: number;
  twisted: boolean;
  inCloud: boolean;
}

export const createSeaMoves = (): SeaMoves => ({
  settled: 0,
  pushing: 0,
  held: null,
  armed: true,
  levelAt: null,
  diveAim: 0,
  ready: 0,
  twisted: false,
  inCloud: false,
});

/** 尾を上げる間、水面の近くに留まる割合 */
const FLUKE_HOLD = 0.55;
const SETTLE_SECONDS = 0.8;
/** これより短く下を押しただけでは、尾を上げない */
const PUSH_SECONDS = 0.4;
/** 尾を上げた後に潜っていく向き。仕草の下向きと足しても、垂直を越えない */
const DIVE_PITCH = -0.5;
const SLOW = MIN_SPEED + (CRUISE_SPEED - MIN_SPEED) * 0.55;
/** 視線がこれより横へ先行していたら、そちらへ曲がろうとしている */
const LEAD = 0.25;

export interface MoveContext {
  dt: number;
  /** 仕草の時刻 (herd.time) */
  time: number;
  length: number;
  /** 地面の高さ。world の座標 */
  ground: FloorHeight;
  /** このステップで他のクジラに押しのけられた分 */
  nudge?: Vec3;
}

/** 海の水面か、雲の上の面にいる */
function atSurface(world: World, ground: FloorHeight, length: number) {
  const { x, y, z } = world.whale.position;
  // 頭から立てて潜る深さが要る
  if (y > -6 && y < 3) return ground(x, z) < -Math.max(12, length);
  if (y < 100) return false;
  return cloudDensityAt(world, { x, y: y - 4, z }) > 0.3 && cloudDensityAt(world, { x, y: y + 8, z }) < 0.1;
}

/**
 * プレイヤーの操作の流れから仕草を始める。stepWorld の後に呼ぶ。
 * controls が null の間 (裂け目が開いているなど) は、仕草を解いて新しく始めない
 */
export function stepSeaMoves(
  moves: SeaMoves,
  gestures: Gestures,
  world: World,
  controls: Readonly<Controls> | null,
  context: MoveContext,
): void {
  const { dt, time, length, ground } = context;
  const { whale } = world;

  if (moves.held) {
    hold(moves, moves.held, gestures, world, controls, context);
    return;
  }
  if (!controls) {
    moves.settled = moves.pushing = 0;
    moves.levelAt = null;
    return;
  }
  const lead = whale.targetYaw - whale.yaw;
  const turn = controls.turn || (Math.abs(lead) > LEAD ? Math.sign(lead) : 0);
  const side = (turn || whale.yawRate) < 0 ? -1 : 1;
  const free = !playing(gestures, PLAYER_BODY, time);

  if (!whale.leap) moves.twisted = false;
  else if (!moves.twisted && turn !== 0 && whale.leap.y > 3 && free) {
    moves.twisted = true;
    startGesture(gestures, PLAYER_BODY, twistLeap(side, clamp((2 * whale.leap.y) / LEAP_GRAVITY, 1.2, 3)), time);
    return;
  }

  if (whale.position.y >= 100) {
    const density = cloudDensityAt(world, whale.position);
    if (moves.inCloud && density < 0.05 && whale.verticalSpeed > 8 && turn !== 0 && time >= moves.ready && free) {
      moves.ready = time + 4;
      startGesture(gestures, PLAYER_BODY, twistLeap(side, 2.6), time);
      return;
    }
    if (density > 0.3) moves.inCloud = true;
    else if (density < 0.05) moves.inCloud = false;
  }

  const down = controls.climb < 0 || whale.targetPitch < -0.7;
  if (!down) moves.armed = true;
  if (moves.levelAt !== null) {
    // 自分で向きを変えたら、水平へは戻さない
    if (whale.targetPitch !== moves.diveAim) moves.levelAt = null;
    else if (time >= moves.levelAt && controls.climb >= 0) {
      moves.levelAt = null;
      whale.targetPitch = Math.max(whale.targetPitch, 0);
    }
  }

  // 通り過ぎるだけ (空から降りる途中など) では、水面に落ち着いたことにしない
  const calm = !whale.leap && Math.abs(whale.verticalSpeed) < 2 && atSurface(world, ground, length);
  moves.pushing = down && moves.armed && moves.settled >= SETTLE_SECONDS ? moves.pushing + dt : 0;
  if (calm) moves.settled += dt;
  else if (moves.pushing === 0) moves.settled = 0;
  if (moves.settled < SETTLE_SECONDS || time < moves.ready || !free) return;

  const lookingUp = whale.targetPitch > 0.55 && controls.climb === 0 && controls.throttle <= 0 && !controls.dash && whale.speed < SLOW;
  const raise = moves.pushing >= PUSH_SECONDS;
  if (!raise && !lookingUp) return;
  const gesture = raise ? fluke(length) : spyhop(length, side);
  const { x, y, z } = whale.position;
  const anchor = anchorOffset(world, y);
  moves.held = {
    kind: raise ? 'fluke' : 'spyhop',
    gesture,
    start: time,
    x: x + anchor.x,
    // 雲の上では、始めた高さに留まる
    y: y < 3 ? -0.5 : y,
    z: z + anchor.z,
    lowered: 0,
  };
  startGesture(gestures, PLAYER_BODY, gesture, time);
}

/** 原点からの相対座標に足すと、留まる場所の座標になる値 */
const anchorOffset = (world: World, y: number) =>
  y < 100 ? world.origin : cloudSpaceOffset(world.origin, world.clock.weatherSeconds);

function release(moves: SeaMoves, time: number) {
  moves.held = null;
  moves.settled = moves.pushing = 0;
  moves.ready = time + 4;
}

function hold(
  moves: SeaMoves,
  held: Held,
  gestures: Gestures,
  world: World,
  controls: Readonly<Controls> | null,
  { dt, time, nudge }: MoveContext,
) {
  const { whale } = world;
  // 特技に差し替えられたり、種を替えて消されたりした
  if (gestures.get(PLAYER_BODY)?.gesture !== held.gesture) return release(moves, time);
  const raising = held.kind === 'fluke';
  // 向きは毎フレーム水平へ戻すので、ゆっくり下げる操作は足し合わせて見る
  held.lowered = Math.min(0, held.lowered + whale.targetPitch);
  const cancelled =
    !controls ||
    controls.throttle > 0 ||
    (controls.dash ?? 0) > 0 ||
    (raising ? controls.climb > 0 : controls.climb !== 0 || held.lowered < -0.25);
  if (cancelled) {
    startGesture(gestures, PLAYER_BODY, letGo(poseAt(gestures, PLAYER_BODY, time)), time - dt);
    return release(moves, time);
  }
  if (time - held.start >= held.gesture.duration * (raising ? FLUKE_HOLD : 1)) {
    if (raising) {
      moves.armed = false;
      // もっと深く向けている間は、自分で潜っているので戻さない
      if (whale.targetPitch > DIVE_PITCH) {
        moves.levelAt = held.start + held.gesture.duration + 1;
        whale.targetPitch = moves.diveAim = DIVE_PITCH;
      }
    }
    return release(moves, time);
  }
  // 少しだけ前へ進みながら、高さを保つ
  held.x += Math.cos(whale.yaw) * dt + (nudge?.x ?? 0);
  held.y += nudge?.y ?? 0;
  held.z += Math.sin(whale.yaw) * dt + (nudge?.z ?? 0);
  const anchor = anchorOffset(world, held.y);
  whale.position.x = held.x - anchor.x;
  whale.position.z = held.z - anchor.z;
  whale.position.y = approach(whale.position.y, held.y, dt, 1);
  whale.pitch = 0;
  whale.lift = whale.avoid = whale.verticalSpeed = 0;
  whale.speed = approach(whale.speed, MIN_SPEED, dt, 0.5);
  if (!raising) whale.targetPitch = 0;
}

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
      if (behavior.kind === 'leap' && behavior.phase === 'air' && behavior.time === 0 && FAVORITES[species].includes('twist') && !playing(gestures, npc, time)) {
        startGesture(gestures, npc, twistLeap(side, 2.4), time);
      }
      const turn = Math.floor(time / PERIOD + npc.id * 0.618);
      const { kind } = behavior;
      if (turn === Math.floor((time - dt) / PERIOD + npc.id * 0.618) || (kind !== 'swim' && kind !== 'calf')) continue;
      if (playing(gestures, npc, time)) continue;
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
