import { calfOf, individualOf, type Individual } from '../whale/individual';
import { DEFAULT_SPECIES, SPECIES, SPECIES_IDS, type SpeciesId } from '../whale/species';
import { bodyPitch, CEILING, CRUISE_SPEED, type FloorHeight, type Vec3 } from './flight';
import { stepDepart, type DepartBehavior } from './herdDepart';
import { leapDue, mayLeap, stepLeap, type LeapBehavior } from './herdLeap';
import type { World } from './world';
import { createTrail, ECHO_DELAY, MATCH_SECONDS, recall, slotPosition, stepCompany, type Company, type Trail } from './company';
import { approach, clamp, createRandom, wrapAngle } from './math';
import { createSpoutPool, spoutInterval, stepSpouts, type Spout } from './spouts';

export const MAX_WHALES = 28;
/** 子は大人の上限とは別に数える。大人の枠を使うと群れが減って、出会いが遠のく */
export const MAX_CALVES = 4;
/** 視界の中に出すときの、カメラからの最短距離 (m) */
export const SPAWN_VISIBLE_DISTANCE = 2200;
/** 視界とみなす円錐の、軸との角度の余弦。画面の対角より広く取る */
export const VIEW_COS = 0.5;
const SPAWN_HIDDEN_DISTANCE = 700;
const SPAWN_MAX_DISTANCE = 3000;
const DESPAWN_DISTANCE = 3800;
const FADE_SECONDS = 6;
const CEILING_MARGIN = 120;
const MIN_ROOM = 5;
const ENCOUNTER_DISTANCE = 300;
/** 会うまでに待てる秒数と、新しく出すときに進路の何秒先に置くか */
const VISITOR_PATIENCE = 150;
const VISITOR_LEAD: [number, number] = [110, 150];
/** 会いに向かう群れを出す空きが無いときに、これより遠い群れを 1 つ消す */
const RETIRE_DISTANCE = 1200;
/** これより遠い群れは小さくしか見えないので、急いで昇り降りしてもよい */
const HURRY_DISTANCE = 1800;
const HURRY_CLIMB = 12;
/** 群れに子がいる割合 */
const CALF_CHANCE = 0.3;
/** この秒数クジラが近くに来なければ、群れを 1 つ会いに向かわせる */
const LONELY_SECONDS = 70;
/** 眠る仲間の枠を空けるときに、これより遠い群れを消せる (m) */
const SLEEP_RETIRE_DISTANCE = 500;

interface Motion {
  /** m/s */
  speed: number;
  /** 上下のうねりの幅 (m) と周期 (s) */
  bob: number;
  period: number;
  /** 群れの頭数。実際の群れより大きい種は、負荷に合わせて減らしてある */
  pod: [min: number, max: number];
}

const MOTION: Record<SpeciesId, Motion> = {
  blue: { speed: 7, bob: 14, period: 80, pod: [1, 2] },
  humpback: { speed: 5.5, bob: 22, period: 55, pod: [1, 3] },
  sperm: { speed: 4.5, bob: 45, period: 110, pod: [2, 7] },
  orca: { speed: 8.5, bob: 7, period: 16, pod: [3, 7] },
  narwhal: { speed: 5.5, bob: 5, period: 20, pod: [2, 8] },
};

/** 曲がれる速さ (rad/s)。体が長いほど遅い */
const turnRate = (length: number) => 1.8 / length;

export const floorClearance = (length: number) => 8 + 0.6 * length;

/** 2 頭の中心がこれより近いと、向き次第で体が重なる */
export const minimumGap = (a: number, b: number) => (a + b) / 2;

/** 頭ごとの行動。種類を増やすときは STEER に動きを足す */
export type Behavior =
  | { kind: 'swim' }
  /** side は母親の右 (1) か左 (-1)。until に playing が切り替わる */
  | { kind: 'calf'; mother: Npc; side: 1 | -1; playing: boolean; until: number }
  | LeapBehavior
  /** プレイヤーと眠る間。動きは sleepCompany が決める */
  | { kind: 'sleeper' }
  | DepartBehavior;

/** プレイヤー以外の 1 頭。position は原点の移動に影響されないワールド座標 */
export interface Npc {
  id: number;
  individual: Individual;
  behavior: Behavior;
  position: Vec3;
  yaw: number;
  pitch: number;
  roll: number;
  yawRate: number;
  speed: number;
  /** 他のクジラをよけるための、向きと関係ない横滑りの速度 */
  drift: Vec3;
  /** 隊形の中で、近づくプレイヤーから横へずれる速度 */
  evade: Vec3;
  /** 上下の速さ */
  climb: number;
  /** 群れの中心から見た定位置。前、上、右 */
  slot: Vec3;
  swimPhase: number;
  swimStrength: number;
  opacity: number;
  /** 次に潮を吹く時刻と、最後に吹いた時刻 */
  nextSpout: number;
  lastSpout: number;
  /** 次の潮が、仲間に続くものか */
  answering: boolean;
}

export interface Pod {
  species: SpeciesId;
  /** 群れの中心 */
  position: Vec3;
  yaw: number;
  /** 蛇行の中心になる向き */
  course: number;
  /** 上下のうねりの中心の高さと、プレイヤーの高さからのずれ */
  altitude: number;
  offset: number;
  phase: number;
  /** 定位置が中心から離れている距離の最大値 */
  radius: number;
  leaving: boolean;
  /** プレイヤーに会いに向かっている */
  visiting: boolean;
  /** 返事をしたプレイヤーへ、この時刻まで寄っていく */
  drawnUntil: number;
  /** 中心の水平の速度 */
  velocity: { x: number; z: number };
  /** プレイヤーがそばを泳いでいる秒数の積み重ね */
  near: number;
  /** プレイヤーが隊形に加わっているあいだだけある */
  company?: Company;
  /** 眠りから覚めて離れていく群れ。プレイヤーの隊形に入れない */
  aloof?: boolean;
  whales: Npc[];
}

export interface Herd {
  pods: Pod[];
  /** 使い回す枠。start から SPOUT_LIFE 秒を過ぎた枠は空き */
  spouts: Spout[];
  /** クジラを押しきれなかったぶん、この回でプレイヤーをずらす量 */
  nudge: Vec3;
  trail: Trail;
  time: number;
  nextId: number;
  nextSpawn: number;
  /** 最後にクジラがプレイヤーの近くにいた時刻 */
  lastEncounter: number;
  random: () => number;
  /** 海底の高さ。渡すと、クジラが時々海へ潜って跳ねる */
  seabed?: FloorHeight;
}

