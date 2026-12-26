import { describe, expect, it } from 'vitest';
import { createPuffCuller } from './puffCull';
import type { Plane } from './viewCull';
import type { PuffInstances } from './puffInstances';

/** z が負の側を見る、左右に 45 度ずつの視界 */
const h = Math.SQRT1_2;
const planes: Plane[] = [
  { x: h, y: 0, z: -h, w: 0 },
  { x: -h, y: 0, z: -h, w: 0 },
];
const eye = { x: 0, y: 0, z: 0 };
const ahead = { x: 0, y: 0, z: -1 };
const up = { x: 0, y: 1, z: 0 };

function puffs(places: [number, number, number][], radius = 10, base = -1000): PuffInstances {
  const matrices = new Float32Array(places.length * 16);
  const clouds = new Float32Array(places.length * 4);
  const heights = new Float32Array(places.length);
  places.forEach(([x, y, z], i) => {
    matrices.set([radius, 0, 0, 0, 0, radius, 0, 0, 0, 0, radius, 0, x, y, z, 1], i * 16);
    clouds.set([x, base, z, 100], i * 4);
    heights[i] = i + 1;
  });
  return { matrices, clouds, heights };
}

const output = (n: number) => ({
  matrices: new Float32Array(n * 16),
  clouds: new Float32Array(n * 4),
  heights: new Float32Array(n),
});

const shown = (source: PuffInstances, reach = 1) => {
  const out = output(source.heights.length);
  const count = createPuffCuller(reach).cull(source, out, { planes, eye, ahead, up, lens: [1] });
  return Array.from(out.heights.subarray(0, count!));
};

describe('createPuffCuller', () => {
  it('keeps the puffs in the view and near its edges, in their order', () => {
    // 2 番目は後ろ、3 番目は真横の遠く
    expect(shown(puffs([[0, 0, -500], [0, 0, 500], [900, 0, -100], [100, 0, -500]]))).toEqual([1, 4]);
  });

  it('moves the whole shape and cloud of each puff it keeps', () => {
    const source = puffs([[0, 0, 500], [100, 2, -500]]);
    const out = output(2);
    createPuffCuller(1).cull(source, out, { planes, eye, ahead, up, lens: [1] });
    expect(out.matrices.slice(0, 16)).toEqual(source.matrices.slice(16));
    expect(out.clouds.slice(0, 4)).toEqual(source.clouds.slice(4));
  });

  it('keeps a puff just outside which a small turn would bring in', () => {
    expect(shown(puffs([[560, 0, -500]]))).toEqual([1]);
  });

  it('counts the bulges of the puff and the flat bottom raised to the base of its cloud', () => {
    const outside = puffs([[800, 0, -500]]);
    expect(shown(outside)).toEqual([]);
    expect(shown(outside, 20)).toEqual([1]);
    expect(shown(puffs([[800, 0, -500]], 10, 300))).toEqual([1]);
  });

  it('chooses again when a turn and a roll, each small, add up to more than the margin', () => {
    const source = puffs([[0, 0, -500]]);
    const culler = createPuffCuller(1);
    const out = output(1);
    const view = { planes, eye, ahead, up, lens: [1] };
    culler.cull(source, out, view);
    const turned = { ...view, ahead: { x: 0.17, y: 0, z: -0.985 }, up: { x: 0.17, y: 0.985, z: 0 } };
    expect(culler.cull(source, out, turned)).toBe(1);
  });

  it('chooses again only after the view or the puffs have changed much', () => {
    const source = puffs([[0, 0, -500]]);
    const culler = createPuffCuller(1);
    const out = output(1);
    const view = { planes, eye, ahead, up, lens: [1] };
    expect(culler.cull(source, out, view)).toBe(1);
    expect(culler.cull(source, out, { ...view, eye: { x: 5, y: 0, z: 0 } })).toBeNull();
    expect(culler.cull(source, out, { ...view, ahead: { x: 0.05, y: 0, z: -0.9987 } })).toBeNull();
    expect(culler.cull(source, out, { ...view, eye: { x: 30, y: 0, z: 0 } })).toBe(1);
    expect(culler.cull(source, out, { ...view, ahead: { x: 0.34, y: 0, z: -0.94 } })).toBe(1);
    expect(culler.cull(source, out, { ...view, up: { x: 0.34, y: 0.94, z: 0 } })).toBe(1);
    expect(culler.cull(source, out, { ...view, lens: [2] })).toBe(1);
    expect(culler.cull(puffs([[0, 0, -500]]), out, { ...view, lens: [2] })).toBe(1);
  });
});
