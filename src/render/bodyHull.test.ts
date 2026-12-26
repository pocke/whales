import { describe, expect, it } from 'vitest';
import { buildWhaleMesh } from '../whale/buildMesh';
import { headSwell } from '../whale/headSwell';
import { calfOf, HEAD_PIVOT, individualOf, type Individual } from '../whale/individual';
import { shapeOf, SPECIES, SPECIES_IDS } from '../whale/species';
import { bodyHull, hullContains, HULL_SLICES } from './bodyHull';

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
  it.each(everyVariant.flatMap((v) => (['mid', 'lowPoly'] as const).map((lod) => ({ ...v, lod }))))('$species $variant $lod のメッシュの頂点をすべて含む', ({ species, variant, lod }) => {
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
