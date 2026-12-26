import { describe, expect, it } from 'vitest';
import { chunkSize } from './terrainChunk';
import { chunkKey, MAX_LEVEL, morphRange, selectChunks, VIEW_RADIUS, type ChunkId } from './terrainLod';

const all = () => true;
const distance = (c: ChunkId, x: number, z: number) => {
  const size = chunkSize(c.level);
  return Math.hypot(Math.max(c.ix * size - x, 0, x - (c.ix + 1) * size), Math.max(c.iz * size - z, 0, z - (c.iz + 1) * size));
};
const covering = (chunks: ChunkId[], x: number, z: number) =>
  chunks.filter((c) => Math.floor(x / chunkSize(c.level)) === c.ix && Math.floor(z / chunkSize(c.level)) === c.iz);

describe('chunk selection', () => {
  const camera = { x: 1_234_567, z: -765_432 };
  const view = { ...camera, forwardX: 1, forwardZ: 0 };

  it('covers every point within the view radius exactly once, finest near the camera', () => {
    const { draw } = selectChunks(view, 3, all);
    for (let i = 0; i < 3000; i++) {
      const angle = i * 2.4;
      const r = (VIEW_RADIUS - 1) * Math.sqrt((i % 997) / 997);
      expect(covering(draw, camera.x + Math.cos(angle) * r, camera.z + Math.sin(angle) * r)).toHaveLength(1);
    }
    expect(covering(draw, camera.x, camera.z)[0]!.level).toBe(0);
    expect(VIEW_RADIUS).toBeGreaterThanOrEqual(25_000);
    expect(VIEW_RADIUS).toBeLessThanOrEqual(30_000);
  });

  it('keeps the chunk count within the texture layers', () => {
    const { draw, wanted } = selectChunks(view, 3, all);
    expect(draw.length).toBeLessThan(600);
    expect(wanted.length).toBeLessThan(768);
  });

  // 隙間が出ないためには、境目で細かい側が粗い側の形に変形しきっていて、粗い側はまだ変形を始めていない必要がある
  it.each([2, 3])('matches both sides of every level boundary with split factor %d', (k_) => {
    for (const offset of [0, 137, 411, 3333]) {
      const x = camera.x + offset;
      const z = camera.z + offset * 0.7;
      const { draw } = selectChunks({ ...view, x, z }, k_, all);
      for (const fine of draw) {
        const size = chunkSize(fine.level);
        for (let k = 0; k <= 8; k++) {
          const t = (k / 8) * size;
          const edges = [
            [fine.ix * size + t, fine.iz * size, 0, -1],
            [fine.ix * size + t, (fine.iz + 1) * size, 0, 1],
            [fine.ix * size, fine.iz * size + t, -1, 0],
            [(fine.ix + 1) * size, fine.iz * size + t, 1, 0],
          ] as const;
          for (const [px, pz, dx, dz] of edges) {
            const coarse = covering(draw, px + dx, pz + dz).find((c) => c.level > fine.level);
            if (!coarse) continue;
            const d = Math.hypot(px - x, pz - z);
            expect(coarse.level).toBe(fine.level + 1);
            expect(d).toBeGreaterThanOrEqual(morphRange(fine.level, k_).end);
            expect(d).toBeLessThanOrEqual(morphRange(coarse.level, k_).start);
          }
        }
      }
    }
  });

  it('draws the parent until all four children have arrived', () => {
    const missing = (id: ChunkId) => !(id.level === 0 && id.ix % 2 === 0);
    const { draw, wanted } = selectChunks(view, 3, missing);
    expect(covering(draw, camera.x, camera.z).map((c) => c.level)).toEqual([1]);
    expect(wanted.some((c) => c.level === 0)).toBe(true);
  });

  it('falls back to the children while a coarse chunk is missing, and keeps them wanted', () => {
    const { draw, wanted } = selectChunks(view, 3, (id) => id.level < 2);
    const standIns = covering(draw, camera.x + 8000, camera.z);
    expect(standIns.map((c) => c.level)).toEqual([1]);
    expect(wanted).toContainEqual(standIns[0]);
  });

  it('asks for coarse chunks first, and for chunks ahead before chunks behind', () => {
    const { wanted } = selectChunks(view, 3, () => false);
    expect(wanted[0]!.level).toBe(MAX_LEVEL);
    const { wanted: full } = selectChunks(view, 3, all);
    const order = full.filter((c) => c.level === 2);
    const rank = (ahead: boolean) =>
      order.findIndex((c) => {
        const center = (c.ix + 0.5) * chunkSize(2);
        return distance(c, camera.x, camera.z) > 3000 && (ahead ? center > camera.x + 3000 : center < camera.x - 3000);
      });
    expect(rank(true)).toBeLessThan(rank(false));
  });
});

// WebGL2 が保証する配列テクスチャの層は 256 なので、その GPU でも全部のチャンクが入る
it('fits into 256 texture layers at the lowest split factor', () => {
  for (let i = 0; i < 40; i++) {
    const { wanted } = selectChunks({ x: i * 977.7, z: i * 3313.1, forwardX: 1, forwardZ: 0 }, 1, () => true);
    expect(wanted.length).toBeLessThanOrEqual(256);
  }
});

describe('chunkKey', () => {
  it('is a number which differs for every level and place, on both sides of the origin', () => {
    const ids = [];
    for (let level = 0; level <= MAX_LEVEL; level++) {
      const edges = [-(2 ** 20), -1, 0, 1, 2 ** 20 - 1];
      for (const ix of edges) for (const iz of edges) ids.push({ level, ix, iz });
    }
    const keys = ids.map(chunkKey);
    expect(keys.every((key) => Number.isSafeInteger(key))).toBe(true);
    expect(new Set(keys).size).toBe(ids.length);
  });
});
