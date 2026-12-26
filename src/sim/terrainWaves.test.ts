import { afterEach, describe, expect, it } from 'vitest';
import { crestHeight, PATTERN_PERIOD, setSwell, swellFor, waveHeight, lensPhase, SWELLS, wavePhase } from './terrainWaves';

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

describe('swells of the realistic sea', () => {
  afterEach(() => setSwell(0));

  it('are added to the height which the CPU judges by', () => {
    const flat = waveHeight(100, 200, 3);
    setSwell(1);
    const raised = Array.from({ length: 200 }, (_, i) => waveHeight(i * 3, i * 5, 3));
    expect(waveHeight(100, 200, 3)).not.toBeCloseTo(flat, 3);
    expect(Math.max(...raised)).toBeGreaterThan(0.6);
  });

  it('repeat every pattern period', () => {
    setSwell(1);
    expect(waveHeight(12 + PATTERN_PERIOD * 90, 34, 5)).toBeCloseTo(waveHeight(12, 34, 5), 6);
  });

  it('grow in rain and calm down in fog', () => {
    const clear = swellFor({ overcast: 0, rain: 0, fog: 0 });
    expect(swellFor({ overcast: 0.9, rain: 1, fog: 0 })).toBeGreaterThan(clear * 1.5);
    expect(swellFor({ overcast: 0.35, rain: 0, fog: 1 })).toBeLessThan(clear);
  });
});

describe('the highest crest', () => {
  afterEach(() => setSwell(0));

  it('covers every point of the sea, so that shaders can tell what is under it', () => {
    for (const gain of [0, 1, 1.8]) {
      setSwell(gain);
      for (let i = 0; i < 3000; i++) expect(Math.abs(waveHeight(i * 1.7, i * 2.9, i * 0.31))).toBeLessThanOrEqual(crestHeight());
    }
  });
});

describe('lensPhase', () => {
  it('matches the swell of the sea surface seen from the moved origin', () => {
    const wave = SWELLS[0];
    const time = 41.5;
    const origin = { x: -9 * 1024, z: 21 * 1024 };
    const x = 13.25;
    const z = -7.5;
    const turns = (wave.kx * (origin.x + x) + wave.kz * (origin.z + z)) / PATTERN_PERIOD;
    const onSurface = turns * Math.PI * 2 + wavePhase(wave.speed, time);
    const underwater = ((wave.kx * x + wave.kz * z) / PATTERN_PERIOD) * Math.PI * 2 + lensPhase(wave, time, origin);
    expect(Math.sin(underwater)).toBeCloseTo(Math.sin(onSurface), 9);
    expect(Math.cos(underwater)).toBeCloseTo(Math.cos(onSurface), 9);
  });
});
