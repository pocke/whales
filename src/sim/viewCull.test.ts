import { describe, expect, it } from 'vitest';
import { cullPlaced, type CullView } from './viewCull';

/** z が負の側を見る、左右に 45 度ずつの視界 */
const h = Math.SQRT1_2;
const view: CullView = {
  planes: [
    { x: h, y: 0, z: -h, w: 0 },
    { x: -h, y: 0, z: -h, w: 0 },
  ],
  eye: { x: 0, y: 0, z: 0 },
  ahead: { x: 0, y: 0, z: -1 },
  up: { x: 0, y: 1, z: 0 },
  lens: [1],
};

describe('cullPlaced', () => {
  it('keeps the things which reach into the view, with their other values, in order', () => {
    // xyz と大きさ。2 番目は後ろ、3 番目は大きいので、視界の外の根元から届く
    const place = new Float32Array([0, 0, -50, 1, 0, 0, 50, 1, 110, 0, -50, 40, 0, 0, -9, 2]);
    const form = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const out = { place: new Float32Array(16), form: new Float32Array(8) };
    expect(cullPlaced({ place, form, count: 4 }, out, view, 1.2)).toBe(3);
    expect(Array.from(out.place.subarray(0, 12))).toEqual([0, 0, -50, 1, 110, 0, -50, 40, 0, 0, -9, 2]);
    expect(Array.from(out.form.subarray(0, 6))).toEqual([1, 2, 5, 6, 7, 8]);
  });

  it('looks only at the filled part', () => {
    const place = new Float32Array([0, 0, -50, 1, 0, 0, -60, 1]);
    const out = { place: new Float32Array(8), form: new Float32Array(4) };
    expect(cullPlaced({ place, form: new Float32Array(4), count: 1 }, out, view, 1)).toBe(1);
  });
});
