import { describe, expect, it } from 'vitest';
import { addCloud, createCloudField } from './clouds';
import { CLOUD_FADE, createRebuildCheck, decodeSkip, REBUILD_DISTANCE, SKIP, skipMap, distanceVolume, distanceVolumeSteps, decodeDistance, shadowMap, VOLUME } from './cloudMaps';
import { CEILING } from './flight';

function single() {
  const field = createCloudField();
  field.amount = 0;
  addCloud(field, { x: 1000, z: -500, base: 900, puffs: [{ x: 0, y: 1000, z: 0, radius: 200 }] });
  return field;
}

const column = (x: number, center: number, size: number, count: number) =>
  Math.floor(((x - center) / size + 0.5) * count);

describe('cloud maps', () => {
  it('stores the distance to the cloud surface around a center', () => {
    const data = distanceVolume(single(), 0, 0);
    const at = (x: number, y: number, z: number) => {
      const i = column(x, 0, VOLUME.size, VOLUME.columns);
      const k = column(z, 0, VOLUME.size, VOLUME.columns);
      const j = Math.floor(((y - VOLUME.bottom) / (VOLUME.top - VOLUME.bottom)) * VOLUME.layers);
      return decodeDistance(data[(k * VOLUME.layers + j) * VOLUME.columns + i]!);
    };
    expect(at(1000, 1000, -500)).toBeLessThan(-40);
    expect(Math.abs(at(1200, 1000, -500))).toBeLessThan(80);
    expect(at(4000, 1000, -500)).toBeGreaterThan(150);
    // 底は平ら
    expect(at(1000, 750, -500)).toBeGreaterThan(100);
  });

  it('marks the ground below a cloud in the shadow map, with a clear border', () => {
    const size = 24_000;
    const texels = 256;
    const map = shadowMap(single(), 0, 0, size, texels);
    const at = (x: number, z: number) =>
      map[column(z, 0, size, texels) * texels + column(x, 0, size, texels)]!;
    expect(at(1000, -500)).toBeGreaterThan(150);
    expect(at(3000, -500)).toBe(0);
    const field = single();
    addCloud(field, { x: -12_000, z: 0, base: 900, puffs: [{ x: 0, y: 1000, z: 0, radius: 500 }] });
    const edge = shadowMap(field, 0, 0, size, texels);
    for (let i = 0; i < texels; i++) expect(edge[i * texels]).toBe(0);
  });
});

describe('rebuild check', () => {
  it('asks to rebuild far from the center, and after changes at a limited rate', () => {
    const check = createRebuildCheck(100, 1);
    expect(check(0, 0, 0, 0)).toBe(true);
    expect(check(90, 0, 0, 5)).toBe(false);
    expect(check(110, 0, 0, 5)).toBe(true);
    expect(check(110, 0, 1, 5.5)).toBe(false);
    expect(check(110, 0, 1, 6.5)).toBe(true);
  });
});

describe('building the distance volume over several frames', () => {
  it('yields on the way and ends with the same volume', () => {
    const steps = distanceVolumeSteps(createCloudField(), 0, 0);
    let pauses = 0;
    let result = steps.next();
    while (!result.done) {
      pauses++;
      result = steps.next();
    }
    expect(pauses).toBeGreaterThan(10);
    expect(result.value).toEqual(distanceVolume(createCloudField(), 0, 0));
  });
});

describe('range of the maps', () => {
  it('reaches beyond where clouds fade out, even just before a rebuild', () => {
    const needed = CLOUD_FADE.end + REBUILD_DISTANCE;
    expect(VOLUME.size / 2).toBeGreaterThanOrEqual(needed);
  });

  it('covers the height up to which a whale can make clouds', () => {
    expect(VOLUME.top).toBeGreaterThanOrEqual(CEILING);
  });

  it('tells a ray how far it can go sideways without meeting a cloud', () => {
    const map = skipMap(single(), 0, 0);
    const at = (x: number, z: number) =>
      decodeSkip(map[column(z, 0, VOLUME.size, SKIP.texels) * SKIP.texels + column(x, 0, VOLUME.size, SKIP.texels)]!);
    expect(at(1000, -500)).toBe(0);
    expect(at(-6000, 6000)).toBe(SKIP.max);
    // 雲の表面 (中心から 200m) より手前で止まる
    for (const x of [1500, 2000, 2500]) {
      expect(at(x, -500)).toBeGreaterThan(0);
      expect(at(x, -500)).toBeLessThanOrEqual(x - 1200 + VOLUME.size / SKIP.texels);
    }
  });
});
