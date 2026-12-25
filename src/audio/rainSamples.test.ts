import { describe, expect, it } from 'vitest';
import { rainSamples } from './rainSamples';

describe('rainSamples', () => {
  const samples = rainSamples(2, 8000, 3);

  it('is a loop of separate drops within range', () => {
    expect(samples).toHaveLength(16000);
    expect(Math.max(...samples.map(Math.abs))).toBeLessThanOrEqual(1);
    const quiet = samples.filter((v) => Math.abs(v) < 0.02).length / samples.length;
    expect(quiet).toBeGreaterThan(0.3);
    expect(quiet).toBeLessThan(0.95);
  });

  it('wraps drops around the end so that the loop has no gap', () => {
    const rms = (from: number) => Math.hypot(...samples.slice(from, from + 800)) / Math.sqrt(800);
    expect(rms(0)).toBeGreaterThan(rms(8000) * 0.4);
    expect(rms(15200)).toBeGreaterThan(rms(8000) * 0.4);
  });

  it('is the same for the same seed', () => {
    expect(rainSamples(2, 8000, 3)).toEqual(samples);
  });
});
