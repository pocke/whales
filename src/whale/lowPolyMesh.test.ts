import { describe, expect, it } from 'vitest';
import { buildLowPolyMesh, PAINT } from './lowPolyMesh';
import type { WhaleMeshData } from './buildMesh';
import { shapeOf, SPECIES, SPECIES_IDS } from './species';

const every = SPECIES_IDS.flatMap((id) => SPECIES[id].variants.map(({ id: variant }) => [id, variant] as const));

const faces = (mesh: WhaleMeshData) =>
  Array.from({ length: mesh.indices.length / 3 }, (_, t) => {
    const ids = [0, 1, 2].map((k) => mesh.indices[3 * t + k]!);
    const corners = ids.map((i) => [0, 1, 2].map((a) => mesh.positions[3 * i + a]!));
    const centre = [0, 1, 2].map((a) => (corners[0]![a]! + corners[1]![a]! + corners[2]![a]!) / 3);
    return { ids, centre, paint: mesh.paint![ids[0]!]! };
  });

describe.each(every)('%s %s low poly mesh', (id, variant) => {
  const mesh = buildLowPolyMesh(id, variant);

  it('has a few hundred large faces', () => {
    expect(mesh.indices.length / 3).toBeGreaterThan(150);
    expect(mesh.indices.length / 3).toBeLessThan(1000);
  });

  it('gives each face one colour', () => {
    for (const { ids } of faces(mesh)) expect(new Set(ids.map((i) => mesh.paint![i])).size).toBe(1);
  });

  it('has a dark eye on each side', () => {
    const eyes = faces(mesh).filter((face) => face.paint === PAINT.eye);
    expect(eyes.some((face) => face.centre[2]! > 0)).toBe(true);
    expect(eyes.some((face) => face.centre[2]! < 0)).toBe(true);
  });
});

/** 体長を 1 とした、頂点の位置 */
const points = (id: (typeof SPECIES_IDS)[number], variant: string, fin: number) => {
  const mesh = buildLowPolyMesh(id, variant);
  const L = shapeOf(id, variant).length;
  return Array.from({ length: mesh.positions.length / 3 }, (_, i) => i)
    .filter((i) => mesh.fins[4 * i + fin]! > 0.5)
    .map((i) => [0, 1, 2].map((a) => mesh.positions[3 * i + a]! / L));
};
const reach = (list: number[][], axis: number) => Math.max(...list.map((p) => p[axis]!));

describe('low poly silhouettes', () => {
  it('give the humpback long flippers with a knobbed edge', () => {
    expect(reach(points('humpback', 'adult', 0), 2)).toBeGreaterThan(reach(points('blue', 'adult', 0), 2) * 1.5);
  });

  it('give the male orca a much taller dorsal fin than the female', () => {
    expect(reach(points('orca', 'male', 2), 1)).toBeGreaterThan(reach(points('orca', 'female', 2), 1) + 0.05);
  });

  it('give the male narwhal a tusk', () => {
    expect(points('narwhal', 'male', 3).length).toBeGreaterThan(0);
    expect(points('narwhal', 'female', 3)).toEqual([]);
  });

  it('paint the white patch behind the eye of the orca', () => {
    const mesh = buildLowPolyMesh('orca', 'male');
    const L = shapeOf('orca', 'male').length;
    const patch = faces(mesh).filter(
      ({ paint, centre }) => paint === PAINT.belly && centre[0]! / L > 0.3 && centre[1]! > 0 && centre[1]! / L < 0.06,
    );
    expect(patch.length).toBeGreaterThanOrEqual(4);
  });
});
