import { describe, expect, it } from 'vitest';
import { buildWhaleMesh } from '../whale/buildMesh';
import { headSwell } from '../whale/headSwell';
import { calfOf, HEAD_PIVOT, individualOf, type Individual } from '../whale/individual';
import { BLUE_FEATURES } from '../whale/shapes/blue';
import { shapeOf, SPECIES, SPECIES_IDS } from '../whale/species';
import { cullRadius } from './anchored';
import { bodyHull, HULL_SLICES, type BodyHull } from './bodyHull';

/** surfaceAt が画素を体とみなす判定 */
function hullContains({ xMin, xMax, slices }: BodyHull, [x, y, z]: [number, number, number]) {
  const slice = slices[Math.floor(((x - xMin) / (xMax - xMin)) * HULL_SLICES)];
  return slice !== undefined && y >= slice[0] && y <= slice[1] && Math.abs(z) <= slice[2];
}

/** whale.ts の頂点シェーダーが、しなりの前に掛ける個体差。背びれと頭 */
function shaped(individual: Individual, [x, y, z]: number[], fin: number[], swell: boolean): [number, number, number] {
  const shape = shapeOf(individual.species, individual.variant);
  const L = shape.length;
  const pivot = HEAD_PIVOT * L;
  if (x! > pivot) {
    const t = Math.min(1, (x! - pivot) / (0.12 * L));
    const k = 1 + (individual.headScale - 1) * t * t * (3 - 2 * t);
    y! *= k;
    z! *= k;
    x = pivot + (x! - pivot) * individual.headScale;
  }
  y! += fin[2]! * Math.max(0, y! - 0.05 * L) * Math.max(0, individual.dorsalHeight - 1);
  const k = swell ? headSwell(x! / L) : 1;
  return [x!, y! * k, z! * k];
}

const everyVariant = SPECIES_IDS.flatMap((species) => SPECIES[species].variants.map((v) => ({ species, variant: v.id })));

describe('体を囲む形', () => {
  // near は頂点が多いので、牙のある 1 種だけを調べる
  it.each(everyVariant.flatMap((v) => (v.species === 'narwhal' ? (['near', 'mid', 'lowPoly'] as const) : (['mid', 'lowPoly'] as const)).map((lod) => ({ ...v, lod }))))('$species $variant $lod のメッシュの頂点をすべて含む', ({ species, variant, lod }) => {
    const mesh = buildWhaleMesh(species, variant, lod);
    const grown = { ...individualOf(species, 1), variant, dorsalHeight: 1.15 };
    const calf = { ...calfOf(species, 2, 20), variant };
    for (const individual of [grown, calf]) {
      for (const swell of [false, true]) {
        const hull = bodyHull(individual, swell);
        const outside: number[][] = [];
        for (let i = 0; i < mesh.positions.length / 3; i++) {
          const point = shaped(individual, [...mesh.positions.subarray(i * 3, i * 3 + 3)], [...mesh.fins.subarray(i * 4, i * 4 + 4)], swell);
          if (!hullContains(hull, point)) outside.push(point);
        }
        expect(outside).toEqual([]);
      }
    }
  });

  it('口を開けたシロナガスクジラの下あごとのども含む', () => {
    const mesh = buildWhaleMesh('blue', 'adult', 'mid');
    const individual = individualOf('blue', 1);
    const L = shapeOf('blue', 'adult').length;
    const { mouth } = BLUE_FEATURES;
    const hull = bodyHull(individual, false, true);
    const outside: number[][] = [];
    for (let i = 0; i < mesh.positions.length; i += 3) {
      let [x, y, z] = [mesh.positions[i]!, mesh.positions[i + 1]!, mesh.positions[i + 2]!];
      const s = 0.5 - x / L;
      // whale.ts の iExtra.x の分岐。口の中の点は、口の線より下を下あごとする
      const at = Math.max(0, mouth.findIndex(([end]) => s <= end) - 1);
      const [from, to] = [mouth[at]!, mouth[at + 1]!];
      const lip = from[1] + (to[1] - from[1]) * Math.min(1, Math.max(0, (s - from[0]) / (to[0] - from[0])));
      if (y / L < lip && s < 0.56) {
        const hinge = [(0.5 - mouth.at(-1)![0]) * L, mouth.at(-1)![1] * L];
        if (s < 0.22) {
          const [dx, dy] = [x - hinge[0]!, y - hinge[1]!];
          x = hinge[0]! + Math.cos(-0.6) * dx - Math.sin(-0.6) * dy;
          y = hinge[1]! + Math.sin(-0.6) * dx + Math.cos(-0.6) * dy;
        }
        const pouch = Math.min(1, Math.max(0, (s - 0.08) / 0.16)) * Math.min(1, Math.max(0, (0.56 - s) / 0.26));
        y -= pouch * L * 0.07;
        z *= 1 + pouch * 0.75;
      }
      if (!hullContains(hull, [x, y, z])) outside.push([x, y, z]);
    }
    expect(outside).toEqual([]);
  });

  it('体から離れた水面や地面は含まない', () => {
    const individual = individualOf('humpback', 1);
    const L = shapeOf('humpback', individual.variant).length;
    const hull = bodyHull(individual, false);
    expect(hull.slices).toHaveLength(HULL_SLICES);
    for (const point of [[0, 0.3 * L, 0], [0, -0.45 * L, 0], [0, 0, 0.6 * L], [0.6 * L, 0, 0], [-0.6 * L, 0, 0], [0.2 * L, 0.2 * L, 0]]) {
      expect(hullContains(hull, point as [number, number, number])).toBe(false);
    }
  });
});

describe('画面に入るかを調べる球', () => {
  it.each(everyVariant)('$species $variant の体を囲む形は、createAnchor が画面に入るかを調べる球に収まる', ({ species, variant }) => {
    const individuals = Array.from({ length: 500 }, (_, seed) => individualOf(species, seed + 1))
      .filter((individual) => individual.variant === variant)
      .slice(0, 20);
    expect(individuals.length).toBeGreaterThan(0);
    for (const individual of individuals) {
      expect(bodyHull(individual, true, true).radius * individual.scale).toBeLessThanOrEqual(cullRadius(individual));
    }
  });
});
