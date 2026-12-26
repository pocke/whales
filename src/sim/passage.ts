import { leapSpeed } from './flight';
import { clamp, smoothstep } from './math';
import { BREACH_PITCH, BREACH_VERTICAL } from './water';
import type { Body } from './waterFx';

/** 体の太さの半径。体長との比 */
export const GIRTH = 0.1;
/** これより遅い上下の速さでは、水は弾けない (m/s) */
export const CALM_SPEED = 3;

/** 鼻先 (0) から尾びれ (1) までの太さ。胴の一番太い所が 1 */
export const GIRTH_PROFILE = [
  [0, 0.5],
  [0.12, 0.85],
  [0.32, 1],
  [0.55, 0.8],
  [0.75, 0.45],
  [0.88, 0.22],
  [1, 0.6],
] as const;

export function girthAt(a: number) {
  const at = clamp(a, 0, 1);
  if (at <= GIRTH_PROFILE[0][0]) return GIRTH_PROFILE[0][1];
  let i = 1;
  while (i < GIRTH_PROFILE.length - 1 && at > GIRTH_PROFILE[i]![0]) i++;
  const [from, low] = GIRTH_PROFILE[i - 1]!;
  const [to, high] = GIRTH_PROFILE[i]!;
  return low + ((high - low) * (at - from)) / (to - from);
}

/** 体の中心から、いちばん高い所までと、いちばん低い所までの高さ。brow は頭の上側だけの張り出し */
export function bodyExtent({ length, pitch, brow = 0 }: Pick<Body, 'length' | 'pitch' | 'brow'>) {
  const bottom = Math.max((length / 2) * Math.abs(Math.sin(pitch)), length * GIRTH * Math.cos(pitch));
  const head = (length / 2) * Math.sin(pitch) + brow * length * Math.cos(pitch);
  return { top: Math.max(bottom, head), bottom };
}

/** 弾け始めの広がりと、頭が抜け切るまでの時間が通り抜けに占める割合 */
export const BURST_START = 0.18;
export const HEAD_SHARE = 0.4;

/** 弾けの大きさ (0〜1)。頭の幅ほどで始まって、頭が抜けるのに合わせて広がる。GLSL の版は passageGlsl.ts */
export const burstGrowth = (age: number, span: number) =>
  BURST_START + (1 - BURST_START) * smoothstep(clamp(age / Math.max(span * HEAD_SHARE, 0.01), 0, 1));

/** 体が水面を通り抜ける間の形。x, z は通り道の中ほど */
export interface Passage {
  x: number;
  z: number;
  /** 先に通る端の場所から、後で通る端の場所まで */
  dx: number;
  dz: number;
  span: number;
  headFirst: boolean;
}

/**
 * velocity は水平の速度。体の向きに進む体は同じ場所で水面を切り続けるので、dx, dz はほぼ 0 になる。
 * fromCentre は、体の中心が水面にあって後ろ半分だけが残っているとき
 */
export function passageOf(body: Body, kind: 'enter' | 'exit', velocity: { vx: number; vz: number }, fromCentre = false): Passage {
  // 水平に近い体は端から端まで一度に触れるので、中心で始まっても全体を通り道にする
  const half = fromCentre && Math.abs(body.pitch) > 0.2;
  const headFirst = kind === 'exit' ? body.pitch >= 0 : body.pitch <= 0;
  const { top, bottom } = bodyExtent(body);
  const [leading, trailing] = kind === 'exit' ? [top, bottom] : [bottom, top];
  const speed = Math.max(Math.abs(body.vy), CALM_SPEED);
  // 跳ねるときは中心が水面を越えた所で加速するので (flight.ts の launch)、後ろ半分は速く抜ける
  const leaps = kind === 'exit' && body.vy >= BREACH_VERTICAL && body.pitch > BREACH_PITCH;
  const rest = trailing / (leaps ? Math.max(speed, leapSpeed(body.vy, body.length)) : speed);
  const seconds = half ? rest : leading / speed + rest;
  const reach = (headFirst ? 1 : -1) * (body.length / 2) * Math.cos(body.pitch);
  const from = half ? 0 : reach;
  const first = { x: body.x + Math.cos(body.yaw) * from, z: body.z + Math.sin(body.yaw) * from };
  let dx = body.x - Math.cos(body.yaw) * reach + velocity.vx * seconds - first.x;
  let dz = body.z - Math.sin(body.yaw) * reach + velocity.vz * seconds - first.z;
  const stretch = Math.min(1, body.length / Math.max(Math.hypot(dx, dz), 1e-6));
  dx *= stretch;
  dz *= stretch;
  return { x: first.x + dx / 2, z: first.z + dz / 2, dx, dz, span: clamp(seconds, 0.12, 2.4), headFirst };
}

/** 頭 (尾から出るなら尾) が破る直前の、丸く盛り上がった水面 */
export interface Dome {
  x: number;
  z: number;
  radius: number;
  height: number;
  /** 0〜1。破る寸前ほど大きく、膜が薄くなって白い */
  thin: number;
  opacity: number;
}

export function domeOf(body: Body, velocity: { vx: number; vz: number }): Dome | null {
  if (body.vy <= 0.3 || body.y >= 0) return null;
  const radius = body.length * GIRTH;
  const depth = -(body.y + bodyExtent(body).top);
  const lead = Math.max(1, body.vy * 0.3);
  if (depth >= lead || depth <= -radius) return null;
  const near = depth > 0 ? smoothstep(1 - depth / lead) : 1 - smoothstep(-depth / radius);
  const height = radius * 0.9 * clamp(body.vy / 10, 0, 1) * near;
  if (height < 0.02) return null;
  // 水平に近い体は中心へ寄せて、傾きの符号が変わっても頭と尾の間を飛ばないようにする
  const reach = clamp(body.pitch / 0.2, -1, 1) * (body.length / 2) * Math.cos(body.pitch);
  const until = Math.min(Math.max(depth, 0) / body.vy, 0.25);
  return {
    x: body.x + Math.cos(body.yaw) * reach + velocity.vx * until,
    z: body.z + Math.sin(body.yaw) * reach + velocity.vz * until,
    radius: radius * (1.3 + 0.5 * Math.max(depth, 0) / lead),
    height,
    thin: clamp(1 - Math.abs(depth) / (0.5 * lead), 0, 1) * clamp((body.vy - CALM_SPEED) / 5, 0, 1),
    opacity: (body.opacity ?? 1) * smoothstep(height / 0.15),
  };
}
