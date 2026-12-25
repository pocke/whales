import { describe, expect, it } from 'vitest';
import {
  addCloud,
  cloudDensity,
  cloudsNear,
  cloudSpaceOffset,
  createCloudField,
  placedPuff,
  puffScale,
  removeCloud,
  setCloudStrength,
  type Cloud,
  ADDED_CLOUD_TOP,
  PUFF_SQUASH,
} from './clouds';

const ids = (clouds: { cloud: Cloud }[]) => new Set(clouds.map((c) => c.cloud.id));

describe('cloud field', () => {
  it('is decided by the seed and the place', () => {
    const a = cloudsNear(createCloudField(7), 100_000, -50_000, 6000);
    const b = cloudsNear(createCloudField(7), 100_000, -50_000, 6000);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(20);
    expect(cloudsNear(createCloudField(8), 100_000, -50_000, 6000)).not.toEqual(a);
  });

  it('keeps every cloud between 500m and 1900m, with large and small ones', () => {
    const clouds = cloudsNear(createCloudField(), 0, 0, 20_000);
    for (const { cloud } of clouds) {
      for (const puff of cloud.puffs) {
        expect(puff.y - puff.radius * 0.82).toBeLessThan(1900);
        expect(puff.y + puff.radius * 0.82).toBeLessThanOrEqual(1900);
        expect(cloud.base).toBeGreaterThanOrEqual(500);
      }
    }
    const sizes = clouds.map((c) => c.cloud.radius);
    expect(Math.min(...sizes)).toBeLessThan(120);
    expect(Math.max(...sizes)).toBeGreaterThan(400);
  });

  it('has more clouds when the amount grows, keeping the ones already there', () => {
    const field = createCloudField();
    const count = (amount: number) => {
      field.amount = amount;
      return ids(cloudsNear(field, 0, 0, 10_000));
    };
    const none = count(0);
    const usual = count(1);
    const many = count(1.6);
    expect(none.size).toBe(0);
    expect(many.size).toBeGreaterThan(usual.size * 1.3);
    expect([...usual].every((id) => many.has(id))).toBe(true);
  });

  it('can thin out, remove and add single clouds', () => {
    const field = createCloudField();
    const center = ({ cloud }: { cloud: Cloud }) => {
      const puff = cloud.puffs[0]!;
      return [cloud.x + puff.x, puff.y, cloud.z + puff.z] as const;
    };
    // 他の雲と重ならない雲を選ぶ
    const first = cloudsNear(field, 0, 0, 5000).find((candidate) => {
      const alone = createCloudField();
      removeCloud(alone, candidate.cloud.id);
      return cloudDensity(alone, ...center(candidate)) === 0;
    })!;
    const at = () => cloudDensity(field, ...center(first));
    expect(at()).toBeCloseTo(1, 6);
    const revision = field.revision;
    setCloudStrength(field, first.cloud.id, 0.5);
    expect(field.revision).toBeGreaterThan(revision);
    removeCloud(field, first.cloud.id);
    expect(ids(cloudsNear(field, 0, 0, 5000)).has(first.cloud.id)).toBe(false);

    const id = addCloud(field, { x: 0, z: 0, base: 2000, puffs: [{ x: 0, y: 2050, z: 0, radius: 100 }] });
    expect(cloudDensity(field, 0, 2050, 0)).toBeCloseTo(1, 6);
    removeCloud(field, id);
    expect(cloudDensity(field, 0, 2050, 0)).toBe(0);
  });

  it('is empty outside the clouds and between 0 and 1 across their edge', () => {
    const field = createCloudField();
    expect(cloudDensity(field, 0, 100, 0)).toBe(0);
    addCloud(field, { x: 0, z: 0, base: 2000, puffs: [{ x: 0, y: 2100, z: 0, radius: 100 }] });
    let previous = 1;
    for (let x = 0; x <= 150; x += 5) {
      const density = cloudDensity(field, x, 2100, 0);
      expect(previous - density).toBeGreaterThanOrEqual(0);
      expect(previous - density).toBeLessThan(0.25);
      previous = density;
    }
    expect(previous).toBe(0);
  });

  it('keeps clouds at the same world position when the origin moves, and drifts them with the wind', () => {
    const before = cloudSpaceOffset({ x: 0, z: 0 }, 100);
    const after = cloudSpaceOffset({ x: 1024, z: -2048 }, 100);
    // 同じ世界座標は、原点の移動の前後で雲の座標系の同じ点になる
    expect(3000 + before.x).toBeCloseTo(3000 - 1024 + after.x, 6);
    expect(500 + before.z).toBeCloseTo(500 + 2048 + after.z, 6);
    const later = cloudSpaceOffset({ x: 0, z: 0 }, 110);
    expect(before.x - later.x).toBeGreaterThan(30);
  });
});

