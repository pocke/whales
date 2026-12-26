import { describe, expect, it } from 'vitest';
import { buildWhaleMesh, LODS, type Lod, type WhaleMeshData } from './buildMesh';
import { bodyTable, interpolate, shapeField, sideAt, xOf } from './shape';
import { shapeOf, SPECIES, SPECIES_IDS } from './species';
import { surfaceNets } from './surfaceNets';
import { tuskAxis } from './tusk';

const cache = new Map<string, WhaleMeshData>();
const every = SPECIES_IDS.flatMap((id) => SPECIES[id].variants.map(({ id: variant }) => [id, variant] as const));
const meshOf = (id: (typeof SPECIES_IDS)[number], variant: string, lod: Lod) => {
  const key = `${id} ${variant} ${lod}`;
  if (!cache.has(key)) cache.set(key, buildWhaleMesh(id, variant, lod));
  return cache.get(key)!;
};
const vertex = (mesh: WhaleMeshData, i: number) => [0, 1, 2].map((a) => mesh.positions[3 * i + a]);
const isTusk = (mesh: WhaleMeshData, i: number) => mesh.fins[4 * i + 3] > 0.5;

/** 面ごとに頂点を持つメッシュは、同じ位置の頂点を 1 つとして数える */
function welded({ positions, indices, paint }: WhaleMeshData) {
  if (!paint) return indices;
  const seen = new Map<string, number>();
  return indices.map((i) => {
    const key = positions.slice(3 * i, 3 * i + 3).join();
    if (!seen.has(key)) seen.set(key, i);
    return seen.get(key)!;
  });
}

function unbalancedEdges(mesh: WhaleMeshData) {
  const indices = welded(mesh);
  const balance = new Map<string, number>();
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t + k];
      const b = indices[t + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      balance.set(key, (balance.get(key) ?? 0) + (a < b ? 1 : -1));
    }
  }
  return [...balance.values()].filter((v) => v !== 0).length;
}

