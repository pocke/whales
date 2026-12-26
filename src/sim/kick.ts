import { approach, clamp } from './math';

/** ダッシュの出だしに、尾を速く大きく打つ */
export interface Kick {
  /** 打つ強さ。0〜1。尾の頻度と振れ幅と体の揺れはこれに合わせて変わる */
  amount: number;
  /** 押した時点の速さで決まる、amount が向かう先 */
  power: number;
  /** 打ち終わるまでの往復の回数 */
  left: number;
  held: boolean;
  /** amount を遅れて追う値。胸びれを畳むなどの体の動きは、尾ほど速く切り替えない */
  brace: number;
}

export const createKick = (): Kick => ({ amount: 0, power: 0, left: 0, held: false, brace: 0 });

/** 尾を打つクジラ 1 頭ぶんの状態 */
export interface Kicker {
  /** 泳ぎの位相。描く尾の位相はこれに種の tempo を掛ける */
  swimPhase: number;
  kick: Kick;
}

export interface Beat {
  /** ダッシュしている間は true。false から true になった時に打ち始める */
  held: boolean;
  /** ダッシュの速さまで足りない割合。打ち始める強さになる (1 を超える分は切る) */
  shortfall: number;
  tempo: number;
  /** 体長 (m) */
  length: number;
  /** 打っていないときに swimPhase が進む速さ (rad/s) */
  usual: number;
}

/** 尾びれは体の後ろの端にあり、swimPhase × tempo よりこれだけ遅れて振れる。描画のしなりの式の u = -0.5 */
export const TAIL_LAG = 1.95;

const RISE = 0.06;
const FALL = 0.28;
/** brace が amount を追う時定数 (秒) */
const BRACE = 0.15;
/** 打ち終えてから抜けきるまでに進む秒数 (強さ 1 の頻度に換算) */
const COAST = 0.54;
/** 足りない分がこれより小さいときは打たない */
const DEADZONE = 0.15;
/** 打つのに合わせて速さの伸びを増減させる割合 */
const PULSE = 0.7;
/** 打つ間に尾の振れ幅が増える割合 */
const SWING = 0.35;

/** 14 m より長い体は少なく重く、短い体は多く速く打つ */
const sizeFactor = (length: number) => (14 / length) ** 0.2;
const beatsFor = (tempo: number, length: number) => 3 * tempo ** 0.25 * sizeFactor(length);
/** 強さ 1 のときの 1 秒あたりの往復 */
const beatsPerSecond = (tempo: number, length: number) => 2.4 * tempo ** 0.5 * sizeFactor(length);

/** 蹴り出しで尾を打つ秒数 */
export const kickSeconds = (tempo: number, length: number) => beatsFor(tempo, length) / beatsPerSecond(tempo, length);

function stepStrength(kick: Kick, { held, shortfall, tempo, length }: Beat, dt: number) {
  if (held && !kick.held) {
    const power = shortfall < DEADZONE ? 0 : clamp(shortfall, 0, 1);
    kick.power = power;
    kick.left = power * (beatsFor(tempo, length) - beatsPerSecond(tempo, length) * COAST);
  }
  if (!held) kick.left = 0;
  kick.held = held;
  const target = kick.left > 0 ? kick.power : 0;
  kick.amount = approach(kick.amount, target, dt, target > kick.amount ? RISE : FALL);
  kick.brace = approach(kick.brace, kick.amount, dt, BRACE);
}

/** 蹴りの強さを進めて、尾の位相を打つ強さに応じた速さで進める */
export function stepTailBeat(body: Kicker, beat: Beat, dt: number) {
  const { kick } = body;
  const before = kick.amount;
  stepStrength(kick, beat, dt);
  const { tempo, length, usual } = beat;
  const fast = (2 * Math.PI * beatsPerSecond(tempo, length)) / tempo;
  const advance = (usual + ((before + kick.amount) / 2) * Math.max(0, fast - usual)) * dt;
  body.swimPhase += advance;
  if (kick.left > 0) kick.left = Math.max(0, kick.left - (advance * tempo) / (2 * Math.PI));
}

/** 尾を打ち下ろしている間の推す強さ。0〜1。画面と音の強調に使う */
export const kickSurge = ({ kick, swimPhase }: Kicker, tempo: number) =>
  kick.amount * Math.max(0, -Math.cos(swimPhase * tempo - TAIL_LAG)) ** 2;

/** 速さを目標へ寄せる dt に掛ける倍率。打ち下ろしで伸び、戻すときに緩む。正のままなので、速さは下がらない */
export const kickPulse = ({ kick, swimPhase }: Kicker, tempo: number) =>
  1 - PULSE * kick.amount * Math.cos(swimPhase * tempo - TAIL_LAG);

/** 打つ強さに応じた、尾の振れ幅の倍率 */
export const kickSwing = (kick: Kick) => 1 + SWING * kick.amount;
