import { clamp } from '../sim/math';
import type { Sdf } from './surfaceNets';

// 形の寸法はすべて体長に対する比で書く。s は吻端を 0、尾びれの後端を 1 とする前後の位置

export type Vec = [number, number, number];

/** [s, 上端の高さ, 下端の高さ, 横の半径, 断面の角ばり (2 が楕円)] */
export type BodyRow = [number, number, number, number, number?];

/** [翼幅方向の位置 0..1, 翼弦の前端, 翼弦の後端, 半分の厚み, 反り] */
export type BladeRow = [number, number, number, number, number?];

export const FIN_KINDS = ['flipper', 'fluke', 'dorsal'] as const;
export type FinKind = (typeof FIN_KINDS)[number] | 'jaw';

export interface Blade {
  kind: FinKind;
  /** [s, y, z] */
  root: Vec;
  /** 翼幅の向き。chord は +x から span の成分を除いた向きになる */
  span: Vec;
  length: number;
  rows: BladeRow[];
  blend: number;
  /** 左右の両側に付ける。横に張り出す向きで root が中心面にあるものは尾びれになる */
  mirrored?: boolean;
  /** 前縁のこぶ: [翼幅方向の位置, 高さ, 幅] */
  knobs?: [number, number, number][];
  /** 後縁のぎざぎざ: [深さ, 片側の山の数] */
  serration?: [number, number];
}

export interface Bump {
  /** [s, y, z] の中心。z が 0 でなければ左右の両側に付く */
  centre: Vec;
  radii: Vec;
  blend: number;
}

export interface Shape {
  /** 体長 (m) */
  length: number;
  body: BodyRow[];
  /** 頭の先の丸み。大きいほど前面が平らな断面から丸く閉じる */
  nose: number;
  /** 近距離のメッシュで体長を割る格子の数。指定しないと全種共通の値 */
  nearCells?: number;
  blades: Blade[];
  bumps: Bump[];
  tusk?: { root: Vec; direction: Vec; length: number; radius: number };
}

export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
export const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const normalize = (a: Vec): Vec => scale(a, 1 / (Math.hypot(...a) || 1));

export const xOf = (shape: Shape, s: number) => (0.5 - s) * shape.length;

/** 単調な引数の表を Catmull-Rom 風の曲線で補間する。先頭の列が引数で、昇順に並べる */
export function interpolate(rows: number[][], t: number): number[] {
  let i = 0;
  while (i < rows.length - 2 && t > rows[i + 1][0]) i++;
  const a = rows[Math.max(0, i - 1)];
  const b = rows[i];
  const c = rows[i + 1];
  const d = rows[Math.min(rows.length - 1, i + 2)];
  const h = c[0] - b[0];
  const u = clamp((t - b[0]) / h, 0, 1);
  const u2 = u * u;
  const u3 = u2 * u;
  const out = new Array<number>(b.length - 1);
  for (let k = 1; k < b.length; k++) {
    const m1 = ((c[k] - a[k]) / (c[0] - a[0] || 1)) * h;
    const m2 = ((d[k] - b[k]) / (d[0] - b[0] || 1)) * h;
    out[k - 1] = (2 * u3 - 3 * u2 + 1) * b[k] + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * c[k] + (u3 - u2) * m2;
  }
  return out;
}

export function bodyTable(shape: Shape) {
  return shape.body.map(([s, top, bottom, side, n = 2]) => [s, top, bottom, side, n]);
}

export interface Section {
  cy: number;
  up: number;
  side: number;
  n: number;
}

/** s の位置の体の断面 (m) */
export function sectionAt(shape: Shape, table: number[][], s: number): Section {
  const [top, bottom, side, n] = interpolate(table, s);
  const L = shape.length;
  const half = (Math.max(0.002, top - bottom) / 2) * L;
  return { cy: ((top + bottom) / 2) * L, up: half, side: Math.max(0.001, side) * L, n: Math.max(2, n) };
}

