import type { StyleId } from '../render/style';
import { AIM_HEIGHT, ELEVATION, stepCamera, type CameraState } from './camera';
import { createWhale, MAX_DT, PITCH_LIMIT, stepWhale, type Controls, type FloorHeight, type Vec3, type WhaleState } from './flight';
import { kickSeconds } from './kick';
import { clamp, smoothstep, wrapAngle } from './math';

/**
 * 画風を切り替える裂け目の進行。
 * preparing (次の画風の用意を待つ) → opening → diving (カメラが越えるまで) → closing → idle
 */
export type RiftPhase = 'idle' | 'preparing' | 'opening' | 'diving' | 'closing';

/** enter はクジラの頭が裂け目に入った瞬間、switch はカメラが越えて世界が次の画風になった瞬間 */
export type RiftEvent = 'open' | 'enter' | 'switch' | 'close';

/** 中心は原点の移動と無関係なワールド座標。面は鉛直で、yaw の向きにくぐる */
export interface RiftPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  halfWidth: number;
  halfHeight: number;
  /** クジラがくぐる高さ。中心より下を通すと、後ろのカメラは中心より上を通る */
  whaleY: number;
  /** この大きさを決めたときのクジラの体長 */
  length: number;
}

export interface Rift {
  style: StyleId;
  next: StyleId | null;
  /** 切り替えの途中で最後に押された画風 */
  queued: StyleId | null;
  phase: RiftPhase;
  /** phase に入ってからの秒数 */
  time: number;
  pose: RiftPose | null;
  entered: boolean;
}

/** 座標はすべてワールド座標 */
export interface RiftInput {
  whale: WhaleState;
  camera: CameraState;
  /** クジラの体長 */
  length: number;
  /** 次の画風の描画の用意ができた */
  ready: boolean;
  floor: FloorHeight;
}

export const OPEN_SECONDS = 0.7;
export const CLOSE_SECONDS = 0.5;
/** カメラが裂け目に届かなくても、この秒数で切り替える */
const DIVE_LIMIT = 8;
/** 蹴り出しのうち、頭が裂け目に入るまでに打つ割合 */
const KICK_SHOWN = 0.8;
const DIVE: Readonly<Controls> = { turn: 0, climb: 0, throttle: 0, dash: 1 };
/** 床の近くではクジラが自分で浮き上がるので、この高さにいるものとして裂け目を置く */
const LOW_FLIGHT = 18;
/** カメラの面がこれより裂け目に近づくと近クリップ面で欠けるので、その前に切り替える */
const SWITCH_MARGIN = 3;
const PREDICT_STEP = 1 / 30;

export const createRift = (style: StyleId): Rift => ({
  style,
  next: null,
  queued: null,
  phase: 'idle',
  time: 0,
  pose: null,
  entered: false,
});

export function requestStyle(rift: Rift, style: StyleId): void {
  // 裂け目が開く前なら、行き先は選び直せる
  if (rift.phase === 'preparing') {
    if (style === rift.style) cancelRift(rift);
    else rift.next = style;
    return;
  }
  if (rift.phase !== 'idle') {
    rift.queued = style;
    return;
  }
  if (style === rift.style) return;
  rift.next = style;
  enterPhase(rift, 'preparing');
}

/** 次の画風の用意に失敗したときに、切り替えを取りやめる */
export function cancelRift(rift: Rift): void {
  rift.next = rift.queued = rift.pose = null;
  enterPhase(rift, 'idle');
}

function enterPhase(rift: Rift, phase: RiftPhase) {
  rift.phase = phase;
  rift.time = 0;
}

/** 裂け目の面からの符号付きの距離。手前が負 */
export const riftDistance = (pose: RiftPose, p: Vec3) =>
  (p.x - pose.x) * Math.cos(pose.yaw) + (p.z - pose.z) * Math.sin(pose.yaw);

/** クジラの向きが水平のときに、カメラがクジラより上に来る高さ */
const cameraRise = ({ targetDistance, scale }: CameraState) =>
  (AIM_HEIGHT + Math.sin(ELEVATION) * targetDistance) * scale;

/** 見回しでカメラが先に面を越えていても、クジラがくぐり終えるまでは切り替えない */
const passedThrough = (pose: RiftPose, whale: Vec3, camera: Vec3, length: number) =>
  riftDistance(pose, camera) >= -SWITCH_MARGIN && riftDistance(pose, whale) >= length / 2;