/** プレイヤーとカメラの様子。position はワールド座標 */
export interface Surroundings {
  /** speed は水平の速さ、turn は向きの変わる速さ (rad/s)、climb は上下の速さ */
  player: {
    species: SpeciesId;
    length: number;
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    roll: number;
    speed: number;
    turn: number;
    climb: number;
  };
  /** カメラの位置と、向いている向きの単位ベクトル */
  view: { x: number; y: number; z: number; dx: number; dy: number; dz: number };
}

export const createSurroundings = (length: number, species: SpeciesId = DEFAULT_SPECIES): Surroundings => ({
  player: { species, length, x: 0, y: 120, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 14, turn: 0, climb: 0 },
  view: { x: -30, y: 128, z: 0, dx: 1, dy: 0, dz: 0 },
});

/** 原点の移動を含むワールド座標で、いまのプレイヤーとカメラを写し取る */
export function observe(out: Surroundings, world: World, camera: { position: Vec3; target: Vec3 }): void {
  const { whale, origin } = world;
  const { player, view } = out;
  player.x = whale.position.x + origin.x;
  player.y = whale.position.y;
  player.z = whale.position.z + origin.z;
  player.yaw = whale.yaw;
  player.pitch = bodyPitch(whale);
  player.roll = whale.roll;
  player.speed = whale.speed * Math.cos(whale.pitch);
  player.turn = whale.yawRate;
  player.climb = whale.verticalSpeed;
  const { position, target } = camera;
  const dx = target.x - position.x;
  const dy = target.y - position.y;
  const dz = target.z - position.z;
  const length = Math.hypot(dx, dy, dz) || 1;
  view.x = position.x + origin.x;
  view.y = position.y;
  view.z = position.z + origin.z;
  view.dx = dx / length;
  view.dy = dy / length;
  view.dz = dz / length;
}

export const createHerd = (seed: number): Herd => ({
  pods: [],
  spouts: createSpoutPool(),
  nudge: { x: 0, y: 0, z: 0 },
  trail: createTrail(),
  time: 0,
  nextId: 1,
  nextSpawn: 0,
  lastEncounter: 0,
  random: createRandom(seed),
});

function isInView({ view }: Surroundings, x: number, y: number, z: number) {
  const ox = x - view.x;
  const oy = y - view.y;
  const oz = z - view.z;
  return ox * view.dx + oy * view.dy + oz * view.dz > VIEW_COS * Math.hypot(ox, oy, oz);
}

export const cruiseOf = (species: SpeciesId) => MOTION[species].speed;

/** 中心が p で半径 radius の球が、視界の円錐にまったく掛からないか */
export function isHidden({ view }: Surroundings, p: Vec3, radius: number): boolean {
  const ox = p.x - view.x;
  const oy = p.y - view.y;
  const oz = p.z - view.z;
  const distance = Math.hypot(ox, oy, oz);
  if (distance <= radius) return false;
  const angle = Math.acos(clamp((ox * view.dx + oy * view.dy + oz * view.dz) / distance, -1, 1));
  return angle - Math.asin(radius / distance) > Math.acos(VIEW_COS);
}

const lowestAt = (floor: FloorHeight, x: number, z: number, length: number) => floor(x, z) + floorClearance(length);

/** 前後に互い違いに並べた定位置。どの 2 つも体長の 1.6 倍以上離れる */
function formation(random: () => number, count: number, length: number): Vec3[] {
  const slots: Vec3[] = [{ x: 0, y: 0, z: 0 }];
  let reach = length;
  while (slots.length < count) {
    const x = (random() - 0.6) * 2 * reach;
    const y = (random() - 0.5) * reach * 0.5;
    const z = (random() - 0.5) * 2 * reach;
    if (slots.every((s) => Math.hypot(s.x - x, s.y - y, s.z - z) > length * 1.6)) slots.push({ x, y, z });
    else reach += length * 0.1;
  }
  return slots;
}

function chooseSize(random: () => number, [min, max]: [number, number], room: number) {
  const size = min + Math.floor(random() ** 1.5 * (max - min + 1));
  return Math.min(size, room);
}

const countOf = (herd: Herd, kind?: 'calf') =>
  herd.pods.reduce((sum, pod) => sum + pod.whales.filter((w) => (w.behavior.kind === 'calf') === (kind === 'calf')).length, 0);

interface Place {
  x: number;
  z: number;
  course: number;
}

/** 進む先に多く出し、そのうち一部はプレイヤーと出会う向きへ泳がせる */
function choosePlace(herd: Herd, around: Surroundings, speed: number, kind: Arrival): Place {
  const { random } = herd;
  const { player } = around;
  if (kind === 'visitor') {
    const at = predictPlayer(around, VISITOR_LEAD[0] + random() * (VISITOR_LEAD[1] - VISITOR_LEAD[0]));
    const x = at.x + (random() - 0.5) * 200;
    const z = at.z + (random() - 0.5) * 200;
    return { x, z, course: Math.atan2(player.z - z, player.x - x) };
  }
  const ahead = random() < 0.75;
  const bearing = player.yaw + (ahead ? (random() - 0.5) * 1.8 : random() * 2 * Math.PI);
  const nearest = kind === 'initial' ? 300 : ahead ? SPAWN_VISIBLE_DISTANCE + 200 : SPAWN_HIDDEN_DISTANCE;
  const distance = nearest + random() * (SPAWN_MAX_DISTANCE - nearest);
  const x = player.x + Math.cos(bearing) * distance;
  const z = player.z + Math.sin(bearing) * distance;
  if (random() >= 0.45) return { x, z, course: random() * 2 * Math.PI };
  const time = distance / (player.speed + speed);
  const meetX = player.x + Math.cos(player.yaw) * player.speed * time;
  const meetZ = player.z + Math.sin(player.yaw) * player.speed * time;
  return { x, z, course: Math.atan2(meetZ - z, meetX - x) + (random() - 0.5) * 0.3 };
}

type Arrival = 'initial' | 'passing' | 'visitor';

function createNpc(
  herd: Herd,
  individual: Individual,
  position: Vec3,
  yaw: number,
  { slot = { x: 0, y: 0, z: 0 }, behavior = { kind: 'swim' } as Behavior, opacity = 1 } = {},
): Npc {
  const { random } = herd;
  return {
    id: herd.nextId++,
    individual,
    behavior,
    position,
    yaw,
    pitch: 0,
    roll: 0,
    yawRate: 0,
    speed: MOTION[individual.species].speed,
    drift: { x: 0, y: 0, z: 0 },
    evade: { x: 0, y: 0, z: 0 },
    climb: 0,
    slot,
    swimPhase: random() * 2 * Math.PI,
    swimStrength: 1,
    opacity,
    nextSpout: herd.time + spoutInterval(random) * random(),
    lastSpout: 0,
    answering: false,
  };
}

