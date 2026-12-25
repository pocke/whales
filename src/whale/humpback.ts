import { clamp } from '../sim/math';
import type { Sdf } from './surfaceNets';

// +x が前、+y が上、+z が右。全長約 14m のザトウクジラ
export const HUMPBACK_MESH = { min: [-9.6, -3.4, -5.6], max: [7.9, 2.4, 5.6], cell: 0.075, minThickness: 0.055 };

// 体の断面: x, 中心の高さ, 上の半径, 下の半径, 横の半径
const PROFILE = [
  [7.25, -0.12, 0.04, 0.05, 0.05], [7.0, -0.12, 0.2, 0.25, 0.32], [6.4, -0.1, 0.36, 0.52, 0.62],
  [5.2, -0.05, 0.6, 0.95, 0.98], [3.6, 0, 0.95, 1.35, 1.3], [1.6, 0, 1.25, 1.5, 1.5],
  [-0.4, 0, 1.28, 1.32, 1.42], [-2.4, 0.05, 1.02, 0.92, 1.08], [-4.2, 0.1, 0.72, 0.6, 0.66],
  [-5.8, 0.12, 0.46, 0.4, 0.32], [-7.0, 0.12, 0.24, 0.22, 0.2], [-7.6, 0.12, 0.05, 0.05, 0.1],
];

/** PROFILE を Catmull-Rom 風の曲線で補間し、x の位置の [中心, 上, 下, 横] を返す */
function profile(x: number): number[] {
  let i = 0;
  while (i < PROFILE.length - 2 && x < PROFILE[i + 1][0]) i++;
  const a = PROFILE[Math.max(0, i - 1)];
  const b = PROFILE[i];
  const c = PROFILE[i + 1];
  const d = PROFILE[Math.min(PROFILE.length - 1, i + 2)];
  const h = b[0] - c[0];
  const t = clamp((b[0] - x) / h, 0, 1);
  const t2 = t * t;
  const t3 = t2 * t;
  return [1, 2, 3, 4].map((k) => {
    const m1 = ((c[k] - a[k]) / (a[0] - c[0] || 1)) * h;
    const m2 = ((d[k] - b[k]) / (b[0] - d[0] || 1)) * h;
    return (2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * c[k] + (t3 - t2) * m2;
  });
}

const ellipse = (a: number, b: number, ra: number, rb: number) => {
  const k0 = Math.hypot(a / ra, b / rb);
  const k1 = Math.hypot(a / ra / ra, b / rb / rb);
  return k1 < 1e-9 ? -Math.min(ra, rb) : (k0 * (k0 - 1)) / k1;
};

const smoothMin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** 2D の断面距離 d を、厚み方向の距離 along で閉じる */
const cap = (d: number, along: number) => Math.hypot(Math.max(d, 0), along) + Math.min(d, 0);

/** minThickness はヒレの薄い縁がメッシュの格子から抜け落ちないための下限 */
export function humpbackSdf(minThickness: number): Sdf {
  return (x, y, zSigned) => {
    const z = Math.abs(zSigned);
    const bodyX = clamp(x, -7.55, 7.2);
    const [cy, up, down, side] = profile(bodyX);
    let r = cap(ellipse(y - cy, z, Math.max(0.03, y > cy ? up : down), Math.max(0.03, side)), x - bodyX);

    // 尾びれ
    {
      const span = 2.55;
      const q = clamp(z, 0, span);
      const n = q / span;
      const lead = -6.35 - 1.55 * n ** 1.15 - 0.25 * n ** 3;
      const trail =
        -7.75 - 0.28 * Math.sin(Math.min(1, n * 1.25) * Math.PI) * 1.1 - 0.5 * n * n + 0.28 * Math.exp(-n * n * 60);
      const center = (lead + trail) / 2;
      const chord = Math.max(minThickness * 1.4, ((lead - trail) / 2) * Math.sqrt(Math.max(0, 1 - n ** 7)));
      const e = ellipse(x - center, y - 0.12 - 0.18 * n * n, chord, Math.max(minThickness, 0.17 * (1 - n * 0.75)));
      r = smoothMin(r, cap(e, z - q), 0.4);
    }
    // 胸びれ
    {
      const length = 4.5;
      const ox = x - 3.1;
      const oy = y + 0.85;
      const oz = z - 1.0;
      const [dx, dy, dz] = [-0.42, -0.36, 0.833];
      const q = clamp(ox * dx + oy * dy + oz * dz, 0, length);
      const n = q / length;
      const px = ox - dx * q + 0.75 * n * n;
      const py = oy - dy * q - 0.55 * n * n;
      const pz = oz - dz * q;
      const c = px * 0.893 + py * -0.17 + pz * 0.377;
      const h = py * 0.918 + pz * 0.397;
      // 曲げた後の px, py, pz を軸へ射影すると、曲げた量がはみ出しに数えられて先端の肉が消える
      const along = ox * dx + oy * dy + oz * dz - q;
      const chord =
        0.62 * (1 - 0.55 * n) * Math.sqrt(Math.max(0.01, 1 - n ** 6)) * (1 + 0.07 * Math.sin(q * 6.5) * (c > 0 ? 1 : 0.3));
      const e = ellipse(c, h, chord, Math.max(minThickness, 0.17 * (1 - n * 0.6)));
      r = smoothMin(r, cap(e, along * 0.8), 0.45);
    }
    // 背びれ
    {
      const base = 0.85;
      const q = clamp(y - base, 0, 0.75);
      const n = q / 0.75;
      const center = -2.35 - 0.75 * n * n - 0.1 * n;
      const e = ellipse(x - center, z, 0.75 * (1 - n * 0.82), Math.max(minThickness, 0.2 * (1 - n * 0.6)));
      r = smoothMin(r, cap(e, y - base - q), 0.35);
    }
    return r;
  };
}
