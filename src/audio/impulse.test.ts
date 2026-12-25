import { describe, expect, it } from 'vitest';
import { impulseResponse } from './impulse';

const energy = (samples: Float32Array) => samples.reduce((sum, x) => sum + x * x, 0);

describe('impulseResponse', () => {
  it('decays to silence and differs between the channels', () => {
    const [left, right] = impulseResponse(8000, 3, 1);
    expect(left.length).toBe(24000);
    expect(left).not.toEqual(right);
    expect(energy(left.slice(0, 8000))).toBeGreaterThan(energy(left.slice(16000)) * 100);
    expect(Math.abs(left.at(-1)!)).toBeLessThan(0.001);
  });
});
