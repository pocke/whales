import { approach, clamp, smoothstep } from './math';

export const MIN_SPEED = 6;
export const CRUISE_SPEED = 14;
export const MAX_SPEED = 28;
export const IDLE_DELAY = 10;
export const MAX_DT = 0.1;
export const PITCH_LIMIT = Math.PI / 3;
export const FLOOR_CLEARANCE = 12;
export const CEILING = 2200;

const TURN_RATE = 0.6;
const CLIMB_RATE = 8;
const MAX_YAW_LEAD = 1.4;
const YAW_TAU = 0.7;
const PITCH_TAU = 0.7;
const FLOOR_SOFT_ZONE = 40;
const CEILING_SOFT_ZONE = 100;

export interface Controls {
  accelerate: boolean;
  decelerate: boolean;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
}

export const NO_CONTROLS: Readonly<Controls> = {
  accelerate: false,
  decelerate: false,
  left: false,
  right: false,
  up: false,
  down: false,
};

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * y が上。yaw = 0 で +x へ進み、yaw が増えると右 (+z 側) へ曲がる。
 * pitch は正が上向き、roll は正が右への傾き。
 */
export interface WhaleState {
  position: Vec3;
  yaw: number;
  pitch: number;
  roll: number;
  yawRate: number;
  speed: number;
  lift: number;
  targetYaw: number;
  targetPitch: number;
  idleTime: number;
  swimPhase: number;
}

export type FloorHeight = (x: number, z: number) => number;

export const createWhale = (y = 120): WhaleState => ({
  position: { x: 0, y, z: 0 },
  yaw: 0,
  pitch: 0,
  roll: 0,
  yawRate: 0,
  speed: CRUISE_SPEED,
  lift: 0,
  targetYaw: 0,
  targetPitch: 0,
  idleTime: 0,
  swimPhase: 0,
});

export const forwardVector = (yaw: number, pitch: number): Vec3 => ({
  x: Math.cos(yaw) * Math.cos(pitch),
  y: Math.sin(pitch),
  z: Math.sin(yaw) * Math.cos(pitch),
});

/** 上昇・下降中は進行方向より少し頭を上げ下げする */
export const bodyPitch = (whale: WhaleState) =>
  clamp(whale.pitch + 0.5 * Math.atan2(whale.lift, whale.speed), -PITCH_LIMIT, PITCH_LIMIT);

const speedRatio = (speed: number) => (speed - MIN_SPEED) / (MAX_SPEED - MIN_SPEED);

export const swimAmplitude = (speed: number) => 0.8 + 0.35 * speedRatio(speed);

function limitTarget(whale: WhaleState) {
  whale.targetYaw = clamp(whale.targetYaw, whale.yaw - MAX_YAW_LEAD, whale.yaw + MAX_YAW_LEAD);
  whale.targetPitch = clamp(whale.targetPitch, -PITCH_LIMIT, PITCH_LIMIT);
}

export function applyLook(whale: WhaleState, dYaw: number, dPitch: number): void {
  if (dYaw === 0 && dPitch === 0) return;
  whale.idleTime = 0;
  whale.targetYaw += dYaw;
  whale.targetPitch += dPitch;
  limitTarget(whale);
}

function nextSpeed(speed: number, controls: Controls, idleBefore: number, dt: number) {
  if (controls.accelerate && !controls.decelerate) return approach(speed, MAX_SPEED, dt, 2.5);
  if (controls.decelerate && !controls.accelerate) return approach(speed, MIN_SPEED, dt, 2);
  const active = clamp(IDLE_DELAY - idleBefore, 0, dt);
  return approach(approach(speed, CRUISE_SPEED, active, 3), MIN_SPEED, dt - active, 5);
}

export function stepWhale(whale: WhaleState, controls: Controls, frameTime: number, floor: FloorHeight): void {
  const dt = Math.min(frameTime, MAX_DT);
  if (dt <= 0) return;

  const idleBefore = whale.idleTime;
  whale.idleTime = Object.values(controls).some(Boolean) ? 0 : idleBefore + dt;
  const speed = Math.max(MIN_SPEED, nextSpeed(whale.speed, controls, idleBefore, dt));

  // 目標が等速で動く間の追従を解析解で求める。終点の目標に向かって指数減衰させると dt で結果が変わる
  const turnRate = (Number(controls.right) - Number(controls.left)) * TURN_RATE;
  const lag = turnRate * YAW_TAU;
  const error = lag + (whale.targetYaw - whale.yaw - lag) * Math.exp(-dt / YAW_TAU);
  whale.targetYaw += turnRate * dt;
  const yaw = whale.targetYaw - error;
  whale.yawRate = (yaw - whale.yaw) / dt;

  const floorY = floor(whale.position.x, whale.position.z) + FLOOR_CLEARANCE;
  const height = whale.position.y - floorY;
  if (whale.idleTime > IDLE_DELAY) whale.targetPitch = approach(whale.targetPitch, 0, dt, 6);
  if (height < FLOOR_SOFT_ZONE && whale.targetPitch < 0) {
    whale.targetPitch = approach(whale.targetPitch, 0, dt, 1.5);
  }
  const pitch = approach(whale.pitch, whale.targetPitch, dt, PITCH_TAU);
  const climb = (Number(controls.up) - Number(controls.down)) * CLIMB_RATE;
  const lift = approach(whale.lift, climb, dt, 0.8);

  let vertical = speed * Math.sin(pitch) + lift;
  if (height < FLOOR_SOFT_ZONE) {
    if (vertical < 0) vertical *= smoothstep(height / FLOOR_SOFT_ZONE);
    vertical += 4 * clamp(1 - height / FLOOR_SOFT_ZONE, 0, 2) ** 2;
  }
  const headroom = CEILING - whale.position.y;
  if (vertical > 0) vertical *= clamp(headroom / CEILING_SOFT_ZONE, 0, 1);

  const midYaw = (whale.yaw + yaw) / 2;
  const horizontal = ((whale.speed + speed) / 2) * Math.cos((whale.pitch + pitch) / 2) * dt;
  whale.position.x += Math.cos(midYaw) * horizontal;
  whale.position.z += Math.sin(midYaw) * horizontal;
  whale.position.y += vertical * dt;

  whale.yaw = yaw;
  whale.pitch = pitch;
  whale.lift = lift;
  whale.speed = speed;
  whale.roll = approach(whale.roll, clamp(whale.yawRate * 0.8, -0.6, 0.6), dt, 0.5);
  whale.swimPhase += (0.8 + 1.4 * speedRatio(speed)) * dt;
  limitTarget(whale);
}
