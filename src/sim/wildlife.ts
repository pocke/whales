import { cameraScaleFor } from './camera';
import { CRUISE_SPEED, MAX_SPEED, type FloorHeight, type Vec3 } from './flight';
import { approach, clamp, createRandom, wrapAngle } from './math';
import { createRivers, followWake, RIVER_STEP, riverPoint, startRivers, stepRivers, type River, type Wake } from './river';

export const BIRDS = 7;
const FLOCKS = 2;
const BIRD_SPEED = 13;
/** プレイヤーの速度をならす時定数 (秒) */
const DRIFT_TAU = 4;
/** 定位置へ寄る速さの上限。群れの速さ以上にすると後ろ向きに飛ぶ */
const SHIFT_SPEED = 9;
/** 鳥を置き直す、プレイヤーからの水平の距離 */
const FAR = 900;
/** クジラに並ぶときの速さの幅 */
const ESCORT_SPEED: [number, number] = [4, MAX_SPEED + 2];
/** 並ぶときに先頭がいる、クジラから前と横の距離 */
const ESCORT_AHEAD = 24;
const ESCORT_SIDE = 7;
/** 離れた群れが、カメラの視界から出るのに要る横の距離 (ザトウクジラの場合) */
const CLEAR = 35;
/** 飛び去った群れがまた並びに来るまで、away の残りがこの秒数を切る必要がある */
const REGROUP = 10;
/** クジラからこれより遠い群れは、定位置へまっすぐ向かっても視線の近くを通らない */
const WIDE = 60;
/** 飛び去った群れがクジラから離れる、水平の距離の上限 */
const LOITER = 150;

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
  birds: Bird[];
  /** join はクジラの横へ向かい、escort は並んで飛ぶ。away は heading へ飛び去る */
  mode: 'join' | 'escort' | 'away';
  /** mode を切り替えるまでの秒数 */
  timer: number;
  heading: number;
  speed: number;
  /** クジラの右に並ぶなら 1、左なら -1 */
  side: number;
  /** 次に先頭が入れ替わるまでの秒数 */
  relay: number;
  /** 置き直してからの秒数。現れた直後は小さく描く */
  age: number;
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
  velocity: Vec3;
  /** プレイヤーの体長 */
  length: number;
  time: number;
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
      mode: (f === 0 ? 'join' : 'away') as Flock['mode'],
      timer: f === 0 ? 40 : 30,
      heading: 0,
      speed: BIRD_SPEED,
      side: f === 0 ? 1 : -1,
      relay: 8 + f * 5,
      age: 0,
      birds: Array.from({ length: BIRDS }, (_, i) => bird(i)),
    })),
    rivers: createRivers(seed),
    near: [],
    wake: [],
    drift: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    length: 14,
    time: 0,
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
  return { back: rank * 5, side: rank * 4 * side, up: rank * 1.2 };
}

function seat(flock: Flock, bird: Bird) {
  const { back, side, up } = formation(bird.slot);
  const cos = Math.cos(flock.yaw);
  const sin = Math.sin(flock.yaw);
  return { x: flock.x - cos * back - sin * side, y: flock.y + up, z: flock.z - sin * back + cos * side };
}

