import type { FloorHeight, Vec3 } from './flight';
import { approach, createRandom, wrapAngle } from './math';

export const BIRDS = 15;
const FLOCKS = 2;
const SCHOOLS = 2;
const BIRD_SPEED = 13;
/** 定位置へ寄る速さの上限。BIRD_SPEED 以上にすると後ろ向きに飛ぶ */
const SHIFT_SPEED = 9;
/** 鳥と魚を置き直す、プレイヤーからの水平の距離 */
const FAR = 900;

/** 座標はワールド座標 */
export interface Swimmer {
  x: number;
  y: number;
  z: number;
  length: number;
  yaw?: number;
}

/** 小魚がよけるクジラの数 */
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
  /** 次に先頭が入れ替わるまでの秒数 */
  relay: number;
  /** 置き直してからの秒数。現れた直後は小さく描く */
  age: number;
}

export interface School {
  x: number;
  y: number;
  z: number;
  /** 群れの半径 */
  radius: number;
  yaw: number;
  /** 進む速さ。魚の向きに足す */
  vx: number;
  vz: number;
  /** クジラを囲む輪になっている度合い (0〜1) */
  ring: number;
  age: number;
  following: boolean;
  /** following の残り秒数。離れた後は、次に付いてくるまでの秒数 (負) */
  timer: number;
}

export interface Wildlife {
  flocks: Flock[];
  schools: School[];
  /** どれかの群れに近い順のクジラ。小魚はこれをよけて割れる */
  near: Swimmer[];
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
      relay: 8 + f * 5,
      age: 0,
      birds: Array.from({ length: BIRDS }, (_, i) => bird(i)),
    })),
    schools: Array.from({ length: SCHOOLS }, () => ({
      x: 0,
      y: 0,
      z: 0,
      radius: 8,
      yaw: 0,
      vx: 0,
      vz: 0,
      ring: 0,
      age: 0,
      following: false,
      timer: 0,
    })),
    near: [],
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
  return { back: rank * 6, side: rank * 4.8 * side, up: rank * 1.5 };
}

function seat(flock: Flock, bird: Bird) {
  const { back, side, up } = formation(bird.slot);
  const cos = Math.cos(flock.yaw);
  const sin = Math.sin(flock.yaw);
  return { x: flock.x - cos * back - sin * side, y: flock.y + up, z: flock.z - sin * back + cos * side };
}

function placeFlock(wildlife: Wildlife, flock: Flock, player: Swimmer, ground: FloorHeight, distance: number) {
  const { random } = wildlife;
  // 会えるように、プレイヤーの進む先に寄せる
  const angle = (player.yaw ?? 0) + (random() - 0.5) * 2.4;
  flock.age = 0;
  flock.x = player.x + Math.cos(angle) * distance;
  flock.z = player.z + Math.sin(angle) * distance;
  // プレイヤーの近くを横切る向き
  flock.yaw = angle + Math.PI + (random() - 0.5) * 0.9;
  flock.y = cruiseHeight(flock, player, ground);
  for (const bird of flock.birds) {
    bird.ox = bird.oy = bird.oz = 0;
    Object.assign(bird, seat(flock, bird));
  }
}

/** 山にぶつからないように、この先の地面も見る距離 */
const LOOK_AHEAD = [0, 80, 180, 300];
const HALF_WIDTH = 35;

function cruiseHeight(flock: { x: number; z: number; yaw: number }, player: Swimmer, ground: FloorHeight) {
  let highest = 0;
  const cos = Math.cos(flock.yaw);
  const sin = Math.sin(flock.yaw);
  for (const d of LOOK_AHEAD) {
    for (const side of [-HALF_WIDTH, 0, HALF_WIDTH]) {
      highest = Math.max(highest, ground(flock.x + cos * d - sin * side, flock.z + sin * d + cos * side));
    }
  }
  return Math.max(highest + 45, player.y + 20);
}

function placeSchool(wildlife: Wildlife, school: School, player: Swimmer, ground: FloorHeight, distance: number) {
  const { random } = wildlife;
  const angle = random() * Math.PI * 2;
  school.x = player.x + Math.cos(angle) * distance;
  school.z = player.z + Math.sin(angle) * distance;
  school.y = Math.max(Math.max(ground(school.x, school.z), 0) + 12, player.y + (random() - 0.5) * 30);
  school.yaw = random() * Math.PI * 2;
  school.age = 0;
  school.ring = 0;
  school.following = false;
  school.timer = 0;
  school.radius = 8;
}

/** クジラの周りのうち、鳥が入らない半径 */
const berth = (whale: Swimmer) => whale.length * 1.4 + 6;

