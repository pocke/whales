import { SETTINGS } from './settings';

export interface Quality {
  /** 「高」の描画倍率に掛ける値。renderer の大きさに反映するので、描く側は見なくてよい */
  scale: number;
  /** 海底の岩やサンゴのうち、残す割合 (0〜1) */
  seabed: number;
  /** 粒のように数を減らせる物のうち、残す割合 (0〜1) */
  detail: number;
  /** 海や画面全体の処理を、計算の少ない版で描く */
  light: boolean;
}

/**
 * 描く側に渡す「今の品質」。泳いでいる途中でも値が変わるので、作るときに控えずに毎フレーム読む。
 * light で別のシェーダーを使うなら、warmUp で温めるのは今の値の版だけなので、切り替えは uniform の分岐にする
 */
export type CurrentQuality = () => Readonly<Quality>;

export type QualityLevel = 'high' | 'medium' | 'low';
export type QualityChoice = QualityLevel | 'auto';

export const QUALITY: Record<QualityLevel, Quality> = {
  high: { scale: 1, seabed: 1, detail: 1, light: false },
  medium: { scale: 0.8, seabed: 0.65, detail: 0.7, light: false },
  low: { scale: 0.62, seabed: 0.4, detail: 0.4, light: true },
};

/** 自動で動く段。解像度を先に下げる */
const STEPS: Quality[] = [
  QUALITY.high,
  { ...QUALITY.high, scale: 0.88 },
  { ...QUALITY.high, scale: 0.76 },
  { scale: 0.68, seabed: 0.65, detail: 0.6, light: true },
  QUALITY.low,
];

/** 開始や段の切り替えの直後は、フレームの間隔が乱れる */
const START_SETTLE = 5;
const SETTLE = 1;
const WINDOW = 2;
/** これより長いフレームは、描画の重さではなく停止とみなす */
const STALL = 0.25;
const TOO_SLOW = 0.022;
const FAST_ENOUGH = 0.018;
const FIRST_PATIENCE = 10;
const MAX_PATIENCE = 160;
/** 上げてからこの秒数のうちに下げたら、上げすぎだったとみなす */
const REGRET = 15;

const createAuto = () => ({
  step: 0,
  settle: START_SETTLE,
  frames: [] as number[],
  seconds: 0,
  fast: 0,
  /** 段を上げるまでに、速いフレームが続く必要のある秒数 */
  patience: FIRST_PATIENCE,
  sinceRaise: Infinity,
});

/** 段を動かしたら true */
function stepAuto(auto: ReturnType<typeof createAuto>, seconds: number, busy: boolean): boolean {
  if (busy || seconds > STALL) {
    auto.frames.length = auto.seconds = 0;
    if (busy) auto.settle = Math.max(auto.settle, SETTLE);
    return false;
  }
  if (auto.settle > 0) {
    auto.settle -= seconds;
    return false;
  }
  auto.frames.push(seconds);
  auto.seconds += seconds;
  auto.sinceRaise += seconds;
  if (auto.seconds < WINDOW) return false;
  const span = auto.seconds;
  const median = auto.frames.sort((a, b) => a - b)[auto.frames.length >> 1]!;
  auto.frames.length = auto.seconds = 0;
  const before = auto.step;
  if (median > TOO_SLOW) {
    auto.fast = 0;
    if (auto.step < STEPS.length - 1) {
      auto.step++;
      if (auto.sinceRaise < REGRET) auto.patience = Math.min(auto.patience * 2, MAX_PATIENCE);
    }
  } else if (median < FAST_ENOUGH) {
    auto.fast += span;
    if (auto.fast >= auto.patience && auto.step > 0) {
      auto.step--;
      auto.fast = auto.sinceRaise = 0;
    }
  } else auto.fast = 0;
  if (auto.step === before) return false;
  auto.settle = SETTLE;
  return true;
}

export function createQualityControl() {
  let choice: QualityChoice = 'high';
  let auto = createAuto();
  const current = () => (choice === 'auto' ? STEPS[auto.step]! : QUALITY[choice]);
  return {
    get current() {
      return current();
    },
    /** 描く値が変わったら true */
    choose(next: QualityChoice) {
      if (next === choice) return false;
      const before = current();
      choice = next;
      auto = createAuto();
      return current() !== before;
    },
    /** 世界を動かして描いたフレームの間隔を渡す。busy は描画の用意の間。描く値が変わったら true */
    frame(seconds: number, busy: boolean) {
      return choice === 'auto' && stepAuto(auto, seconds, busy);
    },
  };
}

/** 指で操作する端末は自動から始める */
export const settingsFor = (coarse: boolean) =>
  SETTINGS.map((d) => (d.key === 'quality' && coarse ? { ...d, initial: 'auto' as const } : d)) as unknown as typeof SETTINGS;