/** 断面の周上の [y, z]。angle は真上が 0 で、正が右側 */
export function sectionPoint({ cy, up, side, n }: Section, angle: number): [number, number] {
  const power = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / n);
  return [cy + up * power(Math.cos(angle)), side * power(Math.sin(angle))];
}

/** 体の表面の点 */
export function surfacePoint(shape: Shape, s: number, angle: number): Vec {
  return [xOf(shape, s), ...sectionPoint(sectionAt(shape, bodyTable(shape), s), angle)];
}

/** 体の側面で高さ y (体長比) にある点の z (m) */
export function sideAt(shape: Shape, s: number, y: number): number {
  const { cy, up, side, n } = sectionAt(shape, bodyTable(shape), s);
  const k = Math.min(1, Math.abs(y * shape.length - cy) / up);
  return side * Math.max(0, 1 - k ** n) ** (1 / n);
}

export interface BladeFrame {
  blade: Blade;
  origin: Vec;
  span: Vec;
  chord: Vec;
  normal: Vec;
  length: number;
  /** 正規化した [位置, 翼弦の中心, 半分の翼弦, 半分の厚み, 反り] (m) */
  at(n: number, minThickness: number): [number, number, number, number];
  point(n: number, c: number, h: number): Vec;
}

export function bladeFrame(shape: Shape, blade: Blade): BladeFrame {
  const L = shape.length;
  const [s, y, z] = blade.root;
  const origin: Vec = [xOf(shape, s), y * L, z * L];
  const span = normalize(blade.span);
  const chord = normalize(add([1, 0, 0], scale(span, -span[0])));
  const normal = cross(span, chord);
  // 尾びれと胸びれは反りを上向きに取る
  if (normal[1] < 0) normal.forEach((v, i) => (normal[i] = -v));
  const length = blade.length * L;
  const table = blade.rows.map(([n, lead, trail, thick, lift = 0]) => [n, lead, trail, thick, lift]);
  return {
    blade,
    origin,
    span,
    chord,
    normal,
    length,
    at(n, minThickness) {
      let [lead, trail, thick, lift] = interpolate(table, n);
      for (const [at, height, width] of blade.knobs ?? []) lead += height * Math.exp(-(((n - at) / width) ** 2));
      if (blade.serration) {
        const [depth, count] = blade.serration;
        trail += depth * (Math.abs(Math.sin(Math.PI * count * n)) - 0.5) * Math.min(1, n * 5) * Math.min(1, (1 - n) * 8);
      }
      const half = Math.max(minThickness * 1.3, ((lead - trail) / 2) * L);
      return [((lead + trail) / 2) * L, half, Math.max(minThickness, thick * L), lift * L];
    },
    point(n, c, h) {
      return [0, 1, 2].map((i) => origin[i] + span[i] * n * length + chord[i] * c + normal[i] * h) as Vec;
    },
  };
}

const smoothMin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

const ellipse = (a: number, b: number, ra: number, rb: number) => {
  const k0 = Math.hypot(a / ra, b / rb);
  const k1 = Math.hypot(a / ra / ra, b / rb / rb);
  return k1 < 1e-9 ? -Math.min(ra, rb) : (k0 * (k0 - 1)) / k1;
};

const superellipse = (a: number, b: number, ra: number, rb: number, n: number) => {
  if (n === 2) return ellipse(a, b, ra, rb);
  const u = Math.abs(a) / ra;
  const v = Math.abs(b) / rb;
  const sum = u ** n + v ** n;
  if (sum < 1e-9) return -Math.min(ra, rb);
  const k = sum ** (1 / n);
  const g = k ** (1 - n) * Math.hypot(u ** (n - 1) / ra, v ** (n - 1) / rb);
  return (k - 1) / g;
};

