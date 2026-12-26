import { describe, expect, it } from 'vitest';
import { addCloud, ADDED_CLOUD_TOP, CLOUD_SWELL, createCloudField, setCloudAmount, setCloudStrength } from './clouds';
import { baseMap, BULK, bulkVolume, CLOUD_FADE, createRebuildCheck, decodeBase, decodeSkip, NOISE_PERIOD, REBUILD_DISTANCE, SKIP, skipMap, distanceVolume, decodeDistance, FULL_PUFF, shadowMap, SHADOW, snapShadowCenter, VOLUME } from './cloudMaps';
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
  // 半径 puff の球 1 つだけの足した雲を、テクセルの中心に置いて、そこの距離を読む
  function addedAt(puff: number, strength = 1) {
    const field = createCloudField();
    field.amount = 0;
    // 消えかけの雲は底へ寄るので、縮んだ後の高さが 1000m になる所に置く
    const y = 900 + 100 / Math.sqrt(strength);
    const id = addCloud(field, { x: 0, z: 0, base: 900, puffs: [{ x: 0, y, z: 0, radius: puff }] });
    setCloudStrength(field, id, strength);
    const data = distanceVolume(field, -VOLUME.size / VOLUME.columns / 2, -VOLUME.size / VOLUME.columns / 2);
    const middle = VOLUME.columns / 2;
    const layer = Math.floor(((1000 - VOLUME.bottom) / (VOLUME.top - VOLUME.bottom)) * VOLUME.layers);
    return decodeDistance(data[(middle * VOLUME.layers + layer) * VOLUME.columns + middle]!);
  }

  it('bakes the ring a whale added thicker, so that noise does not wear it away', () => {
    expect(addedAt(8)).toBeLessThan(-10);
  });

  it('keeps the thin clouds a whale breathes out thin', () => {
    expect(addedAt(5, 0.45)).toBeGreaterThan(0);
  });

  it('thins the thickening of a ring while it fades away', () => {
    expect(addedAt(8, 0.25)).toBeGreaterThan(addedAt(8) + 8);
  });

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

describe('the periods of the noise read by the ray march', () => {
  it('all divide the period at which the noise offset wraps, so no pattern jumps when it does', () => {
    for (const period of Object.values(NOISE_PERIOD)) expect(NOISE_PERIOD.shape % period).toBe(0);
  });
});

describe('the map of cloud bases', () => {
  const read = (map: Uint8Array, x: number, z: number) =>
    decodeBase(map[column(z, 0, VOLUME.size, SKIP.texels) * SKIP.texels + column(x, 0, VOLUME.size, SKIP.texels)]!);
  const close = (value: number, base: number) => expect(Math.abs(value - base)).toBeLessThan(10);

  it('holds the base of the cloud over each point and around it', () => {
    const map = baseMap(single(), 0, 0);
    close(read(map, 1000, -500), 900);
    close(read(map, 1500, -500), 900);
  });

  it('keeps the lower base where clouds overlap', () => {
    const field = single();
    addCloud(field, { x: 1100, z: -500, base: 1500, puffs: [{ x: 0, y: 1600, z: 0, radius: 200 }] });
    close(read(baseMap(field, 0, 0), 1000, -500), 900);
  });

  it('gives each cloud its own base', () => {
    const field = single();
    addCloud(field, { x: -3000, z: 2000, base: 1500, puffs: [{ x: 0, y: 1600, z: 0, radius: 200 }] });
    const map = baseMap(field, 0, 0);
    close(read(map, -3000, 2000), 1500);
    close(read(map, 1000, -500), 900);
  });
});

describe('how big the cloud at each point is', () => {
  const bulk = (data: Uint8Array, x: number, y: number, z: number) => {
    const i = column(x, 0, VOLUME.size, BULK.columns);
    const k = column(z, 0, VOLUME.size, BULK.columns);
    const j = Math.floor(((y - VOLUME.bottom) / (VOLUME.top - VOLUME.bottom)) * BULK.layers);
    return data[(k * BULK.layers + j) * BULK.columns + i]! / 255;
  };

  // 雨の量の world 1 にある、球の半径が 39m までの雲。低い大きな雲 (底 632m) の近くに浮かぶ
  function rainy() {
    const field = createCloudField(1);
    setCloudAmount(field, 1.6);
    return field;
  }
  const small = { x: -3123, y: 1440, z: 1076, radius: 39 };

  it('is in proportion to the largest puff of a small cloud', () => {
    const data = bulkVolume(rainy(), 0, 0);
    expect(bulk(data, small.x, small.y, small.z)).toBeCloseTo(small.radius / FULL_PUFF, 1);
  });

  it('tells a small cloud apart from the big one below it', () => {
    const field = createCloudField(6);
    setCloudAmount(field, 1.6);
    const data = bulkVolume(field, 0, 0);
    expect(bulk(data, 2149, 1663, -2841)).toBeCloseTo(40 / FULL_PUFF, 1);
    expect(bulk(data, 2149, 800, -2841)).toBe(1);
  });

  it('shrinks while a cloud is fading away', () => {
    const field = rainy();
    setCloudStrength(field, '1:1:-4,1', 0.25);
    const data = bulkVolume(field, 0, 0);
    expect(bulk(data, small.x, 1430, small.z)).toBeCloseTo(small.radius / 2 / FULL_PUFF, 1);
  });

  it('stays full for clouds that a whale added, so that its rings do not fade out', () => {
    const field = single();
    addCloud(field, { x: -3000, z: 2000, base: 1400, puffs: [{ x: 0, y: 1410, z: 0, radius: 8 }] });
    expect(bulk(bulkVolume(field, 0, 0), -3000, 1410, 2000)).toBe(1);
  });
});

describe('the range of the shadow map', () => {
  it('covers every lookup from the ground where clouds are still visible', () => {
    // cloudShadow は高さ 1000m の雲まで、太陽の高さを 0.25 で打ち切ってたどる
    const lookupOffset = 1000 / 0.25;
    // 中心を丸めるぶんの半テクセルと、空けてある端の 1 列を除いた範囲
    const usable = SHADOW.size / 2 - (SHADOW.size / SHADOW.texels) * 1.5;
    expect(usable).toBeGreaterThanOrEqual(CLOUD_FADE.end + REBUILD_DISTANCE + lookupOffset);
  });
});

describe('rebuilding the shadow map at another place', () => {
  it('keeps the shadows where they were', () => {
    const { size, texels } = SHADOW;
    const texel = size / texels;
    const field = createCloudField();
    const before = snapShadowCenter(0);
    const after = snapShadowCenter(1500);
    const shift = Math.round((after - before) / texel);
    const a = shadowMap(field, before, 0, size, texels);
    const b = shadowMap(field, after, 0, size, texels);
    expect((after - before) / texel).toBeCloseTo(shift, 6);
    let largest = 0;
    for (let k = 64; k < 192; k++) {
      for (let i = 64; i < 192; i++) {
        largest = Math.max(largest, Math.abs(a[k * texels + i + shift]! - b[k * texels + i]!));
      }
    }
    expect(largest).toBe(0);
  });
});

describe('the range of the distance volume for added clouds', () => {
  it('leaves room above them for the noise which swells the surface', () => {
    expect(VOLUME.top).toBeGreaterThanOrEqual(ADDED_CLOUD_TOP + CLOUD_SWELL);
  });
});
