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
