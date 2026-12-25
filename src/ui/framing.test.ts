import { describe, expect, it } from 'vitest';
import { previewFraming } from './framing';

describe('previewFraming', () => {
  it('centres the whale in the space left of a side panel', () => {
    const framing = previewFraming(1000, 500, { left: 600, top: 0 });
    expect(framing).toEqual({ offsetX: 200, offsetY: 0, zoom: 0.6 });
  });

  it('centres the whale above a bottom sheet', () => {
    const framing = previewFraming(400, 800, { left: 0, top: 440 });
    expect(framing).toEqual({ offsetX: 0, offsetY: 180, zoom: 1 });
  });

  it('treats a square screen as CSS does, with the sheet at the bottom', () => {
    expect(previewFraming(600, 600, { left: 0, top: 260 })).toEqual({ offsetX: 0, offsetY: 170, zoom: 1 });
  });

  it('does not shrink the whale without limit', () => {
    expect(previewFraming(1000, 500, { left: 100, top: 0 }).zoom).toBe(0.55);
  });
});