function pieces({ positions, indices }: WhaleMeshData) {
  const parent = Int32Array.from({ length: positions.length / 3 }, (_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  for (let t = 0; t < indices.length; t += 3) {
    parent[root(indices[t + 1])] = root(indices[t]);
    parent[root(indices[t + 2])] = root(indices[t]);
  }
  return new Set(parent.map((_, i) => root(i))).size;
}

function signedVolume(mesh: WhaleMeshData) {
  let volume = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => vertex(mesh, mesh.indices[t + k]));
    volume +=
      (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return volume;
}

const BUDGET: Record<Lod, [number, number]> = {
  near: [40_000, 75_000],
  mid: [4_000, 16_000],
  far: [250, 1_000],
  lowPoly: [150, 1_000],
};

describe.each(every)('%s %s mesh', (id, variant) => {
  const length = SPECIES[id].variants.find((v) => v.id === variant)!.length;

  it.each(LODS)('%s is closed, faces outward and stays within its triangle budget', { timeout: 60_000 }, (lod) => {
    const mesh = meshOf(id, variant, lod);
    expect(unbalancedEdges(mesh)).toBe(0);
    expect(signedVolume(mesh)).toBeGreaterThan(0);
    expect(mesh.indices.length / 3).toBeGreaterThanOrEqual(BUDGET[lod][0]);
    expect(mesh.indices.length / 3).toBeLessThanOrEqual(BUDGET[lod][1]);
    expect(mesh.positions.every(Number.isFinite) && mesh.normals.every(Number.isFinite)).toBe(true);
  });

  it.each(LODS)('%s is as long as the whale, not counting the tusk', { timeout: 60_000 }, (lod) => {
    const mesh = meshOf(id, variant, lod);
    const xs = Array.from({ length: mesh.positions.length / 3 }, (_, i) => i)
      .filter((i) => !isTusk(mesh, i))
      .map((i) => mesh.positions[3 * i]);
    expect((Math.max(...xs) - Math.min(...xs)) / length).toBeGreaterThan(0.96);
    expect((Math.max(...xs) - Math.min(...xs)) / length).toBeLessThan(1.04);
  });

  it('meshes are mirrored left to right, except the tusk', () => {
    for (const lod of LODS) {
      const mesh = meshOf(id, variant, lod);
      const key = (p: number[]) => p.map((v) => Math.round(v * 500)).join();
      const body = Array.from({ length: mesh.positions.length / 3 }, (_, i) => i).filter((i) => !isTusk(mesh, i));
      const all = new Set(body.map((i) => key(vertex(mesh, i))));
      const unmatched = body.filter((i) => {
        const [x, y, z] = vertex(mesh, i);
        return !all.has(key([x, y, -z]));
      });
      expect(unmatched.length).toBe(0);
    }
  });

  it.each(['near', 'mid'] as const)('%s has no pieces broken off the thin fins', { timeout: 60_000 }, (lod) => {
    const mesh = meshOf(id, variant, lod);
    const tusk = id === 'narwhal' && variant === 'male' ? 1 : 0;
    expect(pieces(mesh)).toBe(1 + tusk);
  });
});

describe.each(['humpback', 'sperm', 'narwhal'] as const)('%s back', (id) => {
  const variant = SPECIES[id].variants[0].id;
  const shape = shapeOf(id, variant);
  const dorsal = shape.blades.find((b) => b.kind === 'dorsal')!;
  const L = shape.length;

  it.each(LODS)('%s does not grow a spike past the designed height of the fin or hump', (lod) => {
    const mesh = meshOf(id, variant, lod);
    const [s, y] = dorsal.root;
    const designed = Math.max(y + dorsal.length, interpolate(bodyTable(shape), s)[0]);
    const near = Array.from({ length: mesh.positions.length / 3 }, (_, i) => vertex(mesh, i)).filter(
      (p) => Math.abs(p[0] - xOf(shape, s)) < 0.08 * L,
    );
    // mid は格子が粗いぶん、ヒレの厚みの下限が大きい
    expect(Math.max(...near.map((p) => p[1])) / L).toBeLessThan(designed + (lod === 'mid' ? 0.012 : 0.009));
  });
});

describe('species meshes', () => {
  it.each(every)('%s %s does not move when surfaceNets skips far blocks', { timeout: 60_000 }, (id, variant) => {
    const shape = shapeOf(id, variant);
    const cell = shape.length / 70;
    const { sdf, min, max } = shapeField(shape, cell * 0.7);
    const half = Math.ceil(Math.max(-min[2], max[2]) / cell + 2) * cell;
    const low = [min[0] - 2 * cell, min[1] - 2 * cell, -half];
    const high = [max[0] + 2 * cell, max[1] + 2 * cell, half];
    const full = surfaceNets(sdf, low, high, cell);
    const fast = surfaceNets(sdf, low, high, cell, { skipFar: true, mirrorZ: true });
    expect(fast.indices.length).toBe(full.indices.length);
    expect(Math.max(...fast.positions.map((v, i) => Math.abs(v - full.positions[i])))).toBeLessThan(0.005);
  });

  it.each(every)('%s %s has its eye and blowhole on its own surface and its mouth inside its outline', (id, variant) => {
    const shape = shapeOf(id, variant);
    const { sdf } = shapeField(shape, 0);
    const { mouth, eye, blowhole } = SPECIES[id].variants.find((v) => v.id === variant)!;
    const [eyeS, eyeY] = SPECIES[id].features.eye;
    const [mouthS, mouthY] = SPECIES[id].features.mouth[0];
    const L = shape.length;
    expect(eye).toEqual([xOf(shape, eyeS), eyeY * L, sideAt(shape, eyeS, eyeY)]);
    expect(mouth).toEqual([xOf(shape, mouthS), mouthY * L, 0]);
    expect(sdf(...mouth)).toBeLessThan(L * 0.01);
    expect(Math.abs(sdf(...eye))).toBeLessThan(L * 0.01);
    expect(Math.abs(sdf(...blowhole.position))).toBeLessThan(L * 0.002);
  });
});

describe('orca near mesh', () => {
  it.each([
    ['male', 15],
    ['female', 6],
  ] as const)('%s has few triangles folded over', (variant, limit) => {
    const mesh = meshOf('orca', variant, 'near');
    let folded = 0;
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const ids = [0, 1, 2].map((k) => mesh.indices[t + k]);
      const [a, b, c] = ids.map((i) => vertex(mesh, i));
      const u = b.map((v, i) => v - a[i]);
      const w = c.map((v, i) => v - a[i]);
      const face = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const smooth = [0, 1, 2].map((k) => ids.reduce((s, i) => s + mesh.normals[3 * i + k], 0));
      const cos =
        face.reduce((s, v, k) => s + v * smooth[k], 0) / (Math.hypot(...face) * Math.hypot(...smooth) || 1);
      if (cos < -0.3) folded++;
    }
    expect(folded).toBeLessThan(limit);
  });
});

describe('narwhal tusk', () => {
  it.each(['near', 'mid'] as const)('%s grooves turn left towards the tip', (lod) => {
    const mesh = meshOf('narwhal', 'male', lod);
    const { origin, axis } = tuskAxis(shapeOf('narwhal', 'male'));
    const u = [-axis[2], 0, axis[0]].map((v) => v / Math.hypot(axis[0], axis[2]));
    const v = [axis[1] * u[2] - axis[2] * u[1], axis[2] * u[0] - axis[0] * u[2], axis[0] * u[1] - axis[1] * u[0]];
    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const rings = new Map<number, [angle: number, radius: number][]>();
    for (let i = 0; i < mesh.positions.length / 3; i++) {
      if (!isTusk(mesh, i)) continue;
      const p = vertex(mesh, i).map((c, a) => c - origin[a]);
      const along = dot(p, axis);
      // 同じ輪の頂点は軸上の位置が丸め誤差だけずれる
      const key = [...rings.keys()].find((k) => Math.abs(k - along) < 0.005) ?? along;
      if (!rings.has(key)) rings.set(key, []);
      rings.get(key)!.push([Math.atan2(dot(p, v), dot(p, u)), Math.hypot(...p.map((c, a) => c - axis[a] * along))]);
    }
    // 2 条の溝の山の向きを、輪ごとに半径の第 2 高調波の位相で取る
    const crests = [...rings.entries()]
      .filter(([, ring]) => ring.length > 1)
      .sort(([a], [b]) => a - b)
      .map(([, ring]) => {
        const sum = (f: (x: number) => number) => ring.reduce((s, [angle, r]) => s + r * f(2 * angle), 0);
        return Math.atan2(sum(Math.sin), sum(Math.cos)) / 2;
      });
    for (let i = 1; i < crests.length; i++) {
      let step = crests[i] - crests[i - 1];
      step -= Math.PI * Math.round(step / Math.PI);
      expect(step).toBeLessThan(0);
      expect(step).toBeGreaterThan(-Math.PI / 3);
    }
  });

  const mesh = meshOf('narwhal', 'male', 'near');
  const tusk = Array.from({ length: mesh.positions.length / 3 }, (_, i) => i)
    .filter((i) => isTusk(mesh, i))
    .map((i) => vertex(mesh, i));

  it('grows from the left side and reaches forward past the snout', () => {
    expect(tusk.every((p) => p[2] < 0)).toBe(true);
    expect(Math.max(...tusk.map((p) => p[0]))).toBeGreaterThan(SPECIES.narwhal.length * 0.9);
  });

  it('is absent from females', () => {
    const female = meshOf('narwhal', 'female', 'near');
    expect(female.fins.filter((v, i) => i % 4 === 3 && v > 0).length).toBe(0);
  });
});

describe('narwhal fluke', () => {
  it.each(['male', 'female'] as const)('tips of the %s are not bumpy up close', { timeout: 60_000 }, (variant) => {
    const mesh = meshOf('narwhal', variant, 'near');
    const { length } = shapeOf('narwhal', variant);
    const next = Array.from({ length: mesh.positions.length / 3 }, () => new Set<number>());
    for (let t = 0; t < mesh.indices.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const [a, b] = [mesh.indices[t + k], mesh.indices[t + ((k + 1) % 3)]];
        next[a].add(b);
        next[b].add(a);
      }
    }
    const tip = next
      .map((_, i) => i)
      .filter((i) => mesh.fins[4 * i + 1] > 0.8 && Math.abs(mesh.positions[3 * i + 2]) > length * 0.09);
    const dot = (i: number, j: number) => [0, 1, 2].reduce((sum, a) => sum + mesh.normals[3 * i + a] * mesh.normals[3 * j + a], 0);
    // 法線が隣と大きく違う頂点が多いほど、面がでこぼこしている
    const bumpy = tip.filter((i) => [...next[i]].reduce((sum, j) => sum + 1 - dot(i, j), 0) / next[i].size > 0.5);
    expect(tip.length).toBeGreaterThan(100);
    expect(bumpy.length / tip.length).toBeLessThan(0.1);
  });
});
