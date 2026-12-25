import { describe, expect, it } from 'vitest';
import { HUMPBACK_MESH, humpbackSdf } from './humpback';
import { surfaceNets } from './surfaceNets';

describe('humpback mesh', () => {
  it('is one connected surface, with no pieces broken off the thin fins', { timeout: 30_000 }, () => {
    const { min, max, cell, minThickness } = HUMPBACK_MESH;
    const { positions, indices } = surfaceNets(humpbackSdf(minThickness), min, max, cell);
    const parent = Int32Array.from({ length: positions.length / 3 }, (_, i) => i);
    const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
    for (let t = 0; t < indices.length; t += 3) {
      parent[root(indices[t + 1])] = root(indices[t]);
      parent[root(indices[t + 2])] = root(indices[t]);
    }
    expect(new Set(parent.map((_, i) => root(i))).size).toBe(1);
  });
});
