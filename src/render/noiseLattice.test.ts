import { describe, expect, it } from 'vitest';
import { NOISE_LATTICE, noiseLattice } from './noiseLattice';

describe('noiseLattice', () => {
  const data = noiseLattice().image.data as Uint8Array;

  it('spreads the values evenly over 0 to 1, as the hash does', () => {
    const counts = [0, 0, 0, 0];
    for (const value of data) counts[value >> 6]!++;
    for (const count of counts) expect(count / data.length).toBeCloseTo(0.25, 2);
  });

  it('has unrelated neighbours along every axis', () => {
    for (const step of [1, NOISE_LATTICE, NOISE_LATTICE ** 2]) {
      let sum = 0;
      for (let i = 0; i + step < data.length; i++) sum += (data[i]! / 255 - 0.5) * (data[i + step]! / 255 - 0.5);
      // 一様な値の分散は 1/12
      expect(Math.abs(sum / (data.length - step)) * 12).toBeLessThan(0.01);
    }
  });
});
