import { cameraScaleFor } from './camera';
import { CRUISE_SPEED, type FloorHeight, type Vec3 } from './flight';
import { approach, clamp, createRandom, wrapAngle } from './math';
import {
  AIM,
  createRivers,
  followWake,
  heightAt,
  HIDDEN,
  onCourse,
  RIVER_STEP,
  riverPoint,
  startRivers,
  stepRivers,
  type River,
  type Wake,
} from './river';

export const BIRDS = 7;
const FLOCKS = 2;
/** プレイヤーの速度をならす時定数 (秒) */
const DRIFT_TAU = 4;
/** 向きが TURN_RATE (rad/s) より速く、CIRCLE 秒より長く変わり続けたら旋回中とみなす */
const TURN_RATE = 0.03;
const CIRCLE = 12;
/** 定位置へ寄る速さの上限。群れの速さ以上にすると後ろ向きに飛ぶ */
const SHIFT_SPEED = 9;
/** 出会うまでの秒数の下限と上限、2 つの群れの到着をずらす秒数 */
const SOON = 20;
const LATE = 100;
const APART = 35;
/** 向きの蛇行の速さ (rad/s) */
const MEANDER = 0.1;
/** 出会う時刻を過ぎても、群れが近くにいる秒数 */
const LINGER = 8;
/** クジラがこの秒数で進む先にいる鳥も、先によけ始める */
const LEAD = 1.2;

/** 座標はワールド座標 */
export interface Swimmer {
  x: number;
  y: number;
  z: number;
  length: number;
  yaw?: number;
}

/** 小魚がよけるクジラの数。プレイヤーは含まない */
export const NEAR = 4;

export interface Bird {
  x: number;
  y: number;
  z: number;
  /** V 字の中の位置。0 が先頭で、奇数が右、偶数が左 */
  slot: number;
  /** クジラをよけて定位置からずれている量 */
  ox: number;
  oy: number;
  oz: number;
}

export interface Flock {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  birds: Bird[];
  /** 渡っていく向き。yaw はここから bend の幅で蛇行する */
  course: number;
  bend: number;
  /** 飛ぶ高さ */
  level: number;
  /** プレイヤーと出会う見込みまでの秒数と、場所 */
  due: number;
  meet: Vec3;
  /** プレイヤーの進路から見た、渡る向きと横のずれ */
  angle: number;
  aside: number;
  /** クジラより上に飛ぶ高さの、群れごとの差 */
  above: number;
  /** 次に向け直すまでの秒数 */
  aim: number;
  /** 置き直すたびに増える */
  born: number;
  /** 次に先頭が入れ替わるまでの秒数 */
  relay: number;
}

export interface Wildlife {
  flocks: Flock[];
  rivers: River[];
  /** どれかの川に近い順の、プレイヤー以外のクジラ。小魚はこれをよける */
  near: Swimmer[];
  /** プレイヤーが少し前に通った場所。新しい順 */
  wake: Wake[];
  /** 川を置く先を見積もるのに使う、プレイヤーのならした速度 */
  drift: Vec3;
  /** ならした向きの変化 (rad/s) と、それが続いている秒数 */
  turn: number;
  turning: number;
  yaw: number;
  /** 川や群れを向ける先の見積もりに使う速度 */
  heading: Vec3;
  velocity: Vec3;
  /** プレイヤーの体長 */
  length: number;
  placed: boolean;
  /** 前のステップのプレイヤーの位置 */
  last: { x: number; y: number; z: number };
  random: () => number;
}