/** 裂け目へ向かうクジラと後ろのカメラを先に動かして、面を越えるときのそれぞれの高さを調べる */
function predictCrossing(pose: RiftPose, { whale, camera, length, floor }: RiftInput) {
  const swimmer = structuredClone(whale);
  const follower = structuredClone(camera);
  let whaleAt: number | null = null;
  for (let t = 0; t < DIVE_LIMIT; t += PREDICT_STEP) {
    // driveWhale と同じく跳ねさせない
    swimmer.leap = null;
    const controls = diveWhale(pose, swimmer, { x: 0, z: 0 });
    stepWhale(swimmer, controls, PREDICT_STEP, floor);
    stepCamera(follower, swimmer, { freeLook: false, title: false }, PREDICT_STEP, floor);
    if (whaleAt === null && riftDistance(pose, swimmer.position) >= 0) whaleAt = swimmer.position.y;
    if (passedThrough(pose, swimmer.position, follower.position, length)) break;
  }
  return { whale: whaleAt ?? swimmer.position.y, camera: follower.position.y };
}

/** クジラの今の状態からダッシュで seconds 秒進む距離。地面は避けない */
function dashDistance(start: Partial<WhaleState>, seconds: number): number {
  const probe = { ...createWhale(), ...structuredClone(start) };
  const from = probe.position.x;
  probe.yaw = probe.targetYaw = 0;
  for (let t = 0; t < seconds; t += PREDICT_STEP) stepWhale(probe, DIVE, PREDICT_STEP, () => -Infinity);
  return probe.position.x - from;
}

/** 頭の先から裂け目までの距離。巡航の速さから蹴り出して、尾を打つ間に進む分 */
function leadFor({ position, speed, dash, kick, bodyLength, tempo }: WhaleState): number {
  const body = { position, bodyLength, tempo };
  return Math.max(
    dashDistance(body, KICK_SHOWN * kickSeconds(tempo, bodyLength)),
    // 速く泳いでいると上の距離を開き切る前に泳ぎ切るので、開く間に進む分は空ける
    dashDistance({ ...body, speed, dash, kick }, OPEN_SECONDS),
  );
}

const baseHalfHeight = (length: number, camera: CameraState) =>
  Math.max(length * 0.45 + 6, (cameraRise(camera) / 2 + 4) / 0.65);

/** 幅 halfWidth の楕円の下の縁が、どこでも地面より上になる中心の高さ */
function heightAboveGround(
  { x, z, yaw }: { x: number; z: number; yaw: number },
  halfWidth: number,
  halfHeight: number,
  floor: FloorHeight,
): number {
  let y = -Infinity;
  // 端の 1 割は細いので、地面にかかっても沈んで見えない
  for (let across = -0.9; across <= 0.9; across += 0.1) {
    const side = across * halfWidth;
    const ground = floor(x - Math.sin(yaw) * side, z + Math.cos(yaw) * side);
    y = Math.max(y, ground + 1 + halfHeight * Math.sqrt(1 - across * across));
  }
  return y;
}

/** 斜面の横では、高さに合わせた幅だと端が地面に刺さるので、刺さらない幅まで狭める */
function widthAboveGround(
  center: { x: number; y: number; z: number; yaw: number },
  halfHeight: number,
  narrowest: number,
  floor: FloorHeight,
): number {
  let halfWidth = halfHeight * 1.4;
  while (halfWidth > narrowest && heightAboveGround(center, halfWidth, halfHeight, floor) > center.y) halfWidth -= 1;
  return Math.max(halfWidth, narrowest);
}

function placeRift(input: RiftInput): RiftPose {
  const { position, yaw } = input.whale;
  const { length, camera, floor } = input;
  const rise = cameraRise(camera);
  const baseHeight = baseHalfHeight(length, camera);
  const distance = length / 2 + leadFor(input.whale);
  const forward = { x: Math.cos(yaw), z: Math.sin(yaw) };
  const x = position.x + forward.x * distance;
  const z = position.z + forward.z * distance;
  let ground = -Infinity;
  for (const across of [-1, -0.5, 0, 0.5, 1]) {
    const side = across * baseHeight * 1.4;
    ground = Math.max(ground, floor(x - forward.z * side, z + forward.x * side));
  }
  // 水中にいるときは、水面の上まで持ち上げない
  const surface = Math.max(ground, 0);
  const whaleY = position.y < 0 && ground < 0
    ? Math.max(position.y, ground + 6)
    : Math.max(position.y, surface + LOW_FLIGHT, surface + baseHeight * 1.15 + 1 - rise / 2);
  const pose = { x, y: whaleY + rise / 2, z, yaw, halfWidth: baseHeight * 1.4, halfHeight: baseHeight, whaleY, length };

  // 斜面では地面に押し上げられて、狙いの高さを通らない。実際に通る 2 つの高さが収まる形にする
  const at = predictCrossing(pose, input);
  const low = Math.min(at.whale, at.camera);
  const halfHeight = Math.max(baseHeight, (Math.abs(at.camera - at.whale) / 2 + 4) / 0.65);
  const clearOfGround = Math.min(heightAboveGround(pose, halfHeight * 1.4, halfHeight, floor), low + 0.65 * halfHeight);
  const y = Math.max((at.whale + at.camera) / 2, clearOfGround);
  const halfWidth = widthAboveGround({ ...pose, y }, halfHeight, baseHeight, floor);
  return { ...pose, y, halfWidth, halfHeight };
}

