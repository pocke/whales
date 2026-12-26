import type { Individual } from '../whale/individual';
import { SPECIES } from '../whale/species';
import { cameraScaleFor, DEFAULT_DISTANCE, ELEVATION } from './camera';
import { DASH_SPEED, MAX_SPEED, swimAmplitude } from './flight';
import { createKick, kickPulse, kickSwing, stepTailBeat, type Kicker } from './kick';
import { approach, clamp, smoothstep, wrapAngle } from './math';

/** 選択画面で、定位置から体の向きの前後に出入りするクジラ 1 頭 */
export interface SwapMember extends Kicker {
  individual: Individual;
  /** 定位置から体の向きに沿って進んだ距離 (m)。負は後ろ */
  offset: number;
  speed: number;
  /** 山を越えるために定位置の高さから持ち上げる量 (m) と、そのぶんの頭の上げ下げ */
  lift: number;
  pitch: number;
  /** 後ろと前の坂の高さ。その側へ出るまで測らない */
  behind: number | null;
  ahead: number | null;
  /** ダッシュの泳ぎの混ざり具合。0〜1 */
  drive: number;
  opacity: number;
  /** この距離まで離れれば画面の外 */
  reach: number;
  /** 出てくるまでの残り (秒) */
  delay: number;
  /** 定位置へ向かい始めてからの秒数 */
  time: number;
  /** 去り始めてからの秒数。null なら定位置へ向かうか、そこにいる */
  left: number | null;
}

export interface Swap {
  /** 前にいる順。最後が選ばれているクジラ */
  members: SwapMember[];
  /** カメラがクジラの周りを回る角度と速さ */
  lookYaw: number;
  lookRate: number;
  /** 入れ替わりの間に回り込む先の、真横の角度と、回り込む速さ (ばねの固有角振動数) */
  side: number;
  turn: number;
  /** カメラの距離の倍率と、その変化の速さ */
  scale: number;
  scaleRate: number;
  /** 定位置から、左右の画面の端やパネルの縁までの見込み角の tan */
  halfTan: number;
}

/** 止めて見せている間の、回り込みと泳ぎの速さ (rad/s) */
const ORBIT = 0.35;
const IDLE_BEAT = 1.2;
/** ダッシュ中に swimPhase が進む速さ (rad/s) */
const DASH_BEAT = 4;
/** 来るクジラが定位置に着くまで (秒) */
const ARRIVAL = 1.4;
/** 去り始めてから、次が入り始めるまで (秒) */
const OVERLAP = 0.4;
/** 去るクジラが画面の外へ出るまでの秒数の目安 */
const EXIT = 0.75;
const RISE = 0.4;
/** 前を泳ぐクジラとの間隔の、2 頭の体長の平均に対する倍率 */
const SPACING = 1.1;
/** 画面の端より先に、体長のこの割合だけ離れた所で出入りする */
const MARGIN = 0.7;
/** 現れた最初の描画までに進むぶんと、見上げる角度の誤差を見込んだ余裕 */
const SLACK = 1.1;
/** 現れる距離を、真横から見たときの何倍まで延ばすか */
const FARTHEST = 2.5;
/** 透けたまま去り始めたクジラを濃くする速さ (1/秒) */
const SOLIDIFY = 8;
/** 真横へ回り込む速さと、距離を移す速さ (ばねの固有角振動数) */
const TURN = 6;
/** 動きを減らす設定で回り込む速さ */
const CALM_TURN = 2.5;
const ZOOM = 4;

/** 定位置からこの距離 (m) で山を越える高さまで上がりきる */
const RUN = 80;
/** すぐ横の山に合わせると際限なく高くなるので、坂の割合はこれより小さく見なさない */
const LEAST_RUN = 0.15;
const LOOK_STEP = 4;
/** 地面から体の中心までの間を、体長の何倍あけるか */
const CLEARANCE = 0.35;
const STEEPEST_PITCH = 0.8;
/** 去るクジラが測った後に、画面が広がって reach が延びる分の余裕 */
const WIDENING = 1.2;
/** 縦の画面を横に回すと halfTan が 3 倍近くになるので、21:9 の画面の値より狭くは測らない */
const WIDEST = 1.1;

/** 定位置から体の向きに along 進んだ所の地面の、定位置の体の中心から見た高さ */
export type Ground = (along: number) => number;

/** 定位置から side の向きに distance までの地面を越える坂の高さ */
function heightToClear(ground: Ground, side: 1 | -1, distance: number, length: number): number {
  let height = 0;
  for (let along = LOOK_STEP; along <= distance; along += LOOK_STEP) {
    const needed = ground(side * along) + length * CLEARANCE;
    height = Math.max(height, needed / Math.max(smoothstep(along / RUN), LEAST_RUN));
  }
  return height;
}

