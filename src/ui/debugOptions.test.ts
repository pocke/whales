import { describe, expect, it } from 'vitest';
import { loadPrewarm, parseOptions } from './debugOptions';

describe('URL options', () => {
  it('chooses the style by number without the debug flag', () => {
    expect(parseOptions('?style=3').style).toBe('realistic');
    expect(parseOptions('?style=9').style).toBe('pictureBook');
    expect(parseOptions('').style).toBe('pictureBook');
  });

  it('reads the clock and the start place only with the debug flag', () => {
    expect(parseOptions('?time=18.5&speed=0&at=100,900,-200')).toMatchObject({
      debug: false,
      hour: null,
      speed: null,
      at: null,
    });
    expect(parseOptions('?debug&time=18:30&speed=0&at=100,900,-200&yaw=1.5&pitch=0.5')).toMatchObject({
      debug: true,
      hour: 18.5,
      speed: 0,
      at: { x: 100, y: 900, z: -200 },
      yaw: 1.5,
      pitch: 0.5,
    });
    expect(parseOptions('?debug&speed=-2&at=1,2')).toMatchObject({ speed: null, at: null });
  });

  it('reads the weather without the debug flag and the aurora only with it', () => {
    expect(parseOptions('?weather=rain')).toMatchObject({ weather: 'rain', aurora: false });
    expect(parseOptions('?weather=snow&aurora')).toMatchObject({ weather: null, aurora: false });
    expect(parseOptions('?debug&weather=rainbow&aurora')).toMatchObject({ weather: 'rainbow', aurora: true });
  });

  it('keeps extreme values in a range where the cloud cells can still be counted', () => {
    expect(parseOptions('?debug&speed=1e22').speed).toBe(1000);
    expect(parseOptions('?debug&at=1e20,900,-1e20').at).toEqual({ x: 1e7, y: 900, z: -1e7 });
  });
});

describe('preparing the other styles ahead', () => {
  const stored = (value: string | null) => () => ({ getItem: () => value }) as unknown as Storage;

  it('is off while the drawing is thinned out for the screen tests, unless asked for', () => {
    expect(loadPrewarm(stored(null), 0)).toBe(true);
    expect(loadPrewarm(stored(null), 2000)).toBe(false);
    expect(loadPrewarm(stored('1'), 2000)).toBe(true);
    expect(loadPrewarm(stored('0'), 0)).toBe(false);
  });
});