/** npc だけの群れを足す。群れの中心は npc に重ねる */
export function addPod(herd: Herd, npc: Npc): Pod {
  const { position, yaw, speed } = npc;
  const pod: Pod = {
    species: npc.individual.species,
    position: { ...position },
    yaw,
    course: yaw,
    altitude: position.y,
    offset: 0,
    phase: herd.random() * 2 * Math.PI,
    radius: 0,
    leaving: false,
    visiting: false,
    drawnUntil: 0,
    velocity: { x: Math.cos(yaw) * speed, z: Math.sin(yaw) * speed },
    near: 0,
    company: undefined,
    whales: [npc],
  };
  herd.pods.push(pod);
  return pod;
}

export const createPod = (herd: Herd, individual: Individual, position: Vec3, yaw: number): Pod =>
  addPod(herd, createNpc(herd, individual, { ...position }, yaw));

/** 大人をもう 1 頭足せるか。空きが無ければ、視界の外の遠い群れを 1 つ消して空ける */
export function freeSlot(herd: Herd, around: Surroundings): boolean {
  if (countOf(herd) < MAX_WHALES) return true;
  let retired = -1;
  let best = SLEEP_RETIRE_DISTANCE;
  herd.pods.forEach((pod, i) => {
    const distance = horizontalDistance(pod, around);
    if (distance <= best || pod.company) return;
    if (pod.whales.every((w) => isHidden(around, w.position, w.individual.length))) [retired, best] = [i, distance];
  });
  if (retired < 0) return false;
  herd.pods.splice(retired, 1);
  return countOf(herd) < MAX_WHALES;
}

function spawn(herd: Herd, around: Surroundings, floor: FloorHeight, kind: Arrival): void {
  const initial = kind === 'initial';
  const { random } = herd;
  const room = MAX_WHALES - countOf(herd);
  const species = SPECIES_IDS[Math.floor(random() * SPECIES_IDS.length)];
  const motion = MOTION[species];
  // 空きができるたびに埋めると小さい群ればかりになるので、まとまって空くのを待つ
  if (room < Math.max(motion.pod[0], kind === 'visitor' ? 1 : MIN_ROOM)) return;
  const count = chooseSize(random, motion.pod, room);
  const { length } = SPECIES[species];
  const slots = formation(random, count, length);
  const radius = Math.max(...slots.map((s) => Math.hypot(s.x, s.y, s.z)));
  const { x, z, course } = choosePlace(herd, around, motion.speed, kind);
  const offset = kind === 'visitor' ? 0 : (random() - 0.5) * 240;
  const lowest = lowestAt(floor, x, z, length) + motion.bob + radius;
  const altitude = clamp(around.player.y + offset, lowest, CEILING - CEILING_MARGIN);

  // 後から出す群れは、どの頭も視界の手前に現れない場所だけを使う
  const margin = radius + length;
  const distance = Math.hypot(x - around.view.x, altitude - around.view.y, z - around.view.z);
  if (!initial && isInView(around, x, altitude, z) && distance - margin < SPAWN_VISIBLE_DISTANCE) return;
  const fromPlayer = Math.hypot(x - around.player.x, altitude - around.player.y, z - around.player.z);
  if (fromPlayer - margin < (initial ? 150 : SPAWN_HIDDEN_DISTANCE)) return;
  if (herd.pods.some((p) => Math.hypot(p.position.x - x, p.position.y - altitude, p.position.z - z) < p.radius + radius + 60)) return;

  const cos = Math.cos(course);
  const sin = Math.sin(course);
  const create = (individual: Individual, slot: Vec3, position: Vec3, behavior: Behavior) =>
    createNpc(herd, individual, position, course, { slot, behavior, opacity: initial ? 1 : 0 });
  const whales = slots.map((slot) =>
    create(
      individualOf(species, Math.floor(random() * 2 ** 31)),
      slot,
      {
        x: x + cos * slot.x - sin * slot.z,
        y: altitude + slot.y,
        z: z + sin * slot.x + cos * slot.z,
      },
      { kind: 'swim' },
    ),
  );
  const mother = whales.find((w) => w.individual.variant !== 'male');
  if (mother && countOf(herd, 'calf') < MAX_CALVES && random() < CALF_CHANCE) {
    const individual = calfOf(species, Math.floor(random() * 2 ** 31), mother.individual.length);
    const side = random() < 0.5 ? -1 : 1;
    const behavior: Behavior = { kind: 'calf', mother, side, playing: false, until: herd.time + 10 + random() * 30 };
    const calf = create(individual, mother.slot, { x: 0, y: 0, z: 0 }, behavior);
    besideMother(calf.position, mother, individual.length, side);
    whales.push(calf);
  }
  herd.pods.push({
    species,
    position: { x, y: altitude, z },
    yaw: course,
    course,
    altitude,
    offset,
    phase: random() * 2 * Math.PI,
    radius,
    leaving: false,
    visiting: kind === 'visitor',
    drawnUntil: 0,
    velocity: { x: cos * motion.speed, z: sin * motion.speed },
    near: 0,
    company: undefined,
    whales,
  });
}

/** 行く手を見る距離 (m)。山の起伏を飛び越さないように刻む */
const COMPANY_LOOK_AHEAD = [10, 20, 30, 45, 60, 80, 100, 130, 160, 200, 240, 290, 340, 400, 460];
const COMPANY_CLIMB = 17;
/** 床の高さより上に残す余裕 (m)。向きが少し変わっても、床に持ち上げられずに済む */
const COMPANY_MARGIN = 25;

/** 行く手の地面に届く前に越えるために要る上昇の速さ (m/s)。vx, vz は進む速度 */
function climbOver(floor: FloorHeight, from: Vec3, vx: number, vz: number, clearance: number): number {
  const speed = Math.hypot(vx, vz);
  let needed = -Infinity;
  for (const distance of COMPANY_LOOK_AHEAD) {
    const seconds = distance / Math.max(speed, 1);
    const ground = floor(from.x + vx * seconds, from.z + vz * seconds);
    needed = Math.max(needed, (ground + clearance - from.y) / seconds);
  }
  return Math.min(needed, COMPANY_CLIMB);
}