export function createWildlife(seed: number): Wildlife {
  const random = createRandom(seed ^ 0x77696c64);
  const bird = (slot: number): Bird => ({ x: 0, y: 0, z: 0, slot, ox: 0, oy: 0, oz: 0 });
  return {
    flocks: Array.from({ length: FLOCKS }, (_, f) => ({
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      speed: 0,
      course: 0,
      bend: 0,
      level: 0,
      due: 0,
      meet: { x: 0, y: 0, z: 0 },
      angle: 0,
      aside: 0,
      above: 0,
      aim: AIM,
      born: 0,
      relay: 8 + f * 5,
      birds: Array.from({ length: BIRDS }, (_, i) => bird(i)),
    })),
    rivers: createRivers(seed),
    near: [],
    wake: [],
    drift: { x: 0, y: 0, z: 0 },
    turn: 0,
    turning: 0,
    yaw: 0,
    heading: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    length: 14,
    placed: false,
    last: { x: 0, y: 0, z: 0 },
    random,
  };
}

/** 定位置の、先頭から見た後ろと横のずれ */
function formation(slot: number) {
  const rank = Math.ceil(slot / 2);
  const side = slot % 2 === 1 ? 1 : -1;
  // 後ろほど高くする。水平に並べると、同じ高さから見たときに一直線につぶれる
  return { back: rank * 6, side: rank * 5 * side, up: rank * 1.5 };
}

function seat(flock: Flock, bird: Bird) {
  const { back, side, up } = formation(bird.slot);
  const cos = Math.cos(flock.yaw);
  const sin = Math.sin(flock.yaw);
  return { x: flock.x - cos * back - sin * side, y: flock.y + up, z: flock.z - sin * back + cos * side };
}

/** 山にぶつからないように、この先の地面も見る距離 */
const LOOK_AHEAD = [0, 80, 180, 300];
const HALF_WIDTH = 35;

function groundAhead(flock: { x: number; z: number; yaw: number }, ground: FloorHeight) {
  let highest = 0;
  const cos = Math.cos(flock.yaw);
  const sin = Math.sin(flock.yaw);
  for (const d of LOOK_AHEAD) {
    for (const side of [-HALF_WIDTH, 0, HALF_WIDTH]) {
      highest = Math.max(highest, ground(flock.x + cos * d - sin * side, flock.z + sin * d + cos * side));
    }
  }
  return highest;
}

/** 大きなクジラでは、体に重ならないように離す倍率 */
const spread = (whale: Swimmer) => Math.max(1, cameraScaleFor(whale.length));

const heading = (flock: Flock, due: number) => flock.course + flock.bend * Math.sin(-due * MEANDER);

const flyingHeight = (flock: Flock, ground: FloorHeight) => Math.max(groundAhead(flock, ground) + 15, flock.level);

/** wait 秒後に meet を通る群れを置く。まだ見えてしまうなら置かない */
function aimAt(flock: Flock, player: Swimmer, drift: Vec3, wait: number, ground: FloorHeight) {
  const way = Math.atan2(drift.z, drift.x);
  const above = 10 * spread(player) + flock.above;
  const meet = {
    x: player.x + drift.x * wait - Math.sin(way) * flock.aside,
    y: heightAt(player, drift, wait) + above,
    z: player.z + drift.z * wait + Math.cos(way) * flock.aside,
  };
  const trial = { ...flock, course: way + flock.angle, due: wait, meet, level: meet.y };
  let { x, z } = meet;
  for (let left = wait; left > 0; left -= 1) {
    const step = Math.min(left, 1);
    const yaw = heading(trial, left - step / 2);
    x -= Math.cos(yaw) * trial.speed * step;
    z -= Math.sin(yaw) * trial.speed * step;
  }
  Object.assign(trial, { x, z, yaw: heading(trial, wait), born: flock.born + 1 });
  trial.y = flyingHeight(trial, ground);
  if (Math.hypot(x - player.x, trial.y - player.y, z - player.z) < HIDDEN && flock.born > 0) return false;
  Object.assign(flock, trial);
  for (const bird of flock.birds) {
    bird.ox = bird.oy = bird.oz = 0;
    Object.assign(bird, seat(flock, bird));
  }
  return true;
}

