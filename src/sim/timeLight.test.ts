import { describe, expect, it } from 'vitest';
import { CELESTIAL_POLE, daylight, moonDirection, starAngle, sunDirection } from './timeLight';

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

  it('keeps a readable realistic night which is not brighter than at 18:00', () => {
    const luma = (c: number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    // 水平な地面が受ける明るさ
    const ground = (hour: number) => {
      const light = daylight(hour, true);
      return luma(light.ambientColor) + luma(light.lightColor) * light.lightDirection.y;
    };
    expect(ground(0)).toBeGreaterThan(0.45);
    expect(ground(0)).toBeLessThanOrEqual(ground(18));
    expect(ground(18.7)).toBeGreaterThan(ground(0) * 0.7);
  });

  it('lets some of the sun through the clouds even at noon', () => {
    const noon = daylight(12, true).shadow;
    expect(noon).toBeGreaterThan(0.5);
    expect(noon).toBeLessThan(0.8);
  });

  it('never lights from below', () => {
    for (let hour = 0; hour < 24; hour += 0.1) expect(daylight(hour, false).lightDirection.y).toBeGreaterThan(0);
  });
});

describe('stars', () => {
  // 天の北極まわりに angle だけ回す
  const rotate = (v: { x: number; y: number; z: number }, angle: number) => {
    const k = CELESTIAL_POLE;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const along = (k.x * v.x + k.y * v.y + k.z * v.z) * (1 - cos);
    return {
      x: v.x * cos + (k.y * v.z - k.z * v.y) * sin + k.x * along,
      y: v.y * cos + (k.z * v.x - k.x * v.z) * sin + k.y * along,
      z: v.z * cos + (k.x * v.y - k.y * v.x) * sin + k.z * along,
    };
  };

  it('turn across the sky in the same direction as the sun', () => {
    for (const hour of [1, 9, 20]) {
      // starAngle は世界の向きから星の座標へ回す角度
      const star = rotate(sunDirection(hour), starAngle(hour));
      const later = rotate(star, -starAngle(hour + 1));
      const sun = sunDirection(hour + 1);
      expect(later.x).toBeCloseTo(sun.x, 6);
      expect(later.y).toBeCloseTo(sun.y, 6);
      expect(later.z).toBeCloseTo(sun.z, 6);
    }
  });
});
