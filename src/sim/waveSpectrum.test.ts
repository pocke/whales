import { describe, expect, it } from 'vitest';
import { WAVE_TILE, WIND, waveSpectrum } from './waveSpectrum';

describe('wave spectrum', () => {
  const waves = waveSpectrum(32);

  it('has waves which fit the tile a whole number of times', () => {
    for (const { kx, ky } of waves) {
      expect(Number.isInteger(kx) && Number.isInteger(ky)).toBe(true);
      expect(Math.hypot(kx, ky)).toBeGreaterThanOrEqual(3);
    }
  });

  it('moves longer waves faster, as gravity waves do', () => {
    for (const { kx, ky, omega } of waves) {
      expect(omega).toBeCloseTo(Math.sqrt((9.8 * 2 * Math.PI * Math.hypot(kx, ky)) / WAVE_TILE), 6);
    }
  });

  it('keeps the steepness of the whole sea whatever the number of waves', () => {
    for (const count of [16, 32]) {
      const meanSquare = waveSpectrum(count).reduce((sum, wave) => sum + wave.slope ** 2 / 2, 0);
      expect(Math.sqrt(meanSquare)).toBeCloseTo(0.14, 6);
    }
  });

  it('runs mostly with the wind', () => {
    let along = 0;
    let total = 0;
    for (const { kx, ky, slope } of waves) {
      along += (slope * (kx * WIND.x + ky * WIND.z)) / Math.hypot(kx, ky);
      total += slope;
    }
    expect(along / total).toBeGreaterThan(0.6);
  });
});
