import { describe, expect, it } from 'vitest';
import { parseOptions } from './debugOptions';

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
});
