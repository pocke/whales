import { describe, expect, it } from 'vitest';
import { previewFraming } from './framing';

describe('previewFraming', () => {
  it('centres the whale in the space left of a side panel', () => {
    const framing = previewFraming(1000, 500, { left: 600, top: 0 }, false);
    expect(framing).toEqual({ offsetX: 200, offsetY: 0, zoom: 0.6 });
  });

  it('centres the whale above a bottom sheet', () => {
    const framing = previewFraming(400, 800, { left: 0, top: 440 }, true);
    expect(framing).toEqual({ offsetX: 0, offsetY: 180, zoom: 1 });
  });

  it('does not shrink the whale without limit', () => {
    expect(previewFraming(1000, 500, { left: 100, top: 0 }, false).zoom).toBe(0.55);
  });
});
