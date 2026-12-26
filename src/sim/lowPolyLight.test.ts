import { describe, expect, it } from 'vitest';
import { lowPolyLight } from './lowPolyLight';
import { daylight } from './timeLight';

const at = (hour: number) => lowPolyLight(daylight(hour, false));
const saturation = (color: number[]) => 1 - Math.min(...color) / Math.max(...color);

describe('lowPolyLight', () => {
  it('tints the shadow side with a hue at every hour, never grey', () => {
    for (let hour = 0; hour < 24; hour += 0.5) expect(saturation(at(hour).ambientColor)).toBeGreaterThan(0.4);
  });

  it('sets a warm sun against cool shadows by day', () => {
    const { lightColor, ambientColor } = at(12);
    expect(lightColor[0]).toBeGreaterThan(lightColor[2] * 1.4);
    expect(ambientColor[2]).toBeGreaterThan(ambientColor[0] * 1.4);
  });

  it('goes orange at dusk and blue at night', () => {
    expect(at(17.7).lightColor[0]).toBeGreaterThan(at(17.7).lightColor[2] * 2.5);
    expect(at(0).lightColor[2]).toBeGreaterThan(at(0).lightColor[0] * 2);
  });

  it('keeps the strength of the light as it fades', () => {
    for (const hour of [6.2, 9, 18.2, 0]) {
      expect(Math.max(...at(hour).lightColor)).toBeCloseTo(Math.max(...daylight(hour, false).lightColor), 5);
    }
  });
});