function climb(m: SwapMember, ground: Ground, halfTan: number) {
  if (m.offset === 0) {
    m.lift = m.pitch = 0;
    return;
  }
  // 地面の起伏をなぞると頭が何度も上下するので、前と後ろでそれぞれ 1 本の坂にする
  const { length } = m.individual;
  // 去った後に大きい種を選び直すと reach が延びるので、前は一番大きい種が来たときの距離まで測る
  const farthest = (DEFAULT_DISTANCE * LARGEST * Math.max(halfTan, WIDEST) + MARGIN * length) * WIDENING;
  const height =
    m.offset < 0
      ? (m.behind ??= heightToClear(ground, -1, m.reach, length))
      : (m.ahead ??= heightToClear(ground, 1, farthest, length));
  const t = clamp(Math.abs(m.offset) / RUN, 0, 1);
  m.lift = height * smoothstep(t);
  const slope = (Math.sign(m.offset) * height * 6 * t * (1 - t)) / RUN;
  // 坂が無い側で -0 にならないように 0 を足す
  m.pitch = clamp(Math.atan(slope), -STEEPEST_PITCH, STEEPEST_PITCH) + 0;
}

const scaleOf = (individual: Individual) => cameraScaleFor(SPECIES[individual.species].length);
const LARGEST = Math.max(...Object.values(SPECIES).map(({ length }) => cameraScaleFor(length)));

const member = (individual: Individual, swimPhase: number): SwapMember => ({
  individual,
  offset: 0,
  speed: 0,
  lift: 0,
  pitch: 0,
  behind: null,
  ahead: null,
  drive: 0,
  opacity: 1,
  reach: 0,
  delay: 0,
  time: ARRIVAL,
  left: null,
  swimPhase,
  kick: createKick(),
});

export const createSwap = (
  individual: Individual,
  { lookYaw, swimPhase, calm = false }: { lookYaw: number; swimPhase: number; calm?: boolean },
): Swap => ({
  members: [member(individual, swimPhase)],
  lookYaw,
  lookRate: ORBIT,
  side: -Math.PI / 2,
  turn: calm ? CALM_TURN : TURN,
  scale: scaleOf(individual),
  scaleRate: 0,
  halfTan: 1,
});

const arriving = (m: SwapMember) => m.left === null && m.time < ARRIVAL;

export const swapping = ({ members }: Swap) => members.length > 1 || arriving(members[0]!);

/** 体の振れ幅。speed は止めて見せているクジラの速さ */
export const memberStrength = ({ drive, kick }: SwapMember, speed: number) => {
  const idle = swimAmplitude(Math.min(speed, MAX_SPEED));
  return (idle + (swimAmplitude(DASH_SPEED) - idle) * drive) * kickSwing(kick);
};

/** カメラの距離の倍率の行き先。大きいクジラが去る途中で近付くと、一度大きく見える */
const wantedScale = ({ members }: Swap) =>
  // 次を加える直前は 1 頭も残っていないことがある
  Math.max(...members.filter((m, i) => m.left !== null || i === members.length - 1).map((m) => scaleOf(m.individual)));

const same = (a: Individual, b: Individual) =>
  a.species === b.species && a.variant === b.variant && a.length === b.length && a.pattern === b.pattern;

/** 定位置の後ろや前へ offset だけ離れたクジラが、画面に掛かっていないか */
function unseen({ lookYaw, scale, halfTan }: Swap, { offset, individual }: SwapMember) {
  const distance = DEFAULT_DISTANCE * scale;
  const depth = Math.cos(lookYaw) * Math.cos(ELEVATION);
  // 端すれすれは見えている扱いにする
  const half = individual.length * 0.6;
  return [offset - half, clamp(0, offset - half, offset + half), offset + half].every(
    (s) => Math.abs(s * Math.sin(lookYaw)) >= halfTan * (distance + s * depth),
  );
}

/** delay 秒後のカメラの向きで後ろから来るクジラが画面の外に収まる距離 */
function entryReach(swap: Swap, individual: Individual, delay: number) {
  // 次が出てくる頃のカメラは、前のクジラが去る間は今の距離のまま
  const scale = Math.max(scaleOf(individual), swap.scale, wantedScale(swap));
  const [away] = spring(wrapAngle(swap.lookYaw - swap.side), swap.lookRate, 0, swap.turn, delay);
  const yaw = swap.side + away;
  // 手前や奥から見ていると、後ろへ離しても画面の上ではあまり横へ動かない
  const across = Math.abs(Math.sin(yaw)) + swap.halfTan * Math.cos(yaw) * Math.cos(ELEVATION);
  const side = DEFAULT_DISTANCE * scale * swap.halfTan + MARGIN * individual.length;
  return (SLACK * side) / clamp(across, 1 / FARTHEST, 1);
}