/** 加わったプレイヤーの速さと向きに合わせて、定位置がプレイヤーに重なるように動く */
function accompany(pod: Pod, { player }: Surroundings, dt: number, floor: FloorHeight): void {
  const { length } = SPECIES[pod.species];
  // 離れていくプレイヤーは追わず、それまでの向きと速さで泳ぎ続ける
  if (pod.company!.strayed === 0) {
    const turn = COMPANY_TURN * dt;
    pod.yaw = wrapAngle(pod.yaw + clamp(wrapAngle(player.yaw - pod.yaw), -turn, turn));
    pod.course = pod.yaw;
    const place = slotPosition(pod);
    let vx = (player.x - place.x) * 0.3;
    let vz = (player.z - place.z) * 0.3;
    const correction = Math.min(1, 8 / Math.hypot(vx, vz));
    vx = Math.cos(player.yaw) * player.speed + vx * correction;
    vz = Math.sin(player.yaw) * player.speed + vz * correction;
    const fast = Math.min(1, COMPANY_SPEED / Math.hypot(vx, vz));
    pod.velocity.x = vx * fast;
    pod.velocity.z = vz * fast;
  }
  const { x, z } = pod.velocity;
  pod.position.x += x * dt;
  pod.position.z += z * dt;
  const clearance = floorClearance(length) + pod.radius * 0.3;
  const lowest = floor(pod.position.x, pod.position.z) + clearance;
  const rise = clamp(player.climb + (player.y - slotPosition(pod).y) * 0.3, -10, 10);
  const needed = climbOver(floor, pod.position, x, z, clearance);
  const climb = Math.max(rise, needed, Math.min(COMPANY_CLIMB, lowest - pod.position.y));
  pod.position.y = Math.min(pod.position.y + climb * dt, CEILING - CEILING_MARGIN);
  pod.altitude = pod.position.y;
}

function steerPod(herd: Herd, pod: Pod, around: Surroundings, dt: number, floor: FloorHeight): void {
  if (pod.company) return accompany(pod, around, dt, floor);
  const motion = MOTION[pod.species];
  const { length } = SPECIES[pod.species];
  const { position } = pod;
  let desired = pod.course + 0.5 * Math.sin(herd.time * 0.02 + pod.phase);
  for (const other of herd.pods) {
    if (other === pod) continue;
    const ox = position.x - other.position.x;
    const oz = position.z - other.position.z;
    const gap = pod.radius + other.radius + 200;
    if (ox * ox + oz * oz < gap * gap && Math.abs(position.y - other.position.y) < gap) desired = Math.atan2(oz, ox);
  }
  // 呼ばれて寄るあいだは急いで向かい、近くまで来たら並んで泳ぐ
  let speed = motion.speed;
  if (herd.time < pod.drawnUntil) {
    const dx = around.player.x - position.x;
    const dz = around.player.z - position.z;
    if (Math.hypot(dx, dz) > pod.radius + 100) {
      desired = Math.atan2(dz, dx);
      speed *= 1.7;
    } else desired = around.player.yaw;
    pod.course = desired;
    pod.altitude = approach(pod.altitude, around.player.y, dt, 10);
  }
  let turn = turnRate(length) * (herd.time < pod.drawnUntil ? 1 : 0.5) * dt;
  // そばを並んで泳ぐプレイヤーには、速さと向きを合わせにいく
  if (pod.near > MATCH_SECONDS && pod.species === around.player.species) {
    const { player } = around;
    const ahead =
      (player.x - position.x) * Math.cos(pod.yaw) + (player.z - position.z) * Math.sin(pod.yaw);
    speed = clamp(player.speed + ahead * 0.1, motion.speed, COMPANY_SPEED);
    desired = pod.course = player.yaw;
    turn = COMPANY_TURN * dt;
  }
  pod.yaw = wrapAngle(pod.yaw + clamp(wrapAngle(desired - pod.yaw), -turn, turn));

  const cos = Math.cos(pod.yaw);
  const sin = Math.sin(pod.yaw);
  pod.velocity.x = cos * speed;
  pod.velocity.z = sin * speed;
  position.x += cos * speed * dt;
  position.z += sin * speed * dt;

  const far = Math.hypot(position.x - around.player.x, position.z - around.player.z) > 1000;
  if (far && !pod.visiting) pod.altitude = approach(pod.altitude, around.player.y + pod.offset, dt, 60);
  const ground = Math.max(
    floor(position.x, position.z),
    floor(position.x + cos * motion.speed * 8, position.z + sin * motion.speed * 8),
    floor(position.x + cos * motion.speed * 20, position.z + sin * motion.speed * 20),
  );
  const lowest = ground + floorClearance(length) + pod.radius * 0.3;
  const wave = motion.bob * Math.sin((herd.time * 2 * Math.PI) / motion.period + pod.phase);
  const target = clamp(Math.max(pod.altitude, lowest + motion.bob) + wave, lowest, CEILING - CEILING_MARGIN);
  // 会いに向かう群れは、遠いうちはプレイヤーが上下する速さより速く高さを合わせる
  const hurry = isHurrying(pod, around);
  const climb = (hurry ? HURRY_CLIMB : motion.speed * 0.55) * dt;
  position.y += clamp((target - position.y) * (hurry ? 1 : 0.2) * dt, -climb, climb);
}

/** 相手と近づきすぎる前に離れる向きの速度を、drift の目標に足す */
function avoid(
  wish: Vec3,
  npc: Npc,
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  safe: number,
): void {
  const ox = npc.position.x - x;
  const oy = npc.position.y - y;
  const oz = npc.position.z - z;
  const rvx = Math.cos(npc.yaw) * npc.speed - vx;
  const rvy = -vy;
  const rvz = Math.sin(npc.yaw) * npc.speed - vz;
  const speed2 = rvx * rvx + rvy * rvy + rvz * rvz;
  const time = speed2 > 0.01 ? clamp(-(ox * rvx + oy * rvy + oz * rvz) / speed2, 0, 14) : 0;
  let px = ox + rvx * time;
  const py = oy + rvy * time;
  let pz = oz + rvz * time;
  let miss = Math.sqrt(px * px + py * py + pz * pz);
  if (miss >= safe) return;
  if (miss < 1) {
    // 真正面から来る相手には右へよける
    px = -Math.sin(npc.yaw);
    pz = Math.cos(npc.yaw);
    miss = 1;
  }
  const strength = ((safe - miss) / Math.max(time, 3)) * 1.5;
  const norm = Math.sqrt(px * px + py * py + pz * pz);
  wish.x += (px / norm) * strength;
  wish.y += (py / norm) * strength;
  wish.z += (pz / norm) * strength;
}

/** 突っ込んでくるプレイヤーをかわすときの、横へ出る速さの上限 (m/s) */
const DODGE_SPEED = 14;
/** 身をかわすときも超えない速さ (m/s) */
const TOP_SPEED = 20;
/** 重なったプレイヤーからクジラを押し戻す速さの上限 (m/s)。残りはプレイヤーの側をずらす */
const SHOVE_SPEED = 4;
/** プレイヤーの側をずらす速さの下限。泳ぐのがこれより速ければ、泳ぐ速さまでずらせる (m/s) */
const NUDGE_SPEED = 8;

/** 大きい種に替えた直後のような深い重なりは、画面が跳ばないように何フレームかに分けて解く */
function easeNudge({ nudge }: Herd, { player }: Surroundings, dt: number): void {
  const length = Math.hypot(nudge.x, nudge.y, nudge.z);
  const limit = Math.max(NUDGE_SPEED, player.speed) * dt;
  if (length <= limit) return;
  nudge.x *= limit / length;
  nudge.y *= limit / length;
  nudge.z *= limit / length;
}