describe('barely present clouds', () => {
  it('are tiny, so that every style can draw them by size alone', () => {
    expect(puffScale(0)).toBe(0);
    expect(puffScale(0.01)).toBeLessThan(0.15);
    expect(puffScale(1)).toBe(1);
  });
});

describe('thinning clouds', () => {
  const shrunk: Cloud = { id: 'a', x: 100, z: 200, base: 1000, radius: 300, puffs: [] };

  it('keep the direction of each puff, so that the surface does not spin', () => {
    const puff = { x: 200, y: 1100, z: -40, radius: 100 };
    expect(placedPuff(shrunk, puff, 0.98).yaw).toBeCloseTo(placedPuff(shrunk, puff, 1).yaw, 9);
  });

  it('are as dense inside as any cloud, only smaller', () => {
    const field = createCloudField();
    field.amount = 0;
    const id = addCloud(field, { x: 0, z: 0, base: 1000, puffs: [{ x: 0, y: 1100, z: 0, radius: 200 }] });
    field.strength.set(id, 0.25);
    expect(cloudDensity(field, 0, 1050, 0)).toBeCloseTo(1, 6);
    expect(cloudDensity(field, 0, 1100, 150)).toBe(0);
  });

  it('shrink as a whole, without coming apart into separate puffs', () => {
    const cloud: Cloud = { id: 'a', x: 100, z: 200, base: 1000, radius: 300, puffs: [] };
    const puff = { x: 200, y: 1100, z: -40, radius: 100 };
    expect(placedPuff(cloud, puff, 1)).toMatchObject({ x: 300, y: 1100, z: 160, radius: 100 });
    expect(placedPuff(cloud, puff, 0.25)).toMatchObject({ x: 200, y: 1050, z: 180, radius: 50 });
  });
});

describe('the height of added clouds', () => {
  const puffAt = (y: number, radius: number) => {
    const field = createCloudField();
    addCloud(field, { x: 0, z: 0, base: y - radius, puffs: [{ x: 0, y, z: 0, radius }] });
    return field.added[0]!;
  };

  it('lowers puffs which stick out of the range which can be drawn', () => {
    const cloud = puffAt(2300, 150);
    expect(cloud.puffs[0]!.y + 150 * PUFF_SQUASH).toBeCloseTo(ADDED_CLOUD_TOP);
    expect(cloud.base).toBeLessThanOrEqual(cloud.puffs[0]!.y);
  });

  it('moves the whole cloud down, keeping its shape', () => {
    const field = createCloudField();
    addCloud(field, {
      x: 0,
      z: 0,
      base: 2000,
      puffs: [
        { x: 0, y: 2050, z: 0, radius: 100 },
        { x: 0, y: 2300, z: 0, radius: 200 },
      ],
    });
    const { base, puffs } = field.added[0]!;
    expect([puffs[0]!.y - base, puffs[1]!.y - base]).toEqual([expect.closeTo(50), expect.closeTo(300)]);
    expect(puffs[1]!.y + 200 * PUFF_SQUASH).toBeCloseTo(ADDED_CLOUD_TOP);
  });

  it('leaves lower clouds as they are', () => {
    expect(puffAt(1500, 150).puffs[0]!.y).toBe(1500);
  });
});