/** 2D の断面距離 d を、端面からはみ出した距離 along (内側は 0) で閉じる */
const cap = (d: number, along: number) => Math.hypot(Math.max(d, 0), along) + Math.min(d, 0);

/** 断面距離 d の柱を端面で切り、角を半径 round で丸める。beyond は端面より外が正 */
const roundedEnd = (d: number, beyond: number, round: number) => {
  const a = d + round;
  const b = beyond + round;
  return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - round;
};

interface Part {
  kind: FinKind | 'bump';
  distance: Sdf;
  blend: number;
  min: Vec;
  max: Vec;
}

function bladePart(shape: Shape, blade: Blade, minThickness: number): Part {
  const frame = bladeFrame(shape, blade);
  const { origin, span, chord, normal, length } = frame;
  const flip = blade.mirrored === true;
  const min: Vec = [Infinity, Infinity, Infinity];
  const max: Vec = [-Infinity, -Infinity, -Infinity];
  // こぶや反りの曲がりを距離の計算で繰り返し補間しないように、表にしておく
  const steps = 96;
  const table = Array.from({ length: steps + 1 }, (_, i) => {
    const n = i / steps;
    const [mid, half, thick, lift] = frame.at(n, minThickness);
    for (const c of [mid - half, mid + half]) {
      for (const h of [lift - thick, lift + thick]) {
        const p = frame.point(n, c, h);
        for (let a = 0; a < 3; a++) {
          min[a] = Math.min(min[a], p[a]);
          max[a] = Math.max(max[a], p[a]);
        }
      }
    }
    return [mid, half, thick, lift];
  });
  const end = table[steps];
  const pad = Math.max(end[1], end[2]);
  for (let a = 0; a < 3; a++) {
    min[a] -= pad;
    max[a] += pad;
  }
  return {
    kind: blade.kind,
    blend: blade.blend * shape.length,
    min,
    max,
    distance(x, y, z) {
      const dx = x - origin[0];
      const dy = y - origin[1];
      const dz = (flip ? Math.abs(z) : z) - origin[2];
      const q = dx * span[0] + dy * span[1] + dz * span[2];
      const qq = clamp(q, 0, length);
      const f = (qq / length) * steps;
      const i = Math.min(steps - 1, Math.floor(f));
      const u = f - i;
      const a = table[i];
      const b = table[i + 1];
      const c = dx * chord[0] + dy * chord[1] + dz * chord[2] - (a[0] + (b[0] - a[0]) * u);
      const h = dx * normal[0] + dy * normal[1] + dz * normal[2] - (a[3] + (b[3] - a[3]) * u);
      const thick = a[2] + (b[2] - a[2]) * u;
      const e = ellipse(c, h, a[1] + (b[1] - a[1]) * u, thick);
      // 薄い楕円の内側の値は -翼弦 まで下がり、端面がそのぶん先へ伸びるので厚みで打ち切る
      return cap(Math.max(e, -thick), Math.abs(q - qq));
    },
  };
}

function bumpPart(shape: Shape, bump: Bump, minThickness: number): Part {
  const L = shape.length;
  const [s, y, z] = bump.centre;
  const centre: Vec = [xOf(shape, s), y * L, z * L];
  const radii = bump.radii.map((r) => Math.max(minThickness, r * L)) as Vec;
  const [rx, ry, rz] = radii;
  return {
    kind: 'bump',
    blend: bump.blend * L,
    min: [centre[0] - rx, centre[1] - ry, centre[2] - rz],
    max: [centre[0] + rx, centre[1] + ry, centre[2] + rz],
    distance(px, py, pz) {
      const a = px - centre[0];
      const b = py - centre[1];
      const c = (z ? Math.abs(pz) : pz) - centre[2];
      const k0 = Math.hypot(a / rx, b / ry, c / rz);
      const k1 = Math.hypot(a / rx / rx, b / ry / ry, c / rz / rz);
      return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
    },
  };
}

