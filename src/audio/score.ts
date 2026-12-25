/** 音の設計図。時間は秒、周波数は Hz、gain は 0〜1 */

/** [区間内の位置 0〜1, Hz]。間は指数で滑らかにつなぐ */
export type Contour = [number, number][];

export interface Envelope {
  start: number;
  duration: number;
  gain: number;
  attack: number;
  release: number;
}

export interface Filter {
  type: BiquadFilterType;
  contour: Contour;
  q: number;
}

export interface Tone extends Envelope {
  contour: Contour;
  /** [倍音の番号, 振幅] */
  partials: [number, number][];
  am?: { rate: number; depth: number };
  vibrato?: { rate: number; depth: number };
  filter?: Filter;
}

export interface Noise extends Envelope {
  filter: Filter;
}

export interface ClickTrain {
  start: number;
  duration: number;
  /** start からの秒数 */
  times: number[];
  frequency: number;
  /** 1 パルスの減衰の時定数 */
  decay: number;
  /** 1 クリックを作るパルスの数と間隔 */
  pulses: number;
  pulseInterval: number;
  /** 0 で純音、1 で雑音 */
  noise: number;
  gain: number;
}

export interface Score {
  duration: number;
  tones: Tone[];
  noises: Noise[];
  clicks: ClickTrain[];
}

export function score(parts: Partial<Score>): Score {
  const { tones = [], noises = [], clicks = [] } = parts;
  const duration = Math.max(0, ...[...tones, ...noises, ...clicks].map((e) => e.start + e.duration));
  return { duration, tones, noises, clicks };
}
