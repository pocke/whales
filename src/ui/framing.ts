import { clamp } from '../sim/math';

export interface Framing {
  /** 映す範囲をずらす量 (CSS ピクセル)。正なら被写体は左や上へ寄る */
  offsetX: number;
  offsetY: number;
  zoom: number;
}

const MIN_ZOOM = 0.55;

/** 縦長では下の、横長では右のパネルを避けて、残った場所の中央に被写体を置く */
export function previewFraming(
  width: number,
  height: number,
  panel: { left: number; top: number },
  portrait: boolean,
): Framing {
  if (portrait) return { offsetX: 0, offsetY: (height - panel.top) / 2, zoom: 1 };
  return { offsetX: (width - panel.left) / 2, offsetY: 0, zoom: clamp(panel.left / width, MIN_ZOOM, 1) };
}
