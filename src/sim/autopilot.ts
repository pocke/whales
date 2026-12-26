import type { CameraState } from './camera';
import type { FloorHeight, WhaleState } from './flight';
import { IDLE_INPUT, type PlayerInput } from './input';
import { approach, clamp, wrapAngle } from './math';
import { cloudDensityAt, type World } from './world';

export interface Pilot {
  /** 長い目で見て進む向き。地形を追いかけても、ここから離れすぎないので遠くへ進む */
  course: number;
  heading: number;
  seconds: number;
  nextPlan: number;
}

export const createPilot = (whale: WhaleState): Pilot => ({
  course: whale.yaw,
  heading: whale.yaw,
  seconds: 0,
  nextPlan: 0,
});

const PLAN_INTERVAL = 3;
const TURN_RATE = 0.12;
const PITCH_RATE = 0.2;
const OFFSETS = [-1.05, -0.7, -0.35, 0, 0.35, 0.7, 1.05];

/** floor は世界座標で、海の上は 0 */
function score(world: World, floor: FloorHeight, heading: number, course: number): number {
  const { whale, origin } = world;
  const { x, y, z } = whale.position;
  const forward = { x: Math.cos(heading), z: Math.sin(heading) };
  const ground = (ahead: number, side = 0) =>
    floor(origin.x + x + forward.x * ahead - forward.z * side, origin.z + z + forward.z * ahead + forward.x * side);
  // cos は真逆の向きの近くで傾きが 0 になり、島を回り続けることがあるので、角度に比例させる
  let value = -0.9 * Math.abs(wrapAngle(heading - course)) - 0.3 * Math.abs(wrapAngle(heading - whale.yaw));
  for (const distance of [200, 500, 900, 1500]) {
    // 左右の片方だけが海なら、海岸線に沿っている
    if (ground(distance, -250) > 1 !== ground(distance, 250) > 1) value += 0.3;
  }
  for (const distance of [150, 350, 650, 1100, 1700]) {
    value -= clamp((ground(distance) - (y - 40)) / 200, 0, 1.5) * (400 / (distance + 200));
  }
  // 行く手は開けていて横に山があると、山を回り込んで眺められる
  if (ground(700) < y - 40 && Math.max(ground(700, -600), ground(700, 600)) > y) value += 0.4;
  for (const distance of [350, 800]) {
    const cloud = (side: number) =>
      cloudDensityAt(world, {
        x: x + forward.x * distance - forward.z * side,
        y,
        z: z + forward.z * distance + forward.x * side,
      });
    value += 0.4 * (cloud(-220) + cloud(220)) - 1.5 * cloud(0);
  }
  return value;
}

const wave = (seconds: number, period: number) => 0.5 - 0.5 * Math.cos((seconds * Math.PI * 2) / period);

/** 数分かけて低空と高空を行き来し、ときどき雲 (520m より上) の高さまで上がる */
const cruisingHeight = (seconds: number) => 90 + 250 * wave(seconds, 240) + 550 * wave(seconds, 660);

/** 自動で泳ぐときの 1 ステップ分の操作。人の操作と同じ PlayerInput を返すので、飛び方の制限はそのまま効く */
export function stepPilot(pilot: Pilot, world: World, floor: FloorHeight, dt: number): PlayerInput {
  const { whale, origin } = world;
  pilot.seconds += dt;
  if (pilot.seconds >= pilot.nextPlan) {
    pilot.nextPlan = pilot.seconds + PLAN_INTERVAL;
    const course = pilot.course + 0.8 * Math.sin(pilot.seconds / 151) + 0.5 * Math.sin(pilot.seconds / 59);
    let best = -Infinity;
    for (const offset of OFFSETS) {
      const heading = whale.yaw + offset;
      const value = score(world, floor, heading, course);
      if (value > best) {
        best = value;
        pilot.heading = heading;
      }
    }
  }
  const x = origin.x + whale.position.x;
  const z = origin.z + whale.position.z;
  const ahead = [0, 200, 500, 900].map((d) => floor(x + Math.cos(whale.yaw) * d, z + Math.sin(whale.yaw) * d));
  const height = Math.max(cruisingHeight(pilot.seconds), Math.max(...ahead) + 90);
  const limit = (value: number, rate: number) => clamp(value, -rate * dt, rate * dt);
  return {
    ...IDLE_INPUT,
    steerYaw: limit(wrapAngle(pilot.heading - whale.targetYaw), TURN_RATE),
    steerPitch: limit(-whale.targetPitch, PITCH_RATE),
    climb: clamp((height - whale.position.y) / 150, -0.45, 0.45),
    throttle: -0.2,
  };
}