function bodyDistance(shape: Shape): Sdf {
  const table = bodyTable(shape);
  const L = shape.length;
  const front = table[0][0];
  const back = table[table.length - 1][0];
  const steps = 512;
  const sections = Array.from({ length: steps + 1 }, (_, i) => sectionAt(shape, table, front + ((back - front) * i) / steps));
  const nose = shape.nose * L;
  return (x, y, z) => {
    const s = 0.5 - x / L;
    const inside = clamp(s, front, back);
    const f = ((inside - front) / (back - front)) * steps;
    const i = Math.min(steps - 1, Math.floor(f));
    const u = f - i;
    const a = sections[i];
    const b = sections[i + 1];
    const cy = a.cy + (b.cy - a.cy) * u;
    const up = a.up + (b.up - a.up) * u;
    const side = a.side + (b.side - a.side) * u;
    const n = a.n + (b.n - a.n) * u;
    const e = superellipse(y - cy, z, up, side, n);
    // 鼻先は front より nose だけ前に端面を置き、角を丸める
    return s < front ? roundedEnd(e, (front - s) * L - nose, Math.min(nose, up, side)) : cap(e, (s - inside) * L);
  };
}

const boxDistance = (part: Part, x: number, y: number, z: number) =>
  Math.hypot(
    Math.max(part.min[0] - x, 0, x - part.max[0]),
    Math.max(part.min[1] - y, 0, y - part.max[1]),
    Math.max(part.min[2] - z, 0, z - part.max[2]),
  );

/** minThickness はヒレの薄い縁がメッシュの格子から抜け落ちないための下限 (m) */
export function shapeField(shape: Shape, minThickness: number) {
  const body = bodyDistance(shape);
  const parts = [
    ...shape.blades.map((blade) => bladePart(shape, blade, minThickness)),
    ...shape.bumps.map((bump) => bumpPart(shape, bump, minThickness)),
  ];
  const mirrored = new Set(
    parts.map((_, i) => i).filter((i) => i < shape.blades.length ? shape.blades[i].mirrored : shape.bumps[i - shape.blades.length].centre[2] !== 0),
  );

  const sdf: Sdf = (x, y, z) => {
    let r = body(x, y, z);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (boxDistance(part, x, y, mirrored.has(i) ? Math.abs(z) : z) > r + part.blend) continue;
      r = smoothMin(r, part.distance(x, y, z), part.blend);
    }
    return r;
  };

  /** 表面の点がどのヒレに属するか [胸びれ, 尾びれ, 背びれ] を 0..1 で返す */
  const weights = (x: number, y: number, z: number): Vec => {
    const nearest: Vec = [Infinity, Infinity, Infinity];
    let other = body(x, y, z);
    for (const part of parts) {
      const kind = FIN_KINDS.indexOf(part.kind as (typeof FIN_KINDS)[number]);
      const d = part.distance(x, y, z);
      if (kind < 0) other = Math.min(other, d);
      else nearest[kind] = Math.min(nearest[kind], d);
    }
    const width = shape.length * 0.012;
    return nearest.map((d) => clamp(0.5 + (other - d) / width, 0, 1)) as Vec;
  };

  const min: Vec = [Infinity, Infinity, Infinity];
  const max: Vec = [-Infinity, -Infinity, -Infinity];
  const include = (p: number[]) => {
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], p[a]);
      max[a] = Math.max(max[a], p[a]);
    }
  };
  for (const [s, top, bottom, side] of shape.body) {
    include([xOf(shape, s), top * shape.length, side * shape.length]);
    include([xOf(shape, s), bottom * shape.length, -side * shape.length]);
  }
  include([xOf(shape, shape.body[0][0] - shape.nose), 0, 0]);
  for (const part of parts) {
    include(part.min);
    include(part.max);
    include([part.min[0], part.min[1], -part.max[2]]);
  }
  return { sdf, weights, min, max };
}
