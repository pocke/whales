import type { FloorHeight, Vec3 } from './flight';
import { approach, clamp, createRandom, wrapAngle } from './math';

export const BIRDS = 15;
const FLOCKS = 2;
const SCHOOLS = 2;
export const BIRD_SPEED = 13;
/** 鳥と魚を置き直す、プレイヤーからの水平の距離 */
const FAR = 900;

/** position はワールド座標 */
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
}

export interface School {
  x: number;
  y: number;
  z: number;
  /** 群れの半径 */
  radius: number;
  yaw: number;
  following: boolean;
  /** following の残り秒数。離れた後は、次に付いてくるまでの秒数 (負) */
  timer: number;
  seed: number;
}

export interface Wildlife {
  flocks: Flock[];
  schools: School[];
  /** 最初の群れに近い順のクジラ。小魚はこれをよけて割れる */
  near: Swimmer[];
  time: number;
  placed: boolean;
  random: () => number;
}

export function createWildlife(seed: number): Wildlife {
  const random = createRandom(seed ^ 0x77696c64);
  const bird = (slot: number): Bird => ({ x: 0, y: 0, z: 0, slot, ox: 0, oy: 0, oz: 0 });
  return {
    flocks: Array.from({ length: FLOCKS }, () => ({
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      relay: 8,
      birds: Array.from({ length: BIRDS }, (_, i) => bird(i)),
    })),
    schools: Array.from({ length: SCHOOLS }, (_, i) => ({
      x: 0,
      y: 0,
      z: 0,
      radius: 8,
      yaw: 0,
      following: false,
      timer: 0,
      seed: i + 1,
    })),
    near: [],
    time: 0,
    placed: false,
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
  const angle = random() * Math.PI * 2;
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

const cruiseHeight = (flock: { x: number; z: number }, player: Swimmer, ground: FloorHeight) =>
  Math.max(Math.max(ground(flock.x, flock.z), 0) + 45, clamp(player.y + 20, 0, 260));

function placeSchool(wildlife: Wildlife, school: School, player: Swimmer, ground: FloorHeight, distance: number) {
  const { random } = wildlife;
  const angle = random() * Math.PI * 2;
  school.x = player.x + Math.cos(angle) * distance;
  school.z = player.z + Math.sin(angle) * distance;
  school.y = Math.max(Math.max(ground(school.x, school.z), 0) + 12, player.y + (random() - 0.5) * 30);
  school.yaw = random() * Math.PI * 2;
  school.following = false;
  school.timer = 0;
  school.radius = 8;
}

/** クジラの周りのうち、鳥が入らない半径 */
const berth = (whale: Swimmer) => whale.length * 1.4 + 6;

function stepFlock(wildlife: Wildlife, flock: Flock, player: Swimmer, others: readonly Swimmer[], ground: FloorHeight, dt: number) {
  if (Math.hypot(flock.x - player.x, flock.z - player.z) > FAR) placeFlock(wildlife, flock, player, ground, 600);
  flock.x += Math.cos(flock.yaw) * BIRD_SPEED * dt;
  flock.z += Math.sin(flock.yaw) * BIRD_SPEED * dt;
  flock.y = approach(flock.y, cruiseHeight(flock, player, ground), dt, 9);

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
    let { x: px, y: py, z: pz } = { x: 0, y: 0, z: 0 };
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
      // 上か下へ逃げると、列の形が崩れにくい
      px += ex * push * 0.5;
      py += (dy >= 0 ? 1 : -1) * (reach - distance);
      pz += ez * push * 0.5;
    }
    const tau = px || py || pz ? 0.7 : 2.5;
    bird.ox = approach(bird.ox, px, dt, tau);
    bird.oy = approach(bird.oy, py, dt, tau);
    bird.oz = approach(bird.oz, pz, dt, tau);
    // 入れ替わりは、翼 2 枚分ずつ滑らかに移る
    bird.x += Math.cos(flock.yaw) * BIRD_SPEED * dt;
    bird.z += Math.sin(flock.yaw) * BIRD_SPEED * dt;
    bird.x = approach(bird.x, target.x + bird.ox, dt, 1.2);
    bird.y = approach(bird.y, target.y + bird.oy, dt, 1.2);
    bird.z = approach(bird.z, target.z + bird.oz, dt, 1.2);
  }
}

function stepSchool(wildlife: Wildlife, school: School, index: number, player: Swimmer, ground: FloorHeight, dt: number) {
  const distance = Math.hypot(school.x - player.x, school.y - player.y, school.z - player.z);
  if (Math.hypot(school.x - player.x, school.z - player.z) > FAR) placeSchool(wildlife, school, player, ground, 250);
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
  if (school.following) {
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
    school.yaw += Math.sin(wildlife.time * 0.17 + school.seed * 2) * 0.25 * dt;
    school.x += Math.cos(school.yaw) * 3 * dt;
    school.z += Math.sin(school.yaw) * 3 * dt;
    school.y = approach(school.y, Math.max(floor, school.y), dt, 2);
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
    wildlife.flocks.forEach((flock, i) => placeFlock(wildlife, flock, player, ground, 140 + i * 260));
    wildlife.schools.forEach((school, i) => placeSchool(wildlife, school, player, ground, 110 + i * 140));
  }
  wildlife.time += dt;
  for (const flock of wildlife.flocks) stepFlock(wildlife, flock, player, others, ground, dt);
  for (let i = 0; i < wildlife.schools.length; i++) stepSchool(wildlife, wildlife.schools[i], i, player, ground, dt);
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
