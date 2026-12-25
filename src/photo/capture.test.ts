import { describe, expect, it } from 'vitest';
import { capturePixelRatio, photoFileName } from './capture';

describe('capturePixelRatio', () => {
  it('draws at the resolution of the screen, or twice that', () => {
    expect(capturePixelRatio(1280, 720, 1, 1, 16384, 16_777_216)).toBe(1);
    expect(capturePixelRatio(360, 640, 3, 2, 16384, 16_777_216)).toBe(6);
  });

  it('keeps within the largest buffer and pixel count which devices can make', () => {
    expect(capturePixelRatio(4000, 500, 1, 2, 4096, 16_777_216)).toBeCloseTo(1.024, 3);
    const ratio = capturePixelRatio(3840, 2160, 1, 2, 16384, 16_777_216);
    expect(capturePixelRatio(3840, 2160, 1, 2, 16384, 33_177_600)).toBe(2);
    expect(Math.floor(3840 * ratio) * Math.floor(2160 * ratio)).toBeLessThanOrEqual(16_777_216);
    expect(ratio).toBeGreaterThan(1.4);
  });
});

describe('photoFileName', () => {
  it('is made of the local date and time', () => {
    expect(photoFileName(new Date(2026, 0, 2, 3, 4, 5))).toBe('whales-20260102-030405.png');
  });
});
