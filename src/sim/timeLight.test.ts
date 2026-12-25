import { describe, expect, it } from 'vitest';
import { daylight, moonDirection, sunDirection } from './timeLight';

const length = (v: { x: number; y: number; z: number }) => Math.hypot(v.x, v.y, v.z);

describe('sun and moon', () => {
  it('rise in the east, stand high in the south at noon and set in the west', () => {
    expect(sunDirection(5.6).x).toBeGreaterThan(0.8);
    expect(sunDirection(12).y).toBeGreaterThan(0.8);
    expect(sunDirection(12).z).toBeGreaterThan(0.3);
    expect(sunDirection(18.4).x).toBeLessThan(-0.8);
    expect(Math.abs(sunDirection(18.5).y)).toBeLessThan(0.03);
    expect(sunDirection(0).y).toBeLessThan(-0.6);
    for (const hour of [0, 3, 9, 15, 21]) {
      expect(length(sunDirection(hour))).toBeCloseTo(1, 9);
      expect(length(moonDirection(hour))).toBeCloseTo(1, 9);
    }
  });

  it('keeps the moon up through the night', () => {
    for (const hour of [20, 22, 0, 2, 4]) expect(moonDirection(hour).y).toBeGreaterThan(0.2);
  });
});

describe('daylight', () => {
  it.each([false, true])('changes without jumps through the whole day (realistic: %s)', (realistic) => {
    const values = (hour: number) => {
      const light = daylight(hour, realistic);
      const d = light.lightDirection;
      // 光の向きは、色が 0 の間に太陽から月へ切り替わる
      return [
        ...light.lightColor.map((c) => c * d.x),
        ...light.lightColor.map((c) => c * d.y),
        ...light.lightColor.map((c) => c * d.z),
        ...light.ambientColor,
        ...light.sunDiscColor,
        light.night,
        light.dusk,
        light.shadow,
      ];
    };
    let previous = values(0);
    let largest = 0;
    for (let i = 1; i <= 24 * 500; i++) {
      const next = values((i / 500) % 24);
      next.forEach((v, k) => (largest = Math.max(largest, Math.abs(v - previous[k]!))));
      previous = next;
    }
    expect(largest).toBeLessThan(0.04);
  });

  it('is warm at sunset and blue but not black at midnight', () => {
    const evening = daylight(17.9, false).lightColor;
    expect(evening[0]).toBeGreaterThan(evening[2] * 1.8);
    const night = daylight(0, false);
    expect(night.lightColor[2]).toBeGreaterThan(night.lightColor[0] * 1.5);
    expect(night.ambientColor[2]).toBeGreaterThan(0.2);
    expect(night.lightColor[2]).toBeGreaterThan(0.2);
  });

  it('never lights from below', () => {
    for (let hour = 0; hour < 24; hour += 0.1) expect(daylight(hour, false).lightDirection.y).toBeGreaterThan(0);
  });
});
