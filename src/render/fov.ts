const BASE_FOV = 50;
const MAX_FOV = 75;
/** 画面の中心から左右の端までの視野の最小値 (tan)。縦長の画面でもクジラの幅が収まる */
const MIN_HALF_WIDTH = 0.36;

export function verticalFov(aspect: number): number {
  const needed = (2 * Math.atan(MIN_HALF_WIDTH / aspect) * 180) / Math.PI;
  return Math.min(MAX_FOV, Math.max(BASE_FOV, needed));
}

/** ダッシュ中に広げる画角 (度) */
const DASH_WIDENING = 7;

/** 尾の打ち下ろしに合わせて、さらに広げる画角 (度) */
const KICK_WIDENING = 1.5;

export const dashWidening = (dash: number, reducedMotion: boolean, surge = 0) =>
  reducedMotion ? 0 : DASH_WIDENING * dash + KICK_WIDENING * surge;
