import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { realisticBirdGeometry, realisticFishGeometry } from './realisticCreatures';

const vector = (geometry: THREE.BufferGeometry, name: string, i: number) =>
  new THREE.Vector3().fromBufferAttribute(geometry.getAttribute(name) as THREE.BufferAttribute, i);

/** 面積のある三角形を、頂点番号と表の向きにする */
function faces(geometry: THREE.BufferGeometry) {
  const index = geometry.getIndex()!;
  return Array.from({ length: index.count / 3 }, (_, t) => {
    const at = [0, 1, 2].map((i) => index.getX(t * 3 + i));
    const [a, b, c] = at.map((i) => vector(geometry, 'position', i));
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    const center = a.clone().add(b).add(c).divideScalar(3);
    return { at, normal, center, part: geometry.getAttribute('part').getX(at[0]) };
  }).filter((face) => face.normal.length() > 1e-7);
}

describe.each([
  ['fish', realisticFishGeometry, [0]],
  ['bird', realisticBirdGeometry, [0, 3]],
] as const)('realistic %s geometry', (_, create, bodies) => {
  const geometry = create();
  const all = faces(geometry);

  it('turns the faces of the body outwards', () => {
    const body = all.filter((f) => (bodies as readonly number[]).includes(f.part));
    // 胴の軸の高さは、同じ位置で輪切りにした頂点の平均
    const axis = (x: number) => {
      const ys = [...new Set(body.flatMap((f) => f.at))].map((i) => vector(geometry, 'position', i)).filter((p) => Math.abs(p.x - x) < 1e-4).map((p) => p.y);
      return ys.reduce((a, b) => a + b, 0) / ys.length;
    };
    const inward = body.filter((f) => {
      const height = f.at.reduce((sum, i) => sum + axis(vector(geometry, 'position', i).x), 0) / 3;
      return f.normal.y * (f.center.y - height) + f.normal.z * f.center.z < -1e-8;
    });
    expect(inward).toHaveLength(0);
  });

  it('gives every drawn vertex a unit normal', () => {
    for (const i of new Set(all.flatMap((f) => f.at))) expect(vector(geometry, 'normal', i).length()).toBeCloseTo(1, 4);
  });

  it('has no crease along the seam of the body', () => {
    const seen = new Map<string, THREE.Vector3>();
    for (const i of new Set(all.filter((f) => f.part === 0).flatMap((f) => f.at))) {
      const p = vector(geometry, 'position', i);
      const key = [p.x, p.y, p.z].map((v) => v.toFixed(4)).join();
      const other = seen.get(key);
      if (other) expect(vector(geometry, 'normal', i).dot(other)).toBeGreaterThan(0.99);
      seen.set(key, vector(geometry, 'normal', i));
    }
  });
});

describe('realistic bird wings', () => {
  it('face up on the upper side and down on the lower side', () => {
    const all = faces(realisticBirdGeometry());
    expect(all.filter((f) => f.part === 1 && f.normal.y < 0)).toHaveLength(0);
    expect(all.filter((f) => f.part === 2 && f.normal.y > 0)).toHaveLength(0);
  });
});