/** プレイヤーの通り道に入っていたら、通り道と直角の向きへ出る速度を out に入れる */
function dodge(out: Vec3, npc: Npc, { player }: Surroundings): void {
  out.x = out.y = out.z = 0;
  const vx = Math.cos(player.yaw) * player.speed - Math.cos(npc.yaw) * npc.speed;
  const vy = player.climb;
  const vz = Math.sin(player.yaw) * player.speed - Math.sin(npc.yaw) * npc.speed;
  const speed = Math.hypot(vx, vy, vz);
  if (speed < 6) return;
  const ox = npc.position.x - player.x;
  const oy = npc.position.y - player.y;
  const oz = npc.position.z - player.z;
  const ahead = (ox * vx + oy * vy + oz * vz) / speed;
  const room = minimumGap(npc.individual.length, player.length) + 14;
  if (ahead < -room / 2 || ahead > speed * 4 + room) return;
  let x = ox - (vx / speed) * ahead;
  let y = oy - (vy / speed) * ahead;
  let z = oz - (vz / speed) * ahead;
  const off = Math.hypot(x, y, z);
  if (off >= room) return;
  // 真後ろに付かれても左右に迷わないように、通り道のすぐそばでは右へ寄せて決める
  const flat = Math.hypot(vx, vz) || 1;
  const right = -x * (vz / flat) + z * (vx / flat);
  const side = right < -room / 3 ? -1 : 1;
  const bias = Math.max(0, 1 - off / (room / 3));
  x = x / Math.max(off, room / 3) - (vz / flat) * side * bias + (vx / speed) * 0.5;
  y = y / Math.max(off, room / 3) + (vy / speed) * 0.5;
  z = z / Math.max(off, room / 3) + (vx / flat) * side * bias + (vz / speed) * 0.5;
  const strength = Math.min(DODGE_SPEED, ((room - off) / Math.max(ahead / speed, 0.8)) * 1.6) / Math.hypot(x, y, z);
  out.x = x * strength;
  out.y = y * strength;
  out.z = z * strength;
}

/** 隊形の中で横へずれる速さの上限 (m/s) */
const YIELD_SPEED = 12;
/** 体どうしの間隔のこの倍より近づくとずれ始める。定位置の間隔 (1.7 倍) より内側にする */
const YIELD_ROOM = 1.5;

/**
 * 隊形の中のクジラは、dodge のように入り切りせず、最接近が近いほど大きい速度でずれる。
 * プレイヤーとの位置に対して連続なので、向きが震えない
 */
function makeWay(npc: Npc, { player }: Surroundings, dt: number): void {
  const { position, evade } = npc;
  const ox = position.x - player.x;
  const oy = position.y - player.y;
  const oz = position.z - player.z;
  const vx = Math.cos(player.yaw) * player.speed - Math.cos(npc.yaw) * npc.speed;
  const vy = player.climb;
  const vz = Math.sin(player.yaw) * player.speed - Math.sin(npc.yaw) * npc.speed;
  const soon = clamp((ox * vx + oy * vy + oz * vz) / Math.max(vx * vx + vy * vy + vz * vz, 1), 0, 4);
  const x = ox - vx * soon;
  const y = oy - vy * soon;
  const z = oz - vz * soon;
  const miss = Math.hypot(x, y, z);
  const gap = minimumGap(npc.individual.length, player.length);
  const near = clamp((gap * YIELD_ROOM - Math.min(miss, Math.hypot(ox, oy, oz))) / (gap * (YIELD_ROOM - 1)), 0, 1);
  const speed = (YIELD_SPEED * near) / Math.max(miss, 1);
  evade.x = approach(evade.x, x * speed, dt, 0.4);
  // 上下に大きく動くと跳ねて見えるので、前へ進む速さの半分までにする
  evade.y = approach(evade.y, clamp(y * speed, -npc.speed * 0.5, npc.speed * 0.5), dt, 0.4);
  evade.z = approach(evade.z, z * speed, dt, 0.4);
}

/** 身をかわすときに、ふだんの旋回に上乗せする速さ (rad/s) */
const STARTLE_TURN = 0.8;
/** プレイヤーと並んで泳ぐあいだの、曲がる速さ (rad/s) と速さの上限 (m/s) */
const COMPANY_TURN = 0.6;
const COMPANY_SPEED = CRUISE_SPEED + 1.5;
/** 子は体が小さいので、大人よりずっと速く曲がる (rad/s) */
const CALF_TURN = 0.9;
const urgent: Vec3 = { x: 0, y: 0, z: 0 };
const wish: Vec3 = { x: 0, y: 0, z: 0 };

type Steer = (herd: Herd, pod: Pod, npc: Npc, around: Surroundings, dt: number, floor: FloorHeight) => void;

/** 地面を越えるのに足りなければ、その速さまで素早く上げる */
function overGround(npc: Npc, climb: number, floor: FloorHeight): [number, number] {
  const { position, yaw, speed, drift, individual } = npc;
  const vx = Math.cos(yaw) * speed + drift.x;
  const vz = Math.sin(yaw) * speed + drift.z;
  const needed = climbOver(floor, position, vx, vz, floorClearance(individual.length) + COMPANY_MARGIN);
  return needed > climb ? [needed, 0.5] : [climb, 1.5];
}

