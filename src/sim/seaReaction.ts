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
}

export const FOOTPRINT_LIFE = 34;
/** 体の向きに沿った長さと、横の幅の比 */
export const STRETCH = 1.4;
/** 体が引きずった泡は細長い筋になる。並んだ跡がつながる長さにする */
export const WAKE_STRETCH = 3.2;
/** 泡が 1/e に薄まる秒数 */
export const SPLASH_FOAM_SECONDS = 24;
export const WAKE_FOAM_SECONDS = 4;

const fade = (age: number) => smoothstep(clamp((FOOTPRINT_LIFE - age) / 10, 0, 1));
const bump = (x: number) => Math.exp(-x * x);

/** 中心からの、体の向きに縮めた距離 */
function distance(f: Footprint, x: number, z: number) {
  const dx = x - f.x;
  const dz = z - f.z;
  const c = Math.cos(f.yaw);
  const s = Math.sin(f.yaw);
  return Math.hypot((dx * c + dz * s) / (f.wave ? STRETCH : WAKE_STRETCH), dz * c - dx * s);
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

/** 泡の濃さ (0〜1)。模様は描画で掛ける */
export function seaFoam(f: Footprint, x: number, z: number, age: number) {
  if (age < 0) return 0;
  const R = f.radius;
  const r = distance(f, x, z);
  const reach = R * (1 + 1.1 * (1 - Math.exp(-age / 5)));
  const patch = 1 - smoothstep(clamp((r / reach - 0.5) / 0.5, 0, 1));
  const density = (0.5 + 0.5 * f.strength) * Math.exp(-age / (f.wave ? SPLASH_FOAM_SECONDS : WAKE_FOAM_SECONDS));
  return clamp(1.25 * patch * density * smoothstep(clamp(age / 0.15, 0, 1)) * fade(age), 0, 1);
}
