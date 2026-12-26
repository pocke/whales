import { describe, expect, it } from 'vitest';
import {
  createClock,
  DAY_SECONDS,
  formatHour,
  HOUR_SECONDS,
  MAX_SPEED,
  setSpeed,
  parseHour,
  setHour,
  hurrySkip,
  skipHours,
  START_HOUR,
  stepClock,
} from './time';

const run = (clock: ReturnType<typeof createClock>, seconds: number, dt = 0.05) => {
  for (let i = 0; i < Math.round(seconds / dt); i++) stepClock(clock, dt);
};

describe('clock', () => {
  it('starts in the morning and goes round once in 20 minutes', () => {
    const clock = createClock();
    expect(clock.hour).toBe(START_HOUR);
    run(clock, DAY_SECONDS / 2);
    expect(clock.hour).toBeCloseTo((START_HOUR + 12) % 24, 6);
    run(clock, DAY_SECONDS / 2);
    expect(clock.hour).toBeCloseTo(START_HOUR, 6);
  });

  it('wraps past midnight', () => {
    const clock = createClock(23.9);
    run(clock, 10);
    expect(clock.hour).toBeCloseTo(0.1, 6);
  });

  it('runs at the chosen speed, and the wind keeps blowing while time is stopped', () => {
    const clock = createClock(10);
    clock.speed = 4;
    run(clock, 50);
    expect(clock.hour).toBeCloseTo(14, 6);
    expect(clock.weatherSeconds).toBeCloseTo(200, 6);
    clock.speed = 0;
    run(clock, 50);
    expect(clock.hour).toBeCloseTo(14, 6);
    expect(clock.weatherSeconds).toBeCloseTo(250, 6);
  });

  it('fast forwards the requested hours continuously, moving the clouds along', () => {
    const clock = createClock(22);
    clock.speed = 0;
    skipHours(clock, 8, 4);
    let previous = clock.hour;
    let largest = 0;
    for (let i = 0; i < 300; i++) {
      stepClock(clock, 1 / 60);
      largest = Math.max(largest, (clock.hour - previous + 24) % 24);
      previous = clock.hour;
    }
    expect(clock.hour).toBeCloseTo(6, 6);
    expect(clock.skip).toBeNull();
    expect(largest).toBeLessThan(0.1);
    // 8 時間ぶんの風 (400 秒) と、止まった時刻で流れた 1 秒
    expect(clock.weatherSeconds).toBeCloseTo(401, 0);
  });

  it('can be set to any hour without moving the clouds', () => {
    const clock = createClock();
    setHour(clock, -1.5);
    expect(clock.hour).toBeCloseTo(22.5, 9);
    expect(clock.weatherSeconds).toBe(0);
  });

  it('reads and writes hours as text', () => {
    expect(parseHour('18.5')).toBe(18.5);
    expect(parseHour('06:30')).toBe(6.5);
    expect(parseHour('')).toBeNull();
    expect(parseHour('noon')).toBeNull();
    expect(formatHour(6.5)).toBe('06:30');
    expect(formatHour(23.9999)).toBe('00:00');
  });
});

describe('clock edge cases', () => {
  it('jumps at once when a fast forward takes no time', () => {
    const clock = createClock(10);
    skipHours(clock, 2, 0);
    stepClock(clock, 0.016);
    expect(clock.hour).toBeCloseTo(12, 6);
    expect(clock.weatherSeconds).toBeCloseTo(100, 6);
    expect(clock.skip).toBeNull();
  });

  it('rejects text which is not a time of day', () => {
    expect(parseHour('12:99')).toBeNull();
    expect(parseHour('0x10')).toBeNull();
    expect(parseHour('1e3')).toBeNull();
    expect(parseHour('9'.repeat(400))).toBeNull();
  });

  it('limits the speed', () => {
    const clock = createClock();
    setSpeed(clock, 5000);
    expect(clock.speed).toBe(MAX_SPEED);
    setSpeed(clock, -5);
    expect(clock.speed).toBe(0);
    setSpeed(clock, Number.NaN);
    expect(clock.speed).toBe(0);
  });
});

describe('hurrying a skip', () => {
  const DT = 1 / 60;

  it.each([0.5, 3, 7, 11, 13])('carries on from the speed it had after %f seconds, and never turns back', (seconds) => {
    const clock = createClock(0);
    skipHours(clock, 23, 14);
    const steps: number[] = [];
    const step = () => {
      const before = clock.hour;
      stepClock(clock, DT);
      steps.push(clock.hour - before);
    };
    for (let i = 0; i < seconds * 60; i++) step();
    const [last] = steps.slice(-1);
    const wind = clock.weatherSeconds - clock.hour * HOUR_SECONDS;
    hurrySkip(clock, 2);
    steps.length = 0;
    while (clock.skip && steps.length < 120) step();
    expect(steps[0]).toBeGreaterThan(last * 0.8);
    expect(steps[0]).toBeLessThan(last + 0.03);
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
    expect(clock.skip).toBeNull();
    expect(clock.hour).toBeCloseTo(23, 6);
    expect(clock.weatherSeconds - clock.hour * HOUR_SECONDS).toBeCloseTo(wind, 6);
  });

  it('leaves a clock which is not skipping alone', () => {
    const clock = createClock(5);
    hurrySkip(clock, 2);
    expect(clock.skip).toBeNull();
  });
});
