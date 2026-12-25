import { describe, expect, it } from 'vitest';
import { ambienceLevels } from './ambience';

const state = { speed: 14, altitude: 120, cloud: 0, underwater: false, hour: 12 };
const levels = (change: Partial<typeof state>) => ambienceLevels({ ...state, ...change });

describe('ambienceLevels', () => {
  it('blows harder and brighter when faster or higher', () => {
    expect(levels({ speed: 28 }).windGain).toBeGreaterThan(levels({ speed: 6 }).windGain);
    expect(levels({ speed: 28 }).windFrequency).toBeGreaterThan(levels({ speed: 6 }).windFrequency);
    expect(levels({ altitude: 1500 }).windFrequency).toBeGreaterThan(levels({}).windFrequency);
  });

  it('lets the sea be heard only near the surface', () => {
    expect(levels({ altitude: 12 }).seaGain).toBeGreaterThan(levels({ altitude: 120 }).seaGain);
    expect(levels({ altitude: 1000 }).seaGain).toBeCloseTo(0);
  });

  it('muffles in clouds and underwater', () => {
    expect(levels({ cloud: 1 }).worldCutoff).toBeLessThan(levels({}).worldCutoff / 4);
    expect(levels({ underwater: true }).worldCutoff).toBeLessThan(levels({ cloud: 1 }).worldCutoff);
    expect(levels({ underwater: true }).windGain).toBe(0);
  });

  it('sounds a little darker at night', () => {
    expect(levels({ hour: 0 }).windFrequency).toBeLessThan(levels({}).windFrequency);
    expect(levels({ hour: 0 }).windFrequency).toBeGreaterThan(levels({}).windFrequency * 0.7);
  });
});
