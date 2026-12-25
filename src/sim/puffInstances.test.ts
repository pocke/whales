import { Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { cloudsNear, createCloudField, placedPuff, PUFF_SQUASH, addCloud, setCloudAmount } from './clouds';
import { puffInstances, type PuffView } from './puffInstances';

/** 生成される雲を消して、足した雲だけにする */
function field(...xs: number[]) {
  const clouds = createCloudField();
  setCloudAmount(clouds, 0);
  for (const x of xs) addCloud(clouds, { x, z: 50, base: 900, puffs: [{ x: 10, y: 1000, z: -20, radius: 200 }] });
  return clouds;
}

const view = (given: Partial<PuffView> = {}): PuffView => ({
  x: 0,
  y: 1000,
  z: 0,
  radius: 12_500,
  nearRadius: 3000,
  nearCapacity: 10,
  farCapacity: 10,
  ...given,
});

describe('the instances of the mesh clouds', () => {
  it('splits the puffs by distance, with positions relative to the viewer', () => {
    const { near, far } = puffInstances(field(1000, 8000), view({ x: 100 }));
    expect([near.heights.length, far.heights.length]).toEqual([1, 1]);
    expect([near.matrices[12], near.matrices[13], near.matrices[14]]).toEqual([910, 1000, 30]);
    expect([...near.clouds]).toEqual([900, 900, 50, Math.fround(Math.hypot(10, 20) + 200)]);
    expect(near.heights[0]).toBeCloseTo(100 + 200 * PUFF_SQUASH, 3);
  });

  it('builds the same matrices as three.js does', () => {
    const clouds = createCloudField();
    const { far, near } = puffInstances(clouds, view({ nearCapacity: 5000, farCapacity: 20_000 }));
    const { cloud, strength } = cloudsNear(clouds, 0, 0, 12_500)[0]!;
    const puff = placedPuff(cloud, cloud.puffs[0]!, strength);
    const expected = new Matrix4().compose(
      new Vector3(puff.x, puff.y, puff.z),
      new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), puff.yaw),
      new Vector3(puff.radius, puff.radius * PUFF_SQUASH, puff.radius),
    );
    const wanted = expected.elements.map(Math.fround);
    const found = [near, far].some(({ matrices }) =>
      Array.from({ length: matrices.length / 16 }, (_, i) => matrices.subarray(i * 16, i * 16 + 16)).some((m) =>
        m.every((v, k) => Math.abs(v - wanted[k]!) < 1e-2),
      ),
    );
    expect(found).toBe(true);
  });

  it('orders them from the farthest, and drops the farthest when they do not fit', () => {
    const { far } = puffInstances(field(4000, 9000, 6000), view({ farCapacity: 2 }));
    expect(far.heights.length).toBe(2);
    expect([far.matrices[12], far.matrices[28]]).toEqual([6010, 4010]);
  });
});