export function chooseSwimmer(swap: Swap, individual: Individual) {
  const { members } = swap;
  const last = members.at(-1)!;
  if (same(last.individual, individual)) return;
  if (!swapping(swap)) swap.side = wrapAngle(swap.lookYaw) >= 0 ? Math.PI / 2 : -Math.PI / 2;
  if (arriving(last) && (last.delay > 0 || last.opacity === 0 || unseen(swap, last))) members.pop();
  else {
    last.left = 0;
    // 打っている途中でも、去り始めは打ち直す。強さは今の値から続く
    last.kick.held = false;
  }
  const leaving = members.at(-1);
  const next = member(individual, 0);
  // ゆっくり回り込むときは、そのぶん待ってから出さないと、後ろが画面の中に見える向きで現れる
  const overlap = (OVERLAP * TURN) / swap.turn;
  next.delay = leaving?.left != null ? Math.max(0, overlap - leaving.left) : 0;
  next.reach = entryReach(swap, individual, next.delay);
  next.time = 0;
  next.offset = -next.reach;
  next.opacity = 0;
  next.drive = 1;
  members.push(next);
}

function stepArriving(m: SwapMember, dt: number) {
  if (m.delay > 0) {
    const waited = Math.min(m.delay, dt);
    m.delay -= waited;
    dt -= waited;
    if (dt <= 0) return 0;
  }
  m.time = Math.min(ARRIVAL, m.time + dt);
  const p = m.time / ARRIVAL;
  m.offset = -m.reach * (1 - p) ** 3;
  m.speed = ((3 * m.reach) / ARRIVAL) * (1 - p) ** 2;
  m.drive = (1 - p) ** 2;
  // 画面の外に出しきれない向きでは、遠くにいるうちに濃くする
  m.opacity = smoothstep(p / 0.1);
  return dt;
}

/** 画面の大きさやカメラの距離が変わるので、画面の外までの距離は毎回測り直す */
function stepLeaving(swap: Swap, m: SwapMember, dt: number) {
  const scale = Math.max(swap.scale, wantedScale(swap));
  m.reach = DEFAULT_DISTANCE * scale * swap.halfTan + MARGIN * m.individual.length;
  m.left! += dt;
  const fast = Math.max(m.reach / EXIT, m.speed);
  const before = m.speed;
  m.speed = approach(m.speed, fast, dt * kickPulse(m, SPECIES[m.individual.species].swim.tempo), RISE);
  m.offset += ((before + m.speed) / 2) * dt;
  m.drive = approach(m.drive, 1, dt, 0.35);
  m.opacity = Math.min(m.opacity + SOLIDIFY * dt, 1 - smoothstep((m.offset / m.reach - 0.85) / 0.15));
}

function beat(m: SwapMember, dt: number) {
  const { tempo } = SPECIES[m.individual.species].swim;
  const held = m.left !== null || (arriving(m) && m.time < 0.5);
  stepTailBeat(
    m,
    { held, shortfall: 1, tempo, length: m.individual.length, usual: IDLE_BEAT + (DASH_BEAT - IDLE_BEAT) * m.drive },
    dt,
  );
}

/** 臨界減衰のばね。速さも引き継ぐので、途中で行き先が変わっても跳ばない */
function spring(x: number, v: number, target: number, omega: number, dt: number): [number, number] {
  const c1 = x - target;
  const c2 = v + omega * c1;
  const decay = Math.exp(-omega * dt);
  return [target + (c1 + c2 * dt) * decay, (v - omega * c2 * dt) * decay];
}

export function stepSwap(swap: Swap, dt: number, halfTan: number, ground: Ground = () => -Infinity) {
  swap.halfTan = halfTan;
  const { members } = swap;
  for (let i = 0; i < members.length; i++) {
    const m = members[i]!;
    if (m.left !== null) stepLeaving(swap, m, dt);
    else if (arriving(m)) {
      if (stepArriving(m, dt) === 0) continue;
    }
    const ahead = members[i - 1];
    if (ahead) {
      const limit = ahead.offset - (SPACING * (ahead.individual.length + m.individual.length)) / 2;
      if (m.offset > limit) {
        m.offset = limit;
        m.speed = Math.min(m.speed, ahead.speed);
      }
    }
    climb(m, ground, halfTan);
    beat(m, dt);
  }
  while (members.length > 1 && members[0]!.left !== null && members[0]!.offset >= members[0]!.reach) members.shift();

  [swap.scale, swap.scaleRate] = spring(swap.scale, swap.scaleRate, wantedScale(swap), ZOOM, dt);
  if (swapping(swap)) {
    const away = wrapAngle(swap.lookYaw - swap.side);
    const [next, rate] = spring(away, swap.lookRate, 0, swap.turn, dt);
    swap.lookYaw = wrapAngle(swap.side + next);
    swap.lookRate = rate;
  } else {
    swap.lookRate = approach(swap.lookRate, ORBIT, dt, 0.5);
    swap.lookYaw = wrapAngle(swap.lookYaw + swap.lookRate * dt);
  }
}