/** 行く手の遠くから、斜めに横切るか同じ方へ渡る群れを出す */
function placeFlock(wildlife: Wildlife, flock: Flock, player: Swimmer, taken: number, ground: FloorHeight) {
  const { random, heading: drift } = wildlife;
  flock.speed = 9 + random() * 5;
  flock.bend = (random() < 0.5 ? -1 : 1) * (0.1 + random() * 0.15);
  const side = random() < 0.5 ? -1 : 1;
  // 同じ方へ渡る群れは、速さに差が無いといつまでも届かない
  const along = random() < 0.35 && Math.abs(Math.hypot(drift.x, drift.z) - flock.speed) > 3.5;
  flock.angle = side * (along ? random() * 0.2 : 0.7 + random() * 1.7);
  flock.aside = (random() < 0.5 ? -1 : 1) * (24 + random() * 20);
  flock.above = random() * 4;
  for (let wait = SOON; ; wait += 5) {
    if (wait > LATE && Math.abs(flock.angle) < 0.5) {
      flock.angle = (side * Math.PI) / 2;
      wait = SOON;
    }
    if (Math.abs(wait - taken) >= APART && aimAt(flock, player, drift, wait, ground)) return;
  }
}

/** 最初の群れは、始めから見える近くを飛んでいる */
function startFlocks(wildlife: Wildlife, player: Swimmer, ground: FloorHeight) {
  const [first, ...rest] = wildlife.flocks;
  first.speed = 11;
  first.bend = 0.15;
  first.angle = (wildlife.random() < 0.5 ? -1 : 1) * 1.2;
  first.aside = 28;
  // born が 0 の群れは、見える所にも置ける
  aimAt(first, player, wildlife.heading, 8, ground);
  for (const flock of rest) placeFlock(wildlife, flock, player, first.due, ground);
}

/** クジラの周りのうち、鳥が入らない半径 */
const berth = (whale: Swimmer) => whale.length * 1.4 + 6;

/** クジラの今の場所から LEAD 秒先までの線の上で、p にいちばん近い点 */
function closest(whale: Vec3, velocity: Vec3, p: Vec3): Vec3 {
  const step = { x: velocity.x * LEAD, y: velocity.y * LEAD, z: velocity.z * LEAD };
  const length = step.x ** 2 + step.y ** 2 + step.z ** 2;
  const k = clamp(((p.x - whale.x) * step.x + (p.y - whale.y) * step.y + (p.z - whale.z) * step.z) / Math.max(length, 1e-9), 0, 1);
  return { x: whale.x + step.x * k, y: whale.y + step.y * k, z: whale.z + step.z * k };
}

