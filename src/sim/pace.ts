import { MAX_DT } from './flight';
import type { RiftPhase } from './rift';

/** 1 フレームで追いつく上限の秒数。タブを離れて戻ったときに、まとめて進まないようにする */
const MAX_CATCH_UP = 0.25;
/** 裂け目をくぐる間は操作できないので、もっと遅い端末でも実時間で進める */
const MAX_CROSSING_CATCH_UP = 1;

/** 開く演出は短いので、まとめて進めると見えないうちに終わる */
const catchUpLimit = (phase: RiftPhase) => {
  if (phase === 'opening') return MAX_DT;
  return phase === 'diving' || phase === 'closing' ? MAX_CROSSING_CATCH_UP : MAX_CATCH_UP;
};

/** 経過した実時間を、物理が壊れない刻みに分ける */
export function timeSteps(elapsed: number, phase: RiftPhase = 'idle') {
  const total = Math.min(elapsed, catchUpLimit(phase));
  const count = Math.max(1, Math.ceil(total / MAX_DT - 1e-9));
  return { count, dt: total / count };
}

/**
 * 前のフレームから now までを刻んだ時刻 (ミリ秒) を返す。
 * from は刻みの始点で、追いつかない分は捨てて now に寄せる
 */
export function frameTimes(last: number, now: number, phase: RiftPhase) {
  const { count, dt } = timeSteps(Math.max(0, now - last) / 1000, phase);
  const from = dt > 0 ? now - count * dt * 1000 : last;
  return { from, times: Array.from({ length: count }, (_, i) => (i === count - 1 ? now : from + (i + 1) * dt * 1000)) };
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
  /** 直前に描いたのは、用意と関係のない描画だった */
  let measurable = false;
  let drawnAt = -Infinity;
  return {
    /** now はこのフレームの時刻、interval は直前のフレームの長さ (どちらも秒) */
    shouldDraw(now: number, interval: number, preparing: boolean) {
      // 呼ばれないフレームは何も描いていないので、直前のフレームで描いたときだけ測る
      if (measurable && Math.abs(now - interval - drawnAt) < 0.001) recent.push(interval);
      if (recent.length > SAMPLES) recent.shift();
      const cost = [...recent].sort((a, b) => a - b)[recent.length >> 1] ?? 0;
      const draws = !preparing || cost <= SLOW_FRAME || now - drawnAt >= Math.min(Math.max(cost * 5, 0.5), 5);
      if (draws) drawnAt = now;
      measurable = draws && !preparing;
      return draws;
    },
  };
}
