import { clamp, smoothstep } from './math';

/** 水面を横切った跡。海面のへこみ、盛り上がり、輪の波、泡を作る */
export interface Footprint {
  x: number;
  z: number;
  /** 体の向き。跡はこの向きに長い */
  yaw: number;
  /** しぶきの根元の半径 */
  radius: number;
  strength: number;
  /** 起きた時刻。負なら空き */
  start: number;
  /** 波を立てるか。体が水面を引きずった跡は泡だけ */
  wave: boolean;
  /** 枠を空けるために薄くし始めた時刻。薄くしていなければ Infinity */
  retired: number;
}

export const FOOTPRINT_LIFE = 34;
/** 泡が湧き上がる秒数と、寿命の終わりに消える秒数 */
export const FOAM_RISE = 0.15;
export const FOAM_FADE = 10;
export const RETIRE_SECONDS = 1;
/** 体の向きに沿った長さと、横の幅の比 */
export const STRETCH = 1.4;
/** 体が引きずった泡は細長い筋になる。並んだ跡がつながる長さにする */
export const WAKE_STRETCH = 3.2;
/** 泡が 1/e に薄まる秒数 */
export const SPLASH_FOAM_SECONDS = 24;
export const WAKE_FOAM_SECONDS = 4;

const fade = (age: number) => smoothstep(clamp((FOOTPRINT_LIFE - age) / FOAM_FADE, 0, 1));
const bump = (x: number) => Math.exp(-x * x);

/** 中心からの、体の向きに縮めた距離 */
function distance(f: Footprint, x: number, z: number) {
  const dx = x - f.x;
  const dz = z - f.z;
  const c = Math.cos(f.yaw);
  const s = Math.sin(f.yaw);
  return Math.hypot((dx * c + dz * s) / STRETCH, dz * c - dx * s);
}

/** 海面の高さの変化 (m)。GPU の式は render/seaSplash.ts */
export function seaHeight(f: Footprint, x: number, z: number, age: number) {
  if (age < 0 || !f.wave) return 0;
  const R = f.radius;
  const r = distance(f, x, z);
  const depth = R * 0.2 * f.strength;
  const rise = Math.sqrt(R / 3);
  const crater = -depth * bump(r / (R * 0.8)) * smoothstep(clamp(age / 0.2, 0, 1)) * (1 - smoothstep(clamp(age / rise, 0, 1)));
  const mound = depth * 0.8 * bump(r / (R * 0.45)) * Math.sin(Math.PI * clamp((age - rise * 0.6) / (rise * 1.4), 0, 1));
  // 波長が根元の半径ほどの重力波が、群速度で広がる
  const length = R * 1.1;
  const speed = Math.sqrt((9.8 * length) / (2 * Math.PI));
  const front = R + speed * age;
  const ring =
    depth * 0.26 * bump((r - front + length * 0.4) / (length * 0.7)) * Math.cos(((r - front) / length) * 2 * Math.PI) *
    Math.sqrt(R / Math.max(r, R)) * smoothstep(clamp(age / rise, 0, 1)) * Math.exp(-age / 9);
  return (crater + mound + ring) * fade(age);
}

const foamBase = (f: Footprint, age: number) =>
  (0.5 + 0.5 * f.strength) * Math.exp(-age / (f.wave ? SPLASH_FOAM_SECONDS : WAKE_FOAM_SECONDS)) * fade(age);

/** 模様と縁を掛ける前の泡の量。GPU の式は render/seaSplash.ts */
export const foamAmount = (f: Footprint, age: number) => (age < 0 ? 0 : foamBase(f, age) * smoothstep(clamp(age / FOAM_RISE, 0, 1)));

/** 枠を空けるために消している跡の、残りの濃さ */
export const retireOpacity = (f: Footprint, time: number) => clamp(1 - (time - f.retired) / RETIRE_SECONDS, 0, 1);

/** どの枠を空けるかを選ぶための目立ち具合。湧き上がる途中も濃いものとして数える */
export const visibility = (f: Footprint, time: number) => foamBase(f, time - f.start) * retireOpacity(f, time);