function stepFlock(
  wildlife: Wildlife,
  flock: Flock,
  player: Swimmer,
  velocity: Vec3,
  others: readonly Swimmer[],
  ground: FloorHeight,
  dt: number,
) {
  flock.due -= dt;
  flock.yaw = heading(flock, flock.due);
  flock.x += Math.cos(flock.yaw) * flock.speed * dt;
  flock.z += Math.sin(flock.yaw) * flock.speed * dt;
  const height = flyingHeight(flock, ground);
  flock.y = approach(flock.y, height, dt, height > flock.y ? 4 : 9);

  flock.relay -= dt;
  if (flock.relay <= 0) {
    flock.relay = 9 + wildlife.random() * 8;
    // 先頭は片側の最後尾へ下がり、同じ側の鳥が 1 つずつ前へ詰める
    const side = wildlife.random() < 0.5 ? 1 : 0;
    const chain = [0, ...Array.from({ length: BIRDS - 1 }, (_, i) => i + 1).filter((slot) => slot % 2 === side)];
    for (const bird of flock.birds) {
      const at = chain.indexOf(bird.slot);
      if (at >= 0) bird.slot = chain[(at + chain.length - 1) % chain.length];
    }
  }

  for (const bird of flock.birds) {
    const target = seat(flock, bird);
    let px = 0;
    let py = 0;
    let pz = 0;
    for (let i = -1; i < others.length; i++) {
      const whale = i < 0 ? player : others[i];
      // プレイヤーは速いので、これから通る線からよける。通り抜けた鳥だけがよけるように、半径は小さくする
      const reach = i < 0 ? whale.length * 0.9 + 4 : berth(whale);
      const from = i < 0 ? closest(whale, velocity, target) : whale;
      const lead = i < 0 ? 0 : flock.speed;
      const dx = target.x + Math.cos(flock.yaw) * lead - from.x;
      const dz = target.z + Math.sin(flock.yaw) * lead - from.z;
      const ex = target.x - from.x;
      const ez = target.z - from.z;
      const dy = target.y - from.y;
      const distance = Math.sqrt(Math.min(dx * dx + dy * dy + dz * dz, ex * ex + dy * dy + ez * ez));
      if (distance >= reach) continue;
      const push = (reach - distance) / Math.max(distance, reach * 0.5);
      px += ex * push * 0.5;
      // 上下の向きは群れで揃える。鳥ごとに決めると V 字が上下に裂ける
      py += (flock.y >= from.y ? 1 : -1) * (reach - distance);
      pz += ez * push * 0.5;
    }
    const tau = px || py || pz ? 0.7 : 2.5;
    bird.ox = approach(bird.ox, px, dt, tau);
    bird.oy = approach(bird.oy, py, dt, tau);
    bird.oz = approach(bird.oz, pz, dt, tau);
    bird.x += Math.cos(flock.yaw) * flock.speed * dt;
    bird.z += Math.sin(flock.yaw) * flock.speed * dt;
    let dx = target.x + bird.ox - bird.x;
    let dz = target.z + bird.oz - bird.z;
    // 列の後ろへ下がる鳥は、外側へふくらんで仲間をよける
    const behind = -(dx * Math.cos(flock.yaw) + dz * Math.sin(flock.yaw));
    if (behind > 4) {
      const out = (bird.slot % 2 === 1 ? 1 : -1) * Math.min(behind * 0.6, 8);
      dx -= Math.sin(flock.yaw) * out;
      dz += Math.cos(flock.yaw) * out;
    }
    const lift = behind > 4 ? Math.min(behind * 0.7, 5) : 0;
    const eased = 1 - Math.exp(-dt / 1.2);
    const step = eased * Math.min(1, (Math.min(SHIFT_SPEED, flock.speed * 0.7) * dt) / Math.max(Math.hypot(dx, dz) * eased, 1e-9));
    bird.x += dx * step;
    bird.z += dz * step;
    bird.y = Math.max(approach(bird.y, target.y + bird.oy + lift, dt, 1.2), ground(bird.x, bird.z) + 4);
  }
}

/** まだ見えない群れは、クジラの行く先へ向け直す。一度見えた群れは動かさない */
function aimFlock(wildlife: Wildlife, flock: Flock, player: Swimmer, ground: FloorHeight, dt: number) {
  const { heading: drift } = wildlife;
  flock.aim -= dt;
  if (flock.aim > 0) return;
  flock.aim = AIM;
  if (Math.hypot(flock.x - player.x, flock.y - player.y, flock.z - player.z) < HIDDEN) return;
  if (flock.due > 0 && aimAt(flock, player, drift, flock.due, ground)) return;
  if (onCourse(flock.due, flock.meet, LINGER, player, drift)) return;
  const other = wildlife.flocks.find((f) => f !== flock);
  const taken = other && onCourse(other.due, other.meet, LINGER, player, drift) ? other.due : -APART;
  placeFlock(wildlife, flock, player, taken, ground);
}

/** 渡り鳥と小魚の川を進める */
export function stepWildlife(
  wildlife: Wildlife,
  world: { whale: { position: Vec3; yaw: number }; origin: { x: number; z: number } },
  herd: { pods: readonly { whales: readonly { position: Vec3; yaw: number; individual: { length: number } }[] }[] },
  playerLength: number,
  dt: number,
  ground: FloorHeight,
): void {
  const { position } = world.whale;
  const player = { x: position.x + world.origin.x, y: position.y, z: position.z + world.origin.z, length: playerLength, yaw: world.whale.yaw };
  const others = herd.pods.flatMap((pod) =>
    pod.whales.map((npc) => ({ ...npc.position, length: npc.individual.length, yaw: npc.yaw })),
  );
  moveWildlife(wildlife, player, others, ground, dt);
}

