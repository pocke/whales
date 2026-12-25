import { describe, expect, it } from 'vitest';
import { createTerrain } from './terrain';

const grid = (size: number, step: number, at: (x: number, z: number) => number) => {
  const values: number[] = [];
  for (let x = -size; x <= size; x += step) for (let z = -size; z <= size; z += step) values.push(at(x, z));
  return values;
};

describe('terrain height', () => {
  it('depends only on the seed and the world position', () => {
    const a = createTerrain(7);
    const b = createTerrain(7);
    a.height(123456, -98765);
    expect(b.height(1500.5, -320.25)).toBe(a.height(1500.5, -320.25));
    expect(createTerrain(8).height(1500.5, -320.25)).not.toBe(a.height(1500.5, -320.25));
  });

  it('has deep sea, shallows, plains and high mountains', () => {
    const heights = grid(40000, 500, createTerrain(1).height);
    const share = (test: (h: number) => boolean) => heights.filter(test).length / heights.length;
    expect(share((h) => h < 0)).toBeGreaterThan(0.25);
    expect(share((h) => h < 0)).toBeLessThan(0.75);
    expect(share((h) => h < -200)).toBeGreaterThan(0);
    expect(share((h) => h < 0 && h > -10)).toBeGreaterThan(0.005);
    expect(share((h) => h > 0 && h < 80)).toBeGreaterThan(0.1);
    expect(share((h) => h > 1000)).toBeGreaterThan(0.001);
    expect(Math.min(...heights)).toBeGreaterThan(-420);
    expect(Math.max(...heights)).toBeLessThan(1900);
  });

  it('stays smooth millions of metres from the origin', () => {
    const { height } = createTerrain(1);
    for (let i = 0; i < 2000; i++) {
      const x = 5_000_000 + i * 37.3;
      const z = -3_000_000 + i * 11.9;
      expect(Math.abs(height(x + 0.5, z) - height(x, z))).toBeLessThan(2);
    }
  });
});
