import { describe, expect, it } from 'vitest';
import { createTerrain } from './terrain';
import { BASE_SIZE, buildChunk, chunkSize, SAMPLES, TEXELS } from './terrainChunk';

const terrain = createTerrain(1);
const sample = (data: Float32Array, i: number, j: number) => Array.from(data.subarray((j * SAMPLES + i) * 4, (j * SAMPLES + i) * 4 + 4));

describe('terrain chunk', () => {
  it('samples the height function on its grid, in world coordinates', () => {
    const { data } = buildChunk(terrain, 2, 3, -5);
    const size = chunkSize(2);
    expect(size).toBe(BASE_SIZE * 4);
    expect(sample(data, 8, 24)[0]).toBeCloseTo(terrain.height(3 * size + (8 * size) / TEXELS, -5 * size + (24 * size) / TEXELS), 3);
  });

  it('agrees with its neighbours along both shared edges, including the normal', () => {
    const a = buildChunk(terrain, 1, 4, 7).data;
    const east = buildChunk(terrain, 1, 5, 7).data;
    const south = buildChunk(terrain, 1, 4, 8).data;
    for (let k = 0; k < SAMPLES; k++) {
      expect(sample(east, 0, k)).toEqual(sample(a, TEXELS, k));
      expect(sample(south, k, 0)).toEqual(sample(a, k, TEXELS));
    }
  });

  it('has the same heights as the coarser chunk where their grids coincide', () => {
    const parent = buildChunk(terrain, 2, -1, 1).data;
    const child = buildChunk(terrain, 1, -1, 2).data;
    for (let j = 0; j < SAMPLES; j += 2) {
      for (let i = 0; i < SAMPLES; i += 2) {
        expect(sample(child, i, j)[0]).toBe(sample(parent, TEXELS / 2 + i / 2, j / 2)[0]);
      }
    }
  });

  it('reports the height range used for culling', () => {
    const { data, minHeight, maxHeight } = buildChunk(terrain, 3, 0, 0);
    const heights = Array.from({ length: SAMPLES * SAMPLES }, (_, k) => data[k * 4]!);
    expect(minHeight).toBe(Math.min(...heights));
    expect(maxHeight).toBe(Math.max(...heights));
  });
});