export function moveWildlife(
  wildlife: Wildlife,
  player: Swimmer,
  others: readonly Swimmer[],
  ground: FloorHeight,
  dt: number,
): void {
  if (!wildlife.placed) {
    wildlife.placed = true;
    Object.assign(wildlife.last, { x: player.x, y: player.y, z: player.z });
    for (const v of [wildlife.drift, wildlife.heading]) {
      Object.assign(v, { x: Math.cos(player.yaw ?? 0) * CRUISE_SPEED, y: 0, z: Math.sin(player.yaw ?? 0) * CRUISE_SPEED });
    }
    startFlocks(wildlife, player, ground);
    startRivers(wildlife.rivers, player, wildlife.heading, ground);
  }
  if (dt <= 0) return;
  const { last } = wildlife;
  const moved = { x: player.x - last.x, y: player.y - last.y, z: player.z - last.z };
  // 別の場所へ移った直後は、速さに数えない
  const jumped = Math.hypot(moved.x, moved.y, moved.z) >= 150 * Math.max(dt, 1 / 30);
  const velocity = jumped ? { x: 0, y: 0, z: 0 } : { x: moved.x / dt, y: moved.y / dt, z: moved.z / dt };
  for (const flock of wildlife.flocks) stepFlock(wildlife, flock, player, velocity, others, ground, dt);
  Object.assign(wildlife.last, { x: player.x, y: player.y, z: player.z });
  wildlife.velocity = velocity;
  wildlife.length = player.length;
  followWake(wildlife.wake, player, jumped, dt);
  const { drift, heading: aim } = wildlife;
  const cruise = { x: Math.cos(player.yaw ?? 0) * CRUISE_SPEED, y: 0, z: Math.sin(player.yaw ?? 0) * CRUISE_SPEED };
  for (const k of ['x', 'y', 'z'] as const) drift[k] = jumped ? cruise[k] : approach(drift[k], velocity[k], dt, DRIFT_TAU);
  const turned = jumped ? 0 : wrapAngle((player.yaw ?? 0) - wildlife.yaw) / Math.max(dt, 1e-3);
  wildlife.yaw = player.yaw ?? 0;
  wildlife.turn = jumped ? 0 : approach(wildlife.turn, turned, dt, 1);
  wildlife.turning = Math.abs(wildlife.turn) > TURN_RATE ? wildlife.turning + dt : 0;
  // 旋回を続けるクジラは先へ進まないので、今の向きの先ではなく、今いるあたりで出会うようにする
  Object.assign(aim, wildlife.turning > CIRCLE ? { x: 0, y: drift.y, z: 0 } : drift);
  stepRivers(wildlife.rivers, player, aim, ground, dt);
  for (const flock of wildlife.flocks) aimFlock(wildlife, flock, player, ground, dt);
  wildlife.near = nearest(others, wildlife.rivers);
}

function nearest(whales: readonly Swimmer[], rivers: readonly River[]) {
  const points = rivers.flatMap((river) =>
    Array.from({ length: 1 + Math.floor(river.length / RIVER_STEP) }, (_, i) => riverPoint(river, river.head - i * RIVER_STEP)),
  );
  const gapSquared = (w: Swimmer) => {
    // Math.hypot と配列は呼ぶたびに確保するので、点とクジラの組み合わせだけ回るここでは使わない
    let least = Infinity;
    for (const p of points) least = Math.min(least, (w.x - p.x) ** 2 + (w.y - p.y) ** 2 + (w.z - p.z) ** 2);
    return least;
  };
  return whales
    .map((whale) => ({ whale, gap: gapSquared(whale) }))
    .sort((a, b) => a.gap - b.gap)
    .slice(0, NEAR)
    .map((entry) => entry.whale);
}
