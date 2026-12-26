import type { GetStorage } from '../i18n/language';
import type { StyleId } from '../render/style';

export interface Quality {
  /** 「高」の描画倍率に掛ける値。renderer の大きさに反映するので、描く側は見なくてよい */
  scale: number;
  /** 海底の岩やサンゴのうち、残す割合 (0〜1) */
  seabed: number;
  /** 粒のように数を減らせる物のうち、残す割合 (0〜1) */
  detail: number;
  /** 海や画面全体の処理を、計算の少ない版で描く */
  light: boolean;
  /** 本体の描画先の MSAA のサンプル数 */
  samples: number;
}

/**
 * 描く側に渡す「今の品質」。泳いでいる途中でも値が変わるので、作るときに控えずに毎フレーム読む。
 * light で別のシェーダーを使うなら、warmUp で温めるのは今の値の版だけなので、切り替えは uniform の分岐にする
 */
export type CurrentQuality = () => Readonly<Quality>;

export type QualityLevel = 'high' | 'medium' | 'low';
export type QualityChoice = QualityLevel | 'auto';

export const QUALITY: Record<QualityLevel, Quality> = {
  high: { scale: 1, seabed: 1, detail: 1, light: false, samples: 4 },
  medium: { scale: 0.8, seabed: 0.65, detail: 0.7, light: false, samples: 2 },
  low: { scale: 0.62, seabed: 0.4, detail: 0.4, light: true, samples: 2 },
};

/** 自動で動く段。解像度を先に下げる */
const STEPS: Quality[] = [
  QUALITY.high,
  { ...QUALITY.high, scale: 0.88 },
  { ...QUALITY.high, scale: 0.76 },
  { scale: 0.68, seabed: 0.65, detail: 0.6, light: true, samples: 2 },
  QUALITY.low,
];

/** 段ごとの、画素の処理にかかる時間の見積もり (高を 1 とする) */
const COSTS = [1, 0.77, 0.58, 0.4, 0.3];

/** 開始や段の切り替えの直後は、フレームの間隔が乱れる */
const START_SETTLE = 3;
const SETTLE = 1;
const WINDOW = 2;
/** 長いフレームが数回あっただけで決めないように、この回数は見る */
const MIN_FRAMES = 4;
/** 上げすぎがこの回数あったら、その段より上へは戻さない */
const MAX_FAILURES = 2;
/** これより長いフレームは、続かなければ描画の重さではなく停止 (コンパイルやタブ復帰) とみなす */
const STALL = 0.25;
const STALLS_IN_A_ROW = 3;
/** 下げる境目と、上げてよいとみなす境目 (秒)。写実は 30fps、ほかは 60fps を目標にする。48Hz の画面 (20.8ms) では下げない */
const limitsOf = (style: StyleId) =>
  style === 'realistic' ? { slow: 0.035, fast: 0.025 } : { slow: 0.021, fast: 0.0175 };
const KEY = 'whales.quality.steps';

function loadSteps(storage: GetStorage): Partial<Record<StyleId, number>> {
  try {
    const parsed: unknown = JSON.parse(storage().getItem(KEY) ?? '{}');
    return typeof parsed === 'object' && parsed ? (parsed as Partial<Record<StyleId, number>>) : {};
  } catch {
    return {};
  }
}
const FIRST_PATIENCE = 10;
const MAX_PATIENCE = 160;
/** 上げてからこの秒数のうちに下げたら、上げすぎだったとみなす */
const REGRET = 15;

const createAuto = (step = 0) => ({
  step: Number.isInteger(step) && step >= 0 && step < STEPS.length ? step : 0,
  /** これより上の段には戻さない */
  ceiling: 0,
  failures: 0,
  settle: START_SETTLE,
  frames: [] as number[],
  stalls: 0,
  seconds: 0,
  fast: 0,
  /** 段を上げるまでに、速いフレームが続く必要のある秒数 */
  patience: FIRST_PATIENCE,
  sinceRaise: Infinity,
});

