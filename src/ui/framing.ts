import type { Framing } from '../render/renderer';
import { clamp } from '../sim/math';

const MIN_ZOOM = 0.55;

/** 縦長では下の、横長では右のパネルを避けて、残った場所の中央に被写体を置く */
export function previewFraming(
  width: number,
  height: number,
  panel: { left: number; top: number },
): Framing {
  // CSS の orientation: portrait は、幅と高さが等しいときも含む
  if (width <= height) return { offsetX: 0, offsetY: (height - panel.top) / 2, zoom: 1 };
  return { offsetX: (width - panel.left) / 2, offsetY: 0, zoom: clamp(panel.left / width, MIN_ZOOM, 1) };
}

/** 撮影の調整を開いている縦長の画面では、調整より上の中央に被写体を置く。panel は開いている間だけ渡す */
export function photoFraming(width: number, height: number, panel: { top: number } | null, zoom: number): Framing {
  return { offsetX: 0, offsetY: panel && width <= height ? (height - panel.top) / 2 : 0, zoom };
}
