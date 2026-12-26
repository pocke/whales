import { describe, expect, it } from 'vitest';
import { createWhale, CRUISE_SPEED, DASH_SPEED, MIN_SPEED } from '../sim/flight';
import { ambienceLevels, ambienceTimeConstant, swimSound } from './ambience';

const state = { speed: 14, altitude: 120, cloud: 0, underwater: false, hour: 12 };
const levels = (change: Partial<typeof state>) => ambienceLevels({ ...state, ...change });

describe('ambienceTimeConstant', () => {
  it('follows each push of the tail only for the sounds the kick changes, and only while kicking', () => {
    for (const name of ['windGain', 'hissGain', 'deepGain'] as const) {
      expect(ambienceTimeConstant(name, 0.9)).toBeLessThan(0.1);
    }
    expect(ambienceTimeConstant('seaGain', 0.9)).toBe(0.6);
    // kick.amount は指数で減るので、抜けた後も 0 にはならない
    expect(ambienceTimeConstant('windGain', 1e-16)).toBe(0.6);
    expect(ambienceTimeConstant('windGain', undefined)).toBe(0.6);
  });
});

describe('ambienceLevels', () => {
  it('swells the wind while the tail kicks, and the rumble under water', () => {
    const kicked = ambienceLevels({ ...state, kick: 1 });
    expect(kicked.windGain).toBeGreaterThan(levels({}).windGain);
    expect(kicked.hissGain).toBeGreaterThan(levels({}).hissGain);
    expect(ambienceLevels({ ...state, underwater: true, kick: 1 }).deepGain).toBeGreaterThan(levels({ underwater: true }).deepGain);
  });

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

describe('rain', () => {
  const rainy = (change: Partial<typeof state> & { rain?: number }) => ambienceLevels({ ...state, rain: 1, ...change });

  it('grows with the rain and is silent when dry', () => {
    expect(levels({}).rainGain).toBe(0);
    expect(rainy({ rain: 0.5 }).rainGain).toBeGreaterThan(0);
    expect(rainy({ rain: 0.5 }).rainGain).toBeLessThan(rainy({}).rainGain);
    expect(rainy({}).patterGain).toBeGreaterThan(0);
  });

  it('is faint underwater and inside clouds', () => {
    expect(rainy({ underwater: true }).rainGain).toBeLessThan(rainy({}).rainGain * 0.3);
    expect(rainy({ cloud: 1 }).rainGain).toBeLessThan(rainy({}).rainGain * 0.5);
  });
});

describe('dashing', () => {
  it('makes the wind louder than at full speed, and the water too', () => {
    expect(levels({ speed: 80 }).windGain).toBeGreaterThan(levels({ speed: 28 }).windGain + 0.05);
    expect(levels({ speed: 60, underwater: true }).deepGain).toBeGreaterThan(levels({ speed: 28, underwater: true }).deepGain + 0.05);
  });
});

describe('swimSound', () => {
  const dashing = () => {
    const whale = createWhale();
    whale.speed = DASH_SPEED;
    whale.kick.amount = 1;
    return whale;
  };

  it('follows the speed and the tail beat of a whale which swims', () => {
    expect(swimSound(dashing(), true)).toMatchObject({ speed: DASH_SPEED, kickAmount: 1 });
  });

  it('is no louder than cruising for a whale which is stopped in the middle of a dash', () => {
    expect(swimSound(dashing(), false)).toEqual({ speed: CRUISE_SPEED, kick: 0, kickAmount: 0 });
    const slow = createWhale();
    slow.speed = MIN_SPEED;
    expect(swimSound(slow, false).speed).toBe(MIN_SPEED);
  });
});
