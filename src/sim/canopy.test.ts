import { describe, expect, it } from 'vitest';
import { CANOPY_SIZE, CANOPY_TEXEL, splatCanopy } from './canopy';

const at = (map: Uint8Array, x: number, z: number) => map[Math.floor(z / CANOPY_TEXEL) * CANOPY_SIZE + Math.floor(x / CANOPY_TEXEL)];

describe('splatCanopy', () => {
  it('darkens the ground under a crown and fades at its edge', () => {
    const map = new Uint8Array(CANOPY_SIZE ** 2);
    splatCanopy(map, 101, 201, 6);
    expect(at(map, 101, 201)).toBe(255);
    expect(at(map, 106.5, 201)).toBeGreaterThan(0);
    expect(at(map, 106.5, 201)).toBeLessThan(255);
    expect(at(map, 111, 201)).toBe(0);
  });

  it('keeps the darker value where crowns overlap', () => {
    const map = new Uint8Array(CANOPY_SIZE ** 2);
    splatCanopy(map, 101, 201, 6);
    splatCanopy(map, 109, 201, 6);
    expect(at(map, 101, 201)).toBe(255);
  });

  it('ignores the part outside the map', () => {
    const map = new Uint8Array(CANOPY_SIZE ** 2);
    splatCanopy(map, 0, 0, 6);
    splatCanopy(map, CANOPY_SIZE * CANOPY_TEXEL + 20, 50, 6);
    expect(at(map, 1, 1)).toBe(255);
    expect(map.filter((v) => v > 0).length).toBeLessThan(20);
  });
});