/** 群れの定位置へ向かって泳ぎながら、プレイヤーとほかのクジラをよける */
const swim: Steer = (herd, pod, npc, around, dt, floor) => {
  const motion = MOTION[pod.species];
  const { length } = npc.individual;
  const { position, slot, drift } = npc;
  const accompanying = pod.company !== undefined;
  const base = Math.max(motion.speed, Math.hypot(pod.velocity.x, pod.velocity.z));
  // シャチの仲間は、シャチのプレイヤーの動きに順に遅れて続く
  const echo =
    pod.company?.strayed === 0 && pod.species === 'orca'
      ? recall(herd.trail, herd.time - ECHO_DELAY * (pod.whales.indexOf(npc) + 1))
      : undefined;
  const cos = Math.cos(pod.yaw);
  const sin = Math.sin(pod.yaw);
  const ex = pod.position.x + cos * slot.x - sin * slot.z - position.x;
  // 遅れて続く仲間は、遅れた分だけ前のプレイヤーの高さに合わせる
  const behind = echo ? around.player.y - echo.y : 0;
  const ey = pod.position.y + slot.y - behind - position.y;
  const ez = pod.position.z + sin * slot.x + cos * slot.z - position.z;
  // 定位置への引き寄せを速さの半分までに抑えると、戻るために反転することがない
  const pull = Math.min(accompanying ? 0.4 : 0.1, (motion.speed * 0.5) / Math.max(1, Math.sqrt(ex * ex + ez * ez)));
  const along = echo ? Math.hypot(pod.velocity.x, pod.velocity.z) : 0;
  const vx = (echo ? Math.cos(echo.yaw) * along : pod.velocity.x) + ex * pull;
  const vz = (echo ? Math.sin(echo.yaw) * along : pod.velocity.z) + ez * pull;

  // 身をかわすときは横滑りせず、体ごとそちらへ向いて勢いをつける
  // 並んで泳ぐ間は向きを合わせているので、かわす動きを入れると入り切りを繰り返して震える
  if (accompanying) {
    urgent.x = urgent.y = urgent.z = 0;
    makeWay(npc, around, dt);
  } else {
    dodge(urgent, npc, around);
    // 群れを抜けた瞬間に横滑りが止まらないように、残りを徐々に消す
    npc.evade.x = approach(npc.evade.x, 0, dt, 0.4);
    npc.evade.y = approach(npc.evade.y, 0, dt, 0.4);
    npc.evade.z = approach(npc.evade.z, 0, dt, 0.4);
  }
  const urgency = Math.hypot(urgent.x, urgent.y, urgent.z);
  const hard = Math.min(1, urgency / DODGE_SPEED);
  const goX = vx + urgent.x * 1.5;
  const goZ = vz + urgent.z * 1.5;
  const turn = (Math.max(turnRate(length), accompanying ? COMPANY_TURN : 0) + hard * STARTLE_TURN) * dt;
  const step = clamp(wrapAngle(Math.atan2(goZ + drift.z, goX + drift.x) - npc.yaw), -turn, turn);
  npc.yaw = wrapAngle(npc.yaw + step);
  // 生の値は定位置の近くで急に変わり、体の曲がりが 1 フレームで跳ぶ
  npc.yawRate = approach(npc.yawRate, step / dt, dt, 1);
  const cruise = clamp(Math.sqrt(vx * vx + vz * vz), motion.speed * 0.6, Math.max(motion.speed * 1.6, base * 1.2));
  const sprint = Math.min(TOP_SPEED, Math.sqrt(goX * goX + goZ * goZ));
  npc.speed = approach(npc.speed, hard > 0.1 ? Math.max(cruise, sprint) : cruise, dt, hard > 0.1 ? 0.6 : 3);

  wish.x = wish.y = wish.z = 0;
  const { player } = around;
  avoid(
    wish,
    npc,
    player.x,
    player.y,
    player.z,
    Math.cos(player.yaw) * player.speed,
    player.climb,
    Math.sin(player.yaw) * player.speed,
    minimumGap(length, player.length) + (accompanying ? 2 : 25),
  );
  for (const other of herd.pods) {
    for (const whale of other.whales) {
      if (whale === npc || (whale.behavior.kind === 'calf' && whale.behavior.mother === npc)) continue;
      const safe = minimumGap(length, whale.individual.length) * 1.25 + 2;
      const p = whale.position;
      if (Math.abs(p.x - position.x) > safe + 150 || Math.abs(p.z - position.z) > safe + 150) continue;
      avoid(wish, npc, p.x, p.y, p.z, Math.cos(whale.yaw) * whale.speed, 0, Math.sin(whale.yaw) * whale.speed, safe);
    }
  }
  // 前進より横滑りが目立たない大きさに抑える。よけきれない分は separate が押し戻す
  const strongest = npc.speed * 0.5;
  const size = Math.sqrt(wish.x * wish.x + wish.y * wish.y + wish.z * wish.z);
  const scale = size > strongest ? strongest / size : 1;
  drift.x = approach(drift.x, wish.x * scale, dt, 1.5);
  drift.y = approach(drift.y, wish.y * scale, dt, 1.5);
  drift.z = approach(drift.z, wish.z * scale, dt, 1.5);

  const hurry = isHurrying(pod, around);
  const limit = hurry ? HURRY_CLIMB : npc.speed * 0.6;
  let climb = clamp((echo?.climb ?? 0) + ey * (hurry ? 1 : 0.15) + drift.y + urgent.y, -limit, limit);
  let tau = 1.5;
  if (accompanying) [climb, tau] = overGround(npc, climb, floor);
  npc.climb = approach(npc.climb, climb, dt, tau);
  const pitch = echo ? echo.pitch : clamp(Math.atan2(npc.climb, npc.speed), -0.5, 0.5);
  npc.pitch = approach(npc.pitch, pitch, dt, echo ? 0.3 : 2);
  const roll = echo ? echo.roll : clamp(npc.yawRate * (2 - hard), -0.5, 0.5);
  npc.roll = approach(npc.roll, roll, dt, echo ? 0.3 : 1);
  position.x += (Math.cos(npc.yaw) * npc.speed + drift.x + npc.evade.x) * dt;
  position.y += (npc.climb + npc.evade.y) * dt;
  position.z += (Math.sin(npc.yaw) * npc.speed + drift.z + npc.evade.z) * dt;
  position.y = clamp(position.y, lowestAt(floor, position.x, position.z, length), CEILING - 1);

  const effort = npc.speed / motion.speed;
  npc.swimPhase += (0.5 + 0.7 * effort + 2 * hard) * dt;
  npc.swimStrength = approach(npc.swimStrength, 0.8 + 0.2 * effort + 0.5 * hard, dt, 0.3);
};

/** 母親の少し後ろの横 */
function besideMother(out: Vec3, mother: Npc, length: number, side: number): Vec3 {
  const gap = minimumGap(length, mother.individual.length);
  const cos = Math.cos(mother.yaw);
  const sin = Math.sin(mother.yaw);
  out.x = mother.position.x - cos * gap * 0.35 - sin * gap * 1.1 * side;
  out.y = mother.position.y + gap * 0.15;
  out.z = mother.position.z - sin * gap * 0.35 + cos * gap * 1.1 * side;
  return out;
}

const goal: Vec3 = { x: 0, y: 0, z: 0 };

