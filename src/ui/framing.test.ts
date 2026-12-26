import { describe, expect, it } from 'vitest';
import { photoFraming, previewFraming, sideHalfTan } from './framing';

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

describe('photoFraming', () => {
  it('centres the subject above the controls on a tall screen', () => {
    expect(photoFraming(390, 844, { top: 524 }, 1.5)).toEqual({ offsetX: 0, offsetY: 160, zoom: 1.5 });
  });

  it('leaves the picture as it is when the controls are folded, or on a wide screen', () => {
    const centred = { offsetX: 0, offsetY: 0, zoom: 2 };
    expect(photoFraming(390, 844, null, 2)).toEqual(centred);
    expect(photoFraming(1280, 720, { top: 12 }, 2)).toEqual(centred);
  });
});

describe('sideHalfTan', () => {
  // 縦 90 度の画角は、画面の半分の高さで tan が 1
  it('reaches to the edge of a centred view', () => {
    expect(sideHalfTan(90, 800, 400, null)).toBeCloseTo(2);
  });

  it('stops at the panel beside a whale drawn off centre and smaller', () => {
    expect(sideHalfTan(90, 1000, 500, { offsetX: 200, offsetY: 0, zoom: 0.5 })).toBeCloseTo((300 / 250) * 2);
  });
});
