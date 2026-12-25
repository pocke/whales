import { describe, expect, it } from 'vitest';
import { surfaceNets } from './surfaceNets';

describe('surfaceNets', () => {
  const sphere = (x: number, y: number, z: number) => Math.hypot(x, y, z) - 1;
  const mesh = surfaceNets(sphere, [-1.5, -1.5, -1.5], [1.5, 1.5, 1.5], 0.1);
  const at = (i: number) => [mesh.positions[3 * i], mesh.positions[3 * i + 1], mesh.positions[3 * i + 2]];

  it('puts vertices on the surface', () => {
    expect(mesh.indices.length).toBeGreaterThan(300);
    for (let i = 0; i < mesh.positions.length / 3; i++) expect(Math.hypot(...at(i))).toBeCloseTo(1, 1);
  });

  it('winds triangles counter-clockwise seen from outside', () => {
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => at(mesh.indices[t + k]));
      const u = b.map((v, i) => v - a[i]);
      const v = c.map((w, i) => w - a[i]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      expect(n[0] * a[0] + n[1] * a[1] + n[2] * a[2]).toBeGreaterThan(0);
    }
  });
});

describe('surfaceNets options', () => {
  const blob = (x: number, y: number, z: number) =>
    Math.min(Math.hypot(x, y, Math.abs(z) - 0.6) - 0.513, Math.max(Math.abs(x) - 1.317, Math.abs(y) - 0.073, Math.abs(z) - 1.123));

  it('gives the same mesh when it skips far blocks and mirrors the samples', () => {
    const full = surfaceNets(blob, [-1.5, -1.5, -1.5], [1.5, 1.5, 1.5], 0.05);
    let samples = 0;
    const counted = (x: number, y: number, z: number) => {
      samples++;
      return blob(x, y, z);
    };
    const fast = surfaceNets(counted, [-1.5, -1.5, -1.5], [1.5, 1.5, 1.5], 0.05, { skipFar: true, mirrorZ: true });
    expect(fast.indices).toEqual(full.indices);
    expect(fast.positions).toEqual(full.positions);
    // 頂点ごとの表面への寄せと法線で、1 頂点あたり 20 回ほど調べる
    expect(samples).toBeLessThan(61 ** 3 / 3 + (full.positions.length / 3) * 21);
  });
});

describe('surfaceNets on thin shapes', () => {
  // 薄い楕円体の近似距離。縁の近くで実際の距離から外れる
  const radii = [1.013, 0.083, 0.517];
  const disc = (x: number, y: number, z: number) => {
    const k0 = Math.hypot(x / radii[0], y / radii[1], z / radii[2]);
    const k1 = Math.hypot(x / radii[0] ** 2, y / radii[1] ** 2, z / radii[2] ** 2);
    return k1 < 1e-9 ? -radii[1] : (k0 * (k0 - 1)) / k1;
  };

  it('puts vertices on the surface, so that sharp edges do not zigzag', () => {
    const cell = 0.05;
    const { positions } = surfaceNets(disc, [-1.2, -0.2, -0.7], [1.2, 0.2, 0.7], cell);
    let worst = 0;
    for (let i = 0; i < positions.length; i += 3) {
      worst = Math.max(worst, Math.abs(disc(positions[i], positions[i + 1], positions[i + 2])));
    }
    expect(worst).toBeLessThan(cell * 0.1);
  });
});