/** 母親に寄り添い、ときどき周りを回って遊ぶ */
const follow: Steer = (herd, pod, npc, around, dt, floor) => {
  if (npc.behavior.kind !== 'calf') return;
  const { behavior, position, drift } = npc;
  const { mother, side } = behavior;
  const { length } = npc.individual;
  if (herd.time >= behavior.until) {
    behavior.playing = !behavior.playing;
    behavior.until = herd.time + (behavior.playing ? 8 + herd.random() * 6 : 25 + herd.random() * 35);
  }
  if (behavior.playing) {
    const radius = minimumGap(length, mother.individual.length) * 3;
    const angle = herd.time * 0.5 * side + npc.id;
    goal.x = mother.position.x + Math.cos(angle) * radius;
    goal.y = mother.position.y + Math.sin(angle * 1.7) * radius * 0.4;
    goal.z = mother.position.z + Math.sin(angle) * radius;
  } else {
    besideMother(goal, mother, length, side);
  }
  let vx = (goal.x - position.x) * 0.5;
  let vz = (goal.z - position.z) * 0.5;
  const catchUp = 4 + mother.speed * 0.8;
  const reach = Math.hypot(vx, vz);
  if (reach > catchUp) {
    vx *= catchUp / reach;
    vz *= catchUp / reach;
  }
  vx += Math.cos(mother.yaw) * mother.speed + mother.drift.x;
  vz += Math.sin(mother.yaw) * mother.speed + mother.drift.z;

  if (pod.company) urgent.x = urgent.y = urgent.z = 0;
  else dodge(urgent, npc, around);
  vx += urgent.x;
  vz += urgent.z;
  const turn = CALF_TURN * dt;
  const step = clamp(wrapAngle(Math.atan2(vz, vx) - npc.yaw), -turn, turn);
  npc.yaw = wrapAngle(npc.yaw + step);
  npc.yawRate = approach(npc.yawRate, step / dt, dt, 1);
  npc.speed = approach(npc.speed, Math.min(TOP_SPEED, Math.hypot(vx, vz)), dt, 0.8);
  drift.x = drift.y = drift.z = 0;
  const limit = Math.min(5, npc.speed * 0.6);
  let climb = clamp((goal.y - position.y) * 0.5 + mother.climb + urgent.y, -limit, limit);
  let tau = 0.8;
  if (pod.company) [climb, tau] = overGround(npc, climb, floor);
  npc.climb = approach(npc.climb, climb, dt, tau);
  npc.pitch = approach(npc.pitch, clamp(Math.atan2(npc.climb, npc.speed), -0.6, 0.6), dt, 1);
  npc.roll = approach(npc.roll, clamp(npc.yawRate * (behavior.playing ? 1.5 : 0.5), -1, 1), dt, 0.6);
  position.x += Math.cos(npc.yaw) * npc.speed * dt;
  position.y += npc.climb * dt;
  position.z += Math.sin(npc.yaw) * npc.speed * dt;
  position.y = clamp(position.y, lowestAt(floor, position.x, position.z, length), CEILING - 1);
  npc.swimPhase += (1.2 + npc.speed * 0.08) * dt;
  npc.swimStrength = 1;
};

const STEER: Record<Behavior['kind'], Steer> = {
  swim,
  calf: follow,
  leap: (_herd, _pod, npc, _around, dt) => stepLeap(npc, dt),
  sleeper: () => {},
  depart: (_herd, pod, npc, around, dt, floor) => {
    const { position, individual } = npc;
    if (stepDepart(npc, MOTION[pod.species].speed, floor, floorClearance(individual.length), dt)) npc.behavior = { kind: 'swim' };
    Object.assign(pod.position, position);
    pod.yaw = pod.course = npc.yaw;
    pod.altitude = position.y;
    pod.offset = position.y - around.player.y;
  },
};

/** 重なった分だけ押し戻す。床や天井の際では上下に押しても戻されるので、水平に押す */
function push(
  npc: Npc,
  x: number,
  y: number,
  z: number,
  gap: number,
  share: number,
  floor: FloorHeight,
  limit = Infinity,
) {
  const { position } = npc;
  // 潜っているクジラを床へ持ち上げると、跳ね上がって見える
  const diving = npc.behavior.kind === 'leap';
  let ox = position.x - x;
  let oy = position.y - y;
  let oz = position.z - z;
  const distance = Math.hypot(ox, oy, oz);
  if (distance >= gap) return;
  // 海の中で眠っていた仲間は床の高さより下にいる。床へ持ち上げると跳ね上がる
  const sunk = npc.behavior.kind === 'sleeper' || npc.behavior.kind === 'depart';
  const lowest = diving
    ? -Infinity
    : Math.min(lowestAt(floor, position.x, position.z, npc.individual.length), sunk ? position.y : Infinity);
  if ((oy < 0 && position.y - lowest < 1) || (oy > 0 && position.y > CEILING - 2)) oy = 0;
  // 上下へは少しずつ押す。大きく押すと、真下や真上へ跳ねて見える
  else if (ox !== 0 || oz !== 0) oy *= 0.3;
  let norm = Math.hypot(ox, oy, oz);
  if (norm < 1e-3) {
    ox = -Math.sin(npc.yaw);
    oz = Math.cos(npc.yaw);
    norm = 1;
  }
  const amount = Math.min(limit, (gap - distance) * share) / norm;
  position.x += ox * amount;
  position.y += oy * amount;
  position.z += oz * amount;
  position.y = clamp(position.y, diving ? -Infinity : lowest, CEILING - 1);
}

/** クジラの体をすり抜けないように、重なりの残りだけプレイヤーを外へ出す量を足す */
function blockPlayer(nudge: Vec3, whale: Vec3, player: Vec3, gap: number) {
  const x = player.x + nudge.x - whale.x;
  const y = player.y + nudge.y - whale.y;
  const z = player.z + nudge.z - whale.z;
  const distance = Math.hypot(x, y, z);
  if (distance >= gap || distance < 1e-3) return;
  const amount = (gap - distance) / distance;
  nudge.x += x * amount;
  nudge.y += y * amount;
  nudge.z += z * amount;
}

/** よけきれなかったときに体が重ならないようにする。重なりが無くなった回で打ち切る */
function separate(herd: Herd, around: Surroundings, dt: number, floor: FloorHeight): void {
  const { player } = around;
  herd.nudge.x = herd.nudge.y = herd.nudge.z = 0;
  for (let pass = 0; pass < 5; pass++) {
    let overlapped = false;
    for (let i = 0; i < herd.pods.length; i++) {
      for (let j = 0; j < herd.pods[i].whales.length; j++) {
        const a = herd.pods[i].whales[j];
        for (let k = i; k < herd.pods.length; k++) {
          const others = herd.pods[k].whales;
          for (let l = k === i ? j + 1 : 0; l < others.length; l++) {
            const b = others[l];
            const gap = minimumGap(a.individual.length, b.individual.length);
            // 離れた組では push を呼ばない。呼ぶと引数の小数のぶんだけ毎フレーム確保が増える
            if (!closerThan(a.position, b.position, gap)) continue;
            overlapped = true;
            push(a, b.position.x, b.position.y, b.position.z, gap, 0.5, floor);
            push(b, a.position.x, a.position.y, a.position.z, gap, 1, floor);
          }
        }
        const gap = minimumGap(a.individual.length, player.length);
        if (pass > 0 || !closerThan(a.position, player, gap)) continue;
        push(a, player.x, player.y, player.z, gap, 1, floor, SHOVE_SPEED * dt);
        blockPlayer(herd.nudge, a.position, player, gap);
      }
    }
    if (!overlapped) return;
  }
}