/** 段を動かしたら true */
function stepAuto(
  auto: ReturnType<typeof createAuto>,
  { slow, fast }: ReturnType<typeof limitsOf>,
  seconds: number,
  busy: boolean,
): boolean {
  if (busy) {
    auto.frames.length = auto.seconds = auto.stalls = 0;
    auto.settle = Math.max(auto.settle, SETTLE);
    return false;
  }
  if (seconds <= STALL) auto.stalls = 0;
  else if (++auto.stalls < STALLS_IN_A_ROW) return false;
  if (auto.settle > 0) {
    auto.settle -= seconds;
    return false;
  }
  auto.frames.push(seconds);
  auto.seconds += seconds;
  auto.sinceRaise += seconds;
  if (auto.seconds < WINDOW || auto.frames.length < MIN_FRAMES) return false;
  const span = auto.seconds;
  // vsync では 2 種類の間隔が混ざるので、中央値でなく平均で見る。飛び抜けて長いフレームは除く
  const median = auto.frames.sort((a, b) => a - b)[auto.frames.length >> 1]!;
  const usual = auto.frames.filter((f) => f <= median * 3);
  const mean = usual.reduce((sum, f) => sum + f, 0) / usual.length;
  auto.frames.length = auto.seconds = 0;
  const before = auto.step;
  if (mean > slow) {
    auto.fast = 0;
    if (auto.step < STEPS.length - 1) {
      if (auto.sinceRaise < REGRET) {
        // vsync でフレーム時間が倍に見えるので、比から見積もらず、上げる前の段へ戻す
        auto.step++;
        auto.patience = Math.min(auto.patience * 2, MAX_PATIENCE);
        if (++auto.failures >= MAX_FAILURES) auto.ceiling = auto.step;
        auto.sinceRaise = Infinity;
      } else {
        // 大きく遅いときは、目標に届きそうな段まで一気に下げる
        const affordable = (COSTS[auto.step]! * slow) / mean;
        const fits = COSTS.findIndex((cost, i) => i > auto.step && cost <= affordable);
        auto.step = fits < 0 ? STEPS.length - 1 : fits;
      }
    }
  } else if (mean < fast) {
    auto.fast += span;
    if (auto.fast >= auto.patience && auto.step > auto.ceiling) {
      auto.step--;
      auto.fast = auto.sinceRaise = 0;
    }
  } else auto.fast = 0;
  if (auto.step === before) return false;
  auto.settle = SETTLE;
  return true;
}

/** 自動の段は画風ごとに保存し、次はその段から始める */
export function createQualityControl(storage: GetStorage) {
  let choice: QualityChoice = 'high';
  let style: StyleId = 'pictureBook';
  const steps = loadSteps(storage);
  /** 上げすぎの記録は、画風を切り替えて戻っても残す */
  const autos = new Map<StyleId, ReturnType<typeof createAuto>>();
  const restart = () => {
    let found = autos.get(style);
    if (!found) autos.set(style, (found = createAuto(steps[style])));
    else Object.assign(found, { settle: START_SETTLE, frames: [], seconds: 0, stalls: 0, fast: 0, sinceRaise: Infinity });
    return found;
  };
  let auto = restart();
  const current = () => (choice === 'auto' ? STEPS[auto.step]! : QUALITY[choice]);
  const changing = (change: () => void) => {
    const before = current();
    change();
    return current() !== before;
  };
  return {
    get current() {
      return current();
    },
    /** 描く値が変わったら true */
    choose(next: QualityChoice) {
      if (next === choice) return false;
      return changing(() => {
        choice = next;
        auto = restart();
      });
    },
    /** 今の画風を知らせる。描く値が変わったら true */
    style(next: StyleId) {
      if (next === style) return false;
      return changing(() => {
        style = next;
        auto = restart();
      });
    },
    /** 世界を動かして描いたフレームの間隔を渡す。busy は描画の用意の間。描く値が変わったら true */
    frame(seconds: number, busy: boolean) {
      if (choice !== 'auto' || !stepAuto(auto, limitsOf(style), seconds, busy)) return false;
      steps[style] = auto.step;
      try {
        storage().setItem(KEY, JSON.stringify(steps));
      } catch {}
      return true;
    },
  };
}
