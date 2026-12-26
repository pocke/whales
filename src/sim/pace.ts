import { MAX_DT } from './flight';

/** 1 フレームで追いつく上限の秒数。タブを離れて戻ったときに、まとめて進まないようにする */
const MAX_CATCH_UP = 0.25;
/** 裂け目をくぐる間は操作できないので、もっと遅い端末でも実時間で進める */
const MAX_CROSSING_CATCH_UP = 1;

/** 経過した実時間を、物理が壊れない刻みに分ける */
export function timeSteps(elapsed: number, crossing = false) {
  const total = Math.min(elapsed, crossing ? MAX_CROSSING_CATCH_UP : MAX_CATCH_UP);
  const count = Math.max(1, Math.ceil(total / MAX_DT - 1e-9));
  return { count, dt: total / count };
}

/** これより長いフレームは、描画が遅いとみなす */
const SLOW_FRAME = 0.04;

/** 描画の重さを見積もるのに使う、直近の描いたフレームの数 */
const SAMPLES = 9;

/**
 * 用意は 1 フレームに 1 段ずつ進むので、描画が遅い端末では、用意の間は世界を描く回数を減らす。
 * 用意の間はコンパイルでもフレームが長くなるので、重さは用意していないときのフレームで見積もる
 */
export function createDrawPace() {
  const recent: number[] = [];
  /** 直前のフレームで描いた、用意と関係のない描画 */
  let measurable = false;
  let drawnAt = -Infinity;
  return {
    /** now はこのフレームの時刻、interval は直前のフレームの長さ (どちらも秒) */
    shouldDraw(now: number, interval: number, preparing: boolean) {
      if (measurable) recent.push(interval);
      if (recent.length > SAMPLES) recent.shift();
      const cost = [...recent].sort((a, b) => a - b)[recent.length >> 1] ?? 0;
      const draws = !preparing || cost <= SLOW_FRAME || now - drawnAt >= Math.min(Math.max(cost * 5, 0.5), 5);
      if (draws) drawnAt = now;
      measurable = draws && !preparing;
      return draws;
    },
  };
}