/** 映画のように、ゆっくり角度と距離を変えて眺める */
export function directCamera(camera: CameraState, seconds: number, dt: number): void {
  const yaw = 1.1 * Math.sin(seconds / 23) + 0.5 * Math.sin(seconds / 41);
  camera.lookYaw = wrapAngle(yaw - approach(wrapAngle(yaw - camera.lookYaw), 0, dt, 3));
  camera.lookPitch = approach(camera.lookPitch, 0.14 * Math.sin(seconds / 31) - 0.02, dt, 3);
  camera.targetDistance = approach(camera.targetDistance, 36 + 12 * Math.sin(seconds / 37), dt, 3);
}

/**
 * 手動へ戻ったときに、視点をゆっくり後ろへ回す。まだ回している間は true。
 * 見回しを離したときの速さだと、真横から一気に振れる
 */
export function releaseCamera(camera: CameraState, dt: number): boolean {
  camera.lookYaw = approach(wrapAngle(camera.lookYaw), 0, dt, 1.5);
  camera.lookPitch = approach(camera.lookPitch, 0, dt, 1.5);
  return Math.abs(camera.lookYaw) > 0.02 || Math.abs(camera.lookPitch) > 0.02;
}

export interface Takeover {
  yaw: number;
  pitch: number;
}

export const createTakeover = (): Takeover => ({ yaw: 0, pitch: 0 });

/** 向きの変化がこれだけたまったら、手で操作し始めたとみなす (rad) */
const DELIBERATE = 0.12;

/**
 * 自動で泳いでいる間の入力が、手動へ戻す操作かを返す。
 * マウスの揺れは向きが打ち消し合い、時間がたつと消えるので、戻らない
 */
export function applyTakeover(takeover: Takeover, input: PlayerInput, dt: number): boolean {
  const decay = Math.exp(-dt / 0.3);
  takeover.yaw = takeover.yaw * decay + input.steerYaw + input.lookYaw;
  takeover.pitch = takeover.pitch * decay + input.steerPitch + input.lookPitch;
  return (
    input.turn !== 0 ||
    input.climb !== 0 ||
    input.throttle !== 0 ||
    (input.dash ?? 0) !== 0 ||
    input.zoom !== 0 ||
    input.lookingAround ||
    Math.hypot(takeover.yaw, takeover.pitch) > DELIBERATE
  );
}

const DIVE_HEIGHT = -14;
/** 岸は大きく回り込まないと避けられないので、後ろ寄りの向きも調べる */
const DIVE_OFFSETS = [-2.4, -1.7, -1.05, -0.7, -0.35, 0, 0.35, 0.7, 1.05, 1.7, 2.4];
const DIVE_TURN_RATE = 0.3;

/** 海の中のまま、深い方へ向きを選んで泳ぐ。seabed は海の上で海底の高さを返す */
export function stepDivePilot(pilot: Pilot, world: World, seabed: FloorHeight, dt: number): PlayerInput {
  const { whale, origin } = world;
  pilot.seconds += dt;
  if (pilot.seconds >= pilot.nextPlan) {
    pilot.nextPlan = pilot.seconds + PLAN_INTERVAL;
    const x = origin.x + whale.position.x;
    const z = origin.z + whale.position.z;
    let best = -Infinity;
    for (const offset of DIVE_OFFSETS) {
      const heading = whale.yaw + offset;
      let value = -0.1 * Math.abs(offset);
      for (const d of [60, 150, 300, 500]) {
        const depth = -seabed(x + Math.cos(heading) * d, z + Math.sin(heading) * d);
        // 十分な深さより先は差を付けず、浅い所は近いほど重く避ける
        value -= clamp((30 - depth) / 10, 0, 3) * (200 / (d + 100));
      }
      if (value > best) {
        best = value;
        pilot.heading = heading;
      }
    }
  }
  const limit = (value: number, rate: number) => clamp(value, -rate * dt, rate * dt);
  return {
    ...IDLE_INPUT,
    steerYaw: limit(wrapAngle(pilot.heading - whale.targetYaw), DIVE_TURN_RATE),
    steerPitch: limit(-whale.targetPitch, PITCH_RATE),
    climb: clamp((DIVE_HEIGHT - whale.position.y) / 10, -0.45, 0.45),
    throttle: -0.2,
  };
}
