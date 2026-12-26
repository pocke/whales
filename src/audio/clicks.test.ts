import { describe, expect, it } from 'vitest';
import { clickSamples } from './clicks';

const train = { start: 0, duration: 0.5, times: [0, 0.2, 0.4], frequency: 4000, decay: 0.003, pulses: 3, pulseInterval: 0.005, noise: 0.5, gain: 0.4 };

describe('clickSamples', () => {
  it('starts and ends in silence and stays within the gain', () => {
    const samples = clickSamples(train, 48000, 1);
    expect(samples.length).toBe(24000);
    expect(samples[0]).toBe(0);
    expect(samples.at(-1)).toBe(0);
    const peak = samples.reduce((max, x) => Math.max(max, Math.abs(x)), 0);
    expect(peak).toBeGreaterThan(0.2);
    expect(peak).toBeLessThanOrEqual(0.4 + 1e-6);
  });

  it('keeps the waveform of the clicks', () => {
    const samples = clickSamples(train, 48000, 1);
    const expected = [[60, -0.019545387], [100, 0.207869202], [300, -0.071346454], [9700, 0.124048248], [19500, -0.038365599]] as const;
    for (const [at, value] of expected) expect(samples[at]).toBeCloseTo(value, 7);
  });
});
