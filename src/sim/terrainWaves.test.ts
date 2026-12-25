import { describe, expect, it } from 'vitest';
import { PATTERN_PERIOD, waveHeight } from './terrainWaves';

describe('wave height', () => {
  it('repeats every pattern period, so the GPU can use wrapped coordinates', () => {
    for (let i = 0; i < 50; i++) {
      const x = i * 137.7;
      expect(waveHeight(x + PATTERN_PERIOD * 700, -x, i)).toBeCloseTo(waveHeight(x, -x, i), 6);
    }
  });

  it('stays small and moves over time', () => {
    for (let i = 0; i < 500; i++) expect(Math.abs(waveHeight(i * 7, i * 3, i))).toBeLessThan(1);
    expect(waveHeight(10, 10, 0)).not.toBeCloseTo(waveHeight(10, 10, 2), 3);
  });
});