function closerThan(a: Vec3, b: Vec3, gap: number) {
  const x = a.x - b.x;
  const y = a.y - b.y;
  const z = a.z - b.z;
  return x * x + y * y + z * z < gap * gap;
}

function fadeAndRemove(herd: Herd, around: Surroundings, dt: number): void {
  for (let i = herd.pods.length - 1; i >= 0; i--) {
    const pod = herd.pods[i];
    const { x, y, z } = pod.position;
    const { player } = around;
    if (Math.hypot(x - player.x, y - player.y, z - player.z) > DESPAWN_DISTANCE) pod.leaving = true;
    let visible = false;
    let gone = true;
    for (const whale of pod.whales) {
      whale.opacity = clamp(whale.opacity + (pod.leaving ? -dt : dt) / FADE_SECONDS, 0, 1);
      const p = whale.position;
      visible ||= isInView(around, p.x, p.y, p.z);
      gone &&= whale.opacity === 0;
    }
    if (pod.leaving && (!visible || gone)) herd.pods.splice(i, 1);
  }
}

const meeting = { x: 0, y: 0, z: 0 };

function horizontalDistance(pod: Pod, { player }: Surroundings) {
  return Math.hypot(pod.position.x - player.x, pod.position.z - player.z);
}

const isHurrying = (pod: Pod, around: Surroundings) =>
  pod.visiting && horizontalDistance(pod, around) > HURRY_DISTANCE;

/** いまの速さと曲がり方を続けたときの、seconds 秒後のプレイヤーの位置。高さの変化は 60 秒ぶんまで */
function predictPlayer({ player }: Surroundings, seconds: number) {
  const { x, z, yaw, speed, turn } = player;
  meeting.y = clamp(player.y + player.climb * Math.min(seconds, 60), 0, CEILING - CEILING_MARGIN);
  if (Math.abs(turn) < 1e-4) {
    meeting.x = x + Math.cos(yaw) * speed * seconds;
    meeting.z = z + Math.sin(yaw) * speed * seconds;
  } else {
    const radius = speed / turn;
    meeting.x = x + radius * (Math.sin(yaw + turn * seconds) - Math.sin(yaw));
    meeting.z = z - radius * (Math.cos(yaw + turn * seconds) - Math.cos(yaw));
  }
  return meeting;
}

/** 群れがプレイヤーより先か同時に着ける、進路上の最初の点。VISITOR_PATIENCE 秒以内になければ false */
function findMeeting(pod: Pod, around: Surroundings): boolean {
  const { speed } = MOTION[pod.species];
  for (let seconds = 5; seconds <= VISITOR_PATIENCE; seconds += 5) {
    const at = predictPlayer(around, seconds);
    const dx = at.x - pod.position.x;
    const dz = at.z - pod.position.z;
    const dy = Math.abs(at.y - pod.position.y);
    if (dy <= speed * 0.3 * seconds + ENCOUNTER_DISTANCE / 2 && dx * dx + dz * dz <= (speed * seconds + ENCOUNTER_DISTANCE / 2) ** 2) return true;
  }
  return false;
}

/**
 * 会いに向かう群れを 1 つ選び、meeting に行き先を入れる。向かわせられる群れがなければ新しく出し、
 * 空きがなければ遠い群れを、視界の外のものから消す
 */
function chooseVisitor(herd: Herd, around: Surroundings, floor: FloorHeight): Pod | undefined {
  const current = herd.pods.find((pod) => pod.visiting);
  if (current) {
    if (!current.leaving && findMeeting(current, around)) return current;
    current.visiting = false;
  }
  for (const pod of herd.pods) {
    if (pod.leaving) continue;
    if (!findMeeting(pod, around)) continue;
    pod.visiting = true;
    return pod;
  }
  const count = herd.pods.length;
  spawn(herd, around, floor, 'visitor');
  if (herd.pods.length > count) {
    return findMeeting(herd.pods[count], around) ? herd.pods[count] : undefined;
  }
  if (countOf(herd) >= MAX_WHALES - MIN_ROOM && !herd.pods.some((pod) => pod.leaving)) {
    let retired: Pod | undefined;
    let best = 0;
    for (const pod of herd.pods) {
      const distance = horizontalDistance(pod, around);
      if (distance <= RETIRE_DISTANCE) continue;
      const { x, y, z } = pod.position;
      const score = distance + (isInView(around, x, y, z) ? 0 : DESPAWN_DISTANCE);
      if (score > best) [retired, best] = [pod, score];
    }
    if (retired) retired.leaving = true;
  }
  return undefined;
}

/** しばらくクジラが近くに来ていなければ、群れの 1 つをプレイヤーの進む先へ向かわせる */
function arrangeEncounter(herd: Herd, around: Surroundings, floor: FloorHeight): void {
  const { player } = around;
  for (const pod of herd.pods) {
    const { x, y, z } = pod.position;
    if (Math.hypot(x - player.x, y - player.y, z - player.z) > ENCOUNTER_DISTANCE) continue;
    herd.lastEncounter = herd.time;
    for (const other of herd.pods) other.visiting = false;
    return;
  }
  if (herd.time - herd.lastEncounter < LONELY_SECONDS) return;
  const visitor = chooseVisitor(herd, around, floor);
  if (!visitor) return;
  const { x, z } = visitor.position;
  visitor.course = Math.atan2(meeting.z - z, meeting.x - x);
  visitor.offset = 0;
  visitor.altitude = meeting.y;
}

export function stepHerd(herd: Herd, around: Surroundings, dt: number, floor: FloorHeight): void {
  if (dt <= 0) return;
  if (herd.time === 0) {
    for (let attempt = 0; attempt < 40; attempt++) spawn(herd, around, floor, 'initial');
  }
  herd.time += dt;
  if (herd.time >= herd.nextSpawn) {
    herd.nextSpawn = herd.time + (countOf(herd) < MAX_WHALES * 0.7 ? 0.25 : 3);
    spawn(herd, around, floor, 'passing');
  }
  stepCompany(herd, around, dt);
  arrangeEncounter(herd, around, floor);
  for (const pod of herd.pods) steerPod(herd, pod, around, dt, floor);
  for (const pod of herd.pods) {
    for (const npc of pod.whales) {
      if (herd.seabed && mayLeap(pod, npc) && leapDue(npc, herd.time, dt, around.player, herd.seabed)) {
        npc.behavior = { kind: 'leap', phase: 'dive', vy: 0, time: 0 };
      }
      STEER[npc.behavior.kind](herd, pod, npc, around, dt, floor);
    }
  }
  separate(herd, around, dt, floor);
  easeNudge(herd, around, dt);
  for (const pod of herd.pods) stepSpouts(herd.spouts, pod.whales, herd.time, herd.random);
  fadeAndRemove(herd, around, dt);
}