/** 体長が変わるとカメラの高さも変わるので、中心はそのままで、通る高さが収まるまで広げる */
function widen(pose: RiftPose, input: RiftInput): RiftPose {
  const at = predictCrossing(pose, input);
  const reach = Math.max(Math.abs(at.camera - pose.y), Math.abs(at.whale - pose.y));
  const halfHeight = Math.max(pose.halfHeight, (reach + 4) / 0.65);
  const halfWidth = widthAboveGround(pose, halfHeight, baseHalfHeight(input.length, input.camera), input.floor);
  return { ...pose, length: input.length, halfWidth, halfHeight };
}

export function stepRift(rift: Rift, input: RiftInput, frameTime: number): RiftEvent[] {
  const dt = Math.min(frameTime, MAX_DT);
  const events: RiftEvent[] = [];
  if (rift.phase === 'idle') return events;
  rift.time += dt;
  if (rift.phase === 'preparing') {
    if (!input.ready) return events;
    rift.pose = placeRift(input);
    rift.entered = false;
    enterPhase(rift, 'opening');
    events.push('open');
    return events;
  }
  if (rift.phase === 'closing') {
    if (rift.time < CLOSE_SECONDS) return events;
    events.push('close');
    const queued = rift.queued;
    rift.queued = rift.pose = null;
    enterPhase(rift, 'idle');
    if (queued !== null) requestStyle(rift, queued);
    return events;
  }

  if (rift.phase === 'opening' && rift.time >= OPEN_SECONDS) enterPhase(rift, 'diving');
  if (rift.pose!.length !== input.length) rift.pose = widen(rift.pose!, input);
  const pose = rift.pose!;
  const nose = riftDistance(pose, input.whale.position) + input.length / 2;
  if (!rift.entered && nose >= 0) {
    rift.entered = true;
    events.push('enter');
  }
  const crossed = passedThrough(pose, input.whale.position, input.camera.position, input.length);
  if (crossed || (rift.phase === 'diving' && rift.time >= DIVE_LIMIT)) {
    rift.style = rift.next!;
    rift.next = null;
    if (rift.queued === rift.style) rift.queued = null;
    enterPhase(rift, 'closing');
    events.push('switch');
  }
  return events;
}

/** 次の画風を用意している間は、まだプレイヤーが操作する */
export const holdsControls = (rift: Rift) => rift.phase !== 'idle' && rift.phase !== 'preparing';

/**
 * 切り替えの間はクジラを裂け目へダッシュで向かわせて、stepWorld に渡す操作を返す。
 * 裂け目が開いていなければ何もせず null を返す。dashHeld はプレイヤーが押しているダッシュの操作量。
 */
export function driveWhale(
  rift: Rift,
  whale: WhaleState,
  origin: { x: number; z: number },
  dashHeld: number,
): Controls | null {
  const { pose, phase } = rift;
  if (!pose || phase === 'idle' || phase === 'preparing') return null;
  // 跳ねている途中で開いた裂け目にも、泳いで向かう
  whale.leap = null;
  if (phase !== 'closing') return diveWhale(pose, whale, origin);
  whale.targetPitch = 0;
  return { turn: 0, climb: 0, throttle: 0, dash: dashHeld > 0 ? 1 : 0 };
}

function diveWhale(pose: RiftPose, whale: WhaleState, origin: { x: number; z: number }): Controls {
  const dx = pose.x - origin.x - whale.position.x;
  const dz = pose.z - origin.z - whale.position.z;
  const remaining = dx * Math.cos(pose.yaw) + dz * Math.sin(pose.yaw);
  const heading = remaining > 8 ? Math.atan2(dz, dx) : pose.yaw;
  whale.targetYaw = whale.yaw + wrapAngle(heading - whale.yaw);
  const dy = pose.whaleY - whale.position.y;
  whale.targetPitch = remaining > 0 ? clamp(Math.atan2(dy, Math.max(12, remaining)), -PITCH_LIMIT, PITCH_LIMIT) : 0;
  return DIVE;
}

/** 裂け目の開き具合。0 で閉じている */
export function riftOpenness(rift: Rift): number {
  if (rift.phase === 'opening') return smoothstep(rift.time / OPEN_SECONDS);
  return rift.phase === 'diving' ? 1 : 0;
}

/** いま画面に style の画風が見えるか。裂け目が開いている間は、奥の画風も見える */
export const isDrawn = (rift: Rift, style: StyleId) =>
  rift.style === style || ((rift.phase === 'opening' || rift.phase === 'diving') && rift.next === style);