function placeFlock(wildlife: Wildlife, flock: Flock, player: Swimmer, ground: FloorHeight, distance: number) {
  const { random } = wildlife;
  const heading = player.yaw ?? 0;
  const join = flock.mode !== 'away';
  // 会えるように、プレイヤーの進む先に寄せる。並びに来る群れは斜め前から、同じ向きで現れる
  const angle = heading + (join ? flock.side * (0.5 + random() * 0.4) : (random() - 0.5) * 2.4);
  flock.age = 0;
  flock.x = player.x + Math.cos(angle) * distance;
  flock.z = player.z + Math.sin(angle) * distance;
  flock.yaw = join ? heading : angle + Math.PI + (random() - 0.5) * 0.9;
  flock.heading = flock.yaw;
  flock.speed = BIRD_SPEED;
  flock.y = join ? escortHeight(flock, player, ground) : cruiseHeight(flock, player, ground);
  for (const bird of flock.birds) {
    bird.ox = bird.oy = bird.oz = 0;
    Object.assign(bird, seat(flock, bird));
  }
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

const cruiseHeight = (flock: { x: number; z: number; yaw: number }, player: Swimmer, ground: FloorHeight) =>
  Math.max(groundAhead(flock, ground) + 45, player.y + 20);

/** 大きなクジラでは、体に重ならないように離す倍率 */
const spread = (whale: Swimmer) => Math.max(1, cameraScaleFor(whale.length));

/** クジラの向きを基準にした前と右の距離 */
function bearing(whale: Swimmer, p: { x: number; z: number }) {
  const cos = Math.cos(whale.yaw ?? 0);
  const sin = Math.sin(whale.yaw ?? 0);
  const dx = p.x - whale.x;
  const dz = p.z - whale.z;
  return { ahead: dx * cos + dz * sin, side: -dx * sin + dz * cos };
}

/** 空を背にして見えるように、カメラの高さの近くを飛ぶ */
const escortHeight = (flock: { x: number; z: number; yaw: number }, player: Swimmer, ground: FloorHeight) =>
  Math.max(groundAhead(flock, ground) + 15, player.y + 9 * spread(player));

/** クジラの周りのうち、鳥が入らない半径 */
const berth = (whale: Swimmer) => whale.length * 1.4 + 6;

/** クジラに並ぶか飛び去るかを決めて、群れの先頭を進める */
function steerFlock(wildlife: Wildlife, flock: Flock, player: Swimmer, velocity: Vec3, ground: FloorHeight, dt: number) {
  const { random } = wildlife;
  const yaw = player.yaw ?? 0;
  const at = bearing(player, flock);
  const along = ESCORT_AHEAD * spread(player) - at.ahead;
  const across = ESCORT_SIDE * spread(player) * flock.side - at.side;
  const gap = Math.hypot(along, across);
  const away = Math.hypot(at.ahead, at.side);
  const leave = () => {
    flock.mode = 'away';
    flock.timer = 12 + random() * 10;
    flock.heading = yaw + flock.side * 0.9;
  };
  // 遅れた群れは、カメラとクジラの間へ下がる前に横へ離れる
  const overtaken = at.ahead < 14 * spread(player);
  flock.timer -= dt;
  if (flock.mode === 'join') {
    if (player.y <= 0 || flock.timer <= 0 || (at.ahead < 0 && away < WIDE)) leave();
    else if (gap < 12) {
      flock.mode = 'escort';
      flock.timer = 20 + random() * 8;
    }
  } else if (flock.mode === 'escort') {
    if (player.y <= 0 || flock.timer <= 0 || gap > 120 || overtaken) leave();
  } else if (flock.timer <= 0 && player.y > 0 && wildlife.flocks.every((f) => f.mode === 'away' && f.timer <= REGROUP)) {
    // 後ろの視界の外にいる群れは行く手に置き直し、前にいる群れはその場から向かわせる。それ以外は見えているので待つ
    const unseen = at.ahead < -CLEAR * spread(player);
    if (unseen || !overtaken || away > WIDE) {
      flock.mode = 'join';
      flock.timer = 40;
      // その場から向かう群れは、クジラの上を横切らないように近い側へ並ぶ
      flock.side = unseen ? (random() < 0.5 ? 1 : -1) : at.side < 0 ? -1 : 1;
      if (unseen) placeFlock(wildlife, flock, player, ground, 90);
    }
  }

  // 飛び去った群れは、次に並びに行けるあたりで引き返す。向きは一度だけ変える。境目で毎回選び直すと左右に震える
  const home = Math.atan2(player.z - flock.z, player.x - flock.x);
  if (flock.mode === 'away' && away > LOITER && Math.abs(wrapAngle(flock.heading - home)) > 1) flock.heading = home + flock.side * 0.6;
  let heading = flock.heading;
  let speed = BIRD_SPEED;
  if (flock.mode === 'join' && gap > 40) {
    // クジラの向きに合わせたままでは、遠くの群れは引き返せない
    heading = yaw + Math.atan2(across, along);
    speed = along > 0 ? ESCORT_SPEED[1] : BIRD_SPEED;
  } else if (flock.mode !== 'away') {
    // 向きはクジラに合わせる。定位置からのずれの方を向くと、遅いクジラの前で回り続ける
    heading = yaw + clamp(across * 0.04, -0.4, 0.4);
    const forward = velocity.x * Math.cos(yaw) + velocity.z * Math.sin(yaw);
    speed = clamp(forward + along * 0.35, ...ESCORT_SPEED);
  }
  const turn = wrapAngle(heading - flock.yaw) * Math.min(1, dt / 1.2);
  // 引き返すときに速く回ると、定位置が鳥の追いつけない速さで振れて、鳥どうしがすり抜ける
  const widest = flock.mode === 'away' && away > LOITER - 10 ? 0.5 * dt : Infinity;
  flock.yaw += clamp(turn, -widest, widest);
  flock.speed = approach(flock.speed, speed, dt, flock.mode === 'away' ? 1 : 0.6);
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
  if (Math.hypot(flock.x - player.x, flock.z - player.z) > FAR) placeFlock(wildlife, flock, player, ground, 600);
  const yaw = flock.yaw;
  steerFlock(wildlife, flock, player, velocity, ground, dt);
  const turning = Math.abs(wrapAngle(flock.yaw - yaw)) > 0.01 * dt;
  flock.age += dt;
  flock.x += Math.cos(flock.yaw) * flock.speed * dt;
  flock.z += Math.sin(flock.yaw) * flock.speed * dt;
  const height = (flock.mode === 'away' ? cruiseHeight : escortHeight)(flock, player, ground);
  flock.y = approach(flock.y, height, dt, height > flock.y ? 4 : 9);

  // 旋回中に先頭が交代すると、鳥どうしがすり抜ける
  if (!turning) flock.relay -= dt;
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
      // 並んで飛ぶクジラには近くまで寄る。ほかのクジラは、少し先の位置で見て、ぶつかる前によけ始める
      const beside = i < 0 && flock.mode !== 'away';
      // 並んで飛ぶ間は、ほかのクジラから上へ大きく逃げると見えなくなる
      const reach = beside ? whale.length * 0.7 : berth(whale) * (flock.mode === 'away' ? 2 : 1);
      const lead = beside ? 0 : flock.speed;
      const dx = target.x + Math.cos(flock.yaw) * lead - whale.x;
      const dz = target.z + Math.sin(flock.yaw) * lead - whale.z;
      const ex = target.x - whale.x;
      const ez = target.z - whale.z;
      const dy = target.y - whale.y;
      const ahead = Math.hypot(dx, dy, dz);
      const here = Math.hypot(ex, dy, ez);
      const distance = Math.min(ahead, here);
      if (distance >= reach) continue;
      const push = (reach - distance) / Math.max(distance, reach * 0.5);
      px += ex * push * 0.5;
      // 上下の向きは群れで揃える。鳥ごとに決めると V 字が上下に裂ける
      py += (flock.y >= whale.y ? 1 : -1) * (reach - distance);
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
    if (player.y <= 0) wildlife.flocks[0].mode = 'away';
    wildlife.flocks.forEach((flock, i) => placeFlock(wildlife, flock, player, ground, 80 + i * 300));
    wildlife.drift = { x: Math.cos(player.yaw ?? 0) * CRUISE_SPEED, y: 0, z: Math.sin(player.yaw ?? 0) * CRUISE_SPEED };
    startRivers(wildlife.rivers, player, wildlife.drift, ground);
  }
  if (dt <= 0) return;
  wildlife.time += dt;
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
  // 旋回を繰り返して同じあたりにいるクジラには、そのあたりへ川を流す
  const { drift } = wildlife;
  drift.x = jumped ? Math.cos(player.yaw ?? 0) * CRUISE_SPEED : approach(drift.x, velocity.x, dt, DRIFT_TAU);
  drift.y = jumped ? 0 : approach(drift.y, velocity.y, dt, DRIFT_TAU);
  drift.z = jumped ? Math.sin(player.yaw ?? 0) * CRUISE_SPEED : approach(drift.z, velocity.z, dt, DRIFT_TAU);
  stepRivers(wildlife.rivers, player, drift, ground, dt);
  wildlife.near = nearest(others, wildlife.rivers);
}

function nearest(whales: readonly Swimmer[], rivers: readonly River[]) {
  const points = rivers.flatMap((river) =>
    Array.from({ length: 1 + Math.floor(river.length / RIVER_STEP) }, (_, i) => riverPoint(river, river.head - i * RIVER_STEP)),
  );
  const gap = (w: Swimmer) => Math.min(...points.map((p) => Math.hypot(w.x - p.x, w.y - p.y, w.z - p.z)));
  return whales
    .map((whale) => ({ whale, gap: gap(whale) }))
    .sort((a, b) => a.gap - b.gap)
    .slice(0, NEAR)
    .map((entry) => entry.whale);
}