function stepFlock(wildlife: Wildlife, flock: Flock, player: Swimmer, others: readonly Swimmer[], ground: FloorHeight, dt: number) {
  if (Math.hypot(flock.x - player.x, flock.z - player.z) > FAR) placeFlock(wildlife, flock, player, ground, 600);
  flock.age += dt;
  flock.x += Math.cos(flock.yaw) * BIRD_SPEED * dt;
  flock.z += Math.sin(flock.yaw) * BIRD_SPEED * dt;
  const height = cruiseHeight(flock, player, ground);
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
      // 少し先の位置で見て、ぶつかる前によけ始める
      const reach = berth(whale) * 2;
      const dx = target.x + Math.cos(flock.yaw) * BIRD_SPEED - whale.x;
      const dz = target.z + Math.sin(flock.yaw) * BIRD_SPEED - whale.z;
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
    bird.x += Math.cos(flock.yaw) * BIRD_SPEED * dt;
    bird.z += Math.sin(flock.yaw) * BIRD_SPEED * dt;
    let dx = target.x + bird.ox - bird.x;
    let dz = target.z + bird.oz - bird.z;
    // 列の後ろへ下がる鳥は、外側へふくらんで仲間をよける
    const behind = -(dx * Math.cos(flock.yaw) + dz * Math.sin(flock.yaw));
    if (behind > 4) {
      const out = (bird.slot % 2 === 1 ? 1 : -1) * Math.min(behind * 0.4, 7);
      dx -= Math.sin(flock.yaw) * out;
      dz += Math.cos(flock.yaw) * out;
    }
    const eased = 1 - Math.exp(-dt / 1.2);
    const step = eased * Math.min(1, (SHIFT_SPEED * dt) / Math.max(Math.hypot(dx, dz) * eased, 1e-9));
    bird.x += dx * step;
    bird.z += dz * step;
    bird.y = Math.max(approach(bird.y, target.y + bird.oy, dt, 1.2), ground(bird.x, bird.z) + 4);
  }
}

function stepSchool(wildlife: Wildlife, school: School, index: number, player: Swimmer, ground: FloorHeight, dt: number) {
  const distance = Math.hypot(school.x - player.x, school.y - player.y, school.z - player.z);
  school.age += dt;
  if (Math.hypot(school.x - player.x, school.z - player.z) > FAR) placeSchool(wildlife, school, player, ground, 400);
  if (school.following) {
    school.timer -= dt;
    if (school.timer <= 0) {
      school.following = false;
      school.timer = -30;
    }
  } else {
    school.timer = Math.min(0, school.timer + dt);
    const taken = wildlife.schools.some((s) => s.following);
    if (school.timer === 0 && !taken && player.y > 0 && distance < 70 + player.length) {
      school.following = true;
      school.timer = 25 + wildlife.random() * 15;
    }
  }

  const floor = Math.max(ground(school.x, school.z), 0) + 10;
  school.ring = approach(school.ring, school.following ? 1 : 0, dt, 2);
  if (school.following) {
    // クジラが進んだ分は先に足す。追いかけるだけだと、速さに比例して後ろへ離れる
    const moved = { x: player.x - wildlife.last.x, y: player.y - wildlife.last.y, z: player.z - wildlife.last.z };
    // 別の場所へ移った直後は足さない
    if (Math.hypot(moved.x, moved.y, moved.z) < 50 * Math.max(dt, 1 / 30)) {
      school.x += moved.x;
      school.y = Math.max(floor, school.y + moved.y);
      school.z += moved.z;
      school.vx = moved.x / dt;
      school.vz = moved.z / dt;
    }
    // 体の周りを回りながら付いていく
    const turn = wildlife.time * 0.35 + index * Math.PI;
    const around = player.length * 0.35;
    const x = player.x + Math.cos(turn) * around;
    const z = player.z + Math.sin(turn) * around;
    school.yaw += wrapAngle(Math.atan2(z - school.z, x - school.x) - school.yaw) * Math.min(1, dt);
    school.x = approach(school.x, x, dt, 1.4);
    school.y = approach(school.y, Math.max(floor, player.y + Math.sin(turn * 1.7) * 4), dt, 1.4);
    school.z = approach(school.z, z, dt, 1.4);
    school.radius = approach(school.radius, player.length * 0.55 + 5, dt, 2);
  } else {
    school.yaw += Math.sin(wildlife.time * 0.17 + index * 2) * 0.25 * dt;
    school.vx = Math.cos(school.yaw) * 3;
    school.vz = Math.sin(school.yaw) * 3;
    school.x += school.vx * dt;
    school.z += school.vz * dt;
    school.y = approach(school.y, Math.max(floor, player.y), dt, school.y < floor ? 2 : 45);
    school.radius = approach(school.radius, 8, dt, 3);
  }
}

/** 渡り鳥と小魚を進める */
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
    wildlife.flocks.forEach((flock, i) => placeFlock(wildlife, flock, player, ground, 140 + i * 260));
    wildlife.schools.forEach((school, i) => placeSchool(wildlife, school, player, ground, 110 + i * 140));
  }
  if (dt <= 0) return;
  wildlife.time += dt;
  for (const flock of wildlife.flocks) stepFlock(wildlife, flock, player, others, ground, dt);
  for (let i = 0; i < wildlife.schools.length; i++) stepSchool(wildlife, wildlife.schools[i], i, player, ground, dt);
  Object.assign(wildlife.last, { x: player.x, y: player.y, z: player.z });
  wildlife.near = nearest([player, ...others], wildlife.schools);
}

function nearest(whales: Swimmer[], schools: readonly School[]) {
  const gap = (w: Swimmer) => Math.min(...schools.map((s) => Math.hypot(w.x - s.x, w.y - s.y, w.z - s.z)));
  return whales
    .map((whale) => ({ whale, gap: gap(whale) }))
    .sort((a, b) => a.gap - b.gap)
    .slice(0, NEAR)
    .map((entry) => entry.whale);
}
