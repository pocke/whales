import { individualOf, type Individual } from '../whale/individual';
import { SPECIES } from '../whale/species';
import { AIM_HEIGHT, cameraScaleFor, DEFAULT_DISTANCE, ELEVATION } from './camera';
import type { FloorHeight, Vec3 } from './flight';
import { addPod, createPod, cruiseOf, floorClearance, freeSlot, isHidden, type Herd, type Npc, type Surroundings } from './herd';
import { stepDepart, type DepartBehavior } from './herdDepart';
import { approach, clamp, smoothstep, wrapAngle } from './math';
import { COMPANIONS, restingPose, SLEEP_SECONDS, type Sleep, type Sleeper } from './sleep';
import { ORBIT_SPEED, WAKE_LOOK_SECONDS, WAKE_RISE, WAKE_RISE_TAU } from './sleepCamera';

/** この体長の何倍かより近くにいる同じ種の仲間も、一緒に眠る */
const NEARBY = 8;
/** 呼んだ仲間が現れる間隔 (秒) と、現れる場所を探すのをあきらめる時刻 */
const STAGGER = 0.7;
const GIVE_UP = 10;
const RETRY = 0.5;
const TURN_RATE = 1.2;
/** 向きを変えきれない間に、道を進む速さの割合 */
const TURNING_PACE = 0.33;
/** 定位置へ着くまでの秒数の下限と上限。道のりを PACE (m/s) で割って、この間に収める */
const DURATION: [number, number] = [5, 9];
const PACE = 11;
/** 現れる瞬間に泳いでいる速さの上限 (m/s) */
const ENTRY_SPEED = 20;
/** 起き始める前に着いておく余裕 (秒) */
const SPARE = 0.3;
const REST_SECONDS = 2;
const SAMPLES = 40;

/** プレイヤーから見たずれで持つ道。プレイヤーが漂ったり浮いたりしても、そのまま付いていく */
interface Path {
  points: Vec3[];
  /** 始点から各点までの道のり */
  along: number[];
  duration: number;
  speed: number;
  /** 道の中ほどで外へ膨らむ量 */
  bulge: Vec3;
}

interface Member {
  individual: Individual;
  sleeper: Sleeper;
  /** 眠り始めから現れるまでの秒数 */
  delay: number;
  npc?: Npc;
  path?: Path;
  /** 道を泳ぎ始めてからの秒数 */
  time: number;
  /** 地面と水面をよけて、道から上下にずれている量 */
  lift: number;
  /** 次に現れる場所を探す時刻 */
  retryAt: number;
  /** 次は高さをずらして探す */
  raised?: boolean;
}

interface Session {
  time: number;
  members: Member[];
  /** 最初の仲間が来る向き。後の仲間も近い向きから来る */
  bearing: number | null;
  released: boolean;
  /** 起こされた後は仲間が着くのを待つので、着く時刻で道を選ばない */
  roused: boolean;
}

const sessions = new WeakMap<Map<Individual, Sleeper>, Session>();

const add = (a: Vec3, b: Vec3, scale = 1): Vec3 => ({ x: a.x + b.x * scale, y: a.y + b.y * scale, z: a.z + b.z * scale });
const between = (a: Vec3, b: Vec3) => add(b, a, -1);
const size = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => add({ x: 0, y: 0, z: 0 }, a, 1 / (size(a) || 1));

function bezier(from: Vec3, heading: Vec3, to: Vec3, forward: Vec3, speed: number): Path {
  const span = size(between(from, to));
  const duration = clamp(span / PACE, ...DURATION);
  const first = add(from, heading, Math.max(span / 3, (speed * duration) / 4));
  const second = add(to, forward, -span / 3);
  const points: Vec3[] = [];
  const along: number[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const t = i / SAMPLES;
    const u = 1 - t;
    const weights = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    const point = [from, first, second, to].reduce((sum, p, k) => add(sum, p, weights[k]!), { x: 0, y: 0, z: 0 });
    along.push(i === 0 ? 0 : along[i - 1]! + size(between(points[i - 1]!, point)));
    points.push(point);
  }
  return { points, along, duration, speed, bulge: { x: 0, y: 0, z: 0 } };
}

/** time 秒後の道の上の点。初めの速さは path.speed で、着くときに 0 になる */
function pointAt({ points, along, duration, speed, bulge }: Path, time: number): Vec3 {
  const t = clamp(time / duration, 0, 1);
  const length = along[SAMPLES]!;
  const start = Math.min(speed * duration, 3 * length);
  const distance = start * t * (1 - t) * (1 - t) + length * t * t * (3 - 2 * t);
  let i = 1;
  while (i < SAMPLES && along[i]! < distance) i++;
  const share = clamp((distance - along[i - 1]!) / (along[i]! - along[i - 1]! || 1), 0, 1);
  const on = add(points[i - 1]!, between(points[i - 1]!, points[i]!), share);
  return add(on, bulge, Math.sin(Math.PI * t) ** 2);
}

const forwardOf = ({ player }: Surroundings): Vec3 => ({ x: Math.cos(player.yaw), y: 0, z: Math.sin(player.yaw) });

function placeOf(around: Surroundings, species: Individual['species'], length: number, slot: number): Vec3 {
  const pose = restingPose(species, slot, 0);
  const { x, z } = forwardOf(around);
  return {
    x: (x * pose.forward - z * pose.right) * length,
    y: pose.up * length,
    z: (z * pose.forward + x * pose.right) * length,
  };
}

// マッコウクジラは縦になって眠るので、体長の半分が中心より上に出る
const highestUnder = (length: number, around: Surroundings) =>
  -length * (around.player.species === 'sperm' ? 0.55 : 0.3);

/** 地面と水面に体が出ないように、y を収める */
function withinWater(y: number, ground: number, length: number, around: Surroundings): number {
  if (around.player.y >= 0) return Math.max(y, Math.max(ground, 0) + length * 0.6);
  const highest = highestUnder(length, around);
  const lowest = ground + length * 0.5;
  if (lowest < highest) return clamp(y, lowest, highest);
  return ground < 0 ? ground / 2 : Math.max(y, ground + length * 0.6);
}

/** 画面の外から来る仲間が、地面や水面をよけきれる点か */
function roomAt(point: Vec3, length: number, around: Surroundings, floor: FloorHeight): boolean {
  const ground = floor(point.x, point.z);
  if (around.player.y < 0 && ground + length * 0.5 >= highestUnder(length, around)) return false;
  return Math.abs(withinWater(point.y, ground, length, around) - point.y) <= length * 0.5;
}

/** 点から、原点と end を結ぶ線分までの距離 */
function fromSegment(point: Vec3, end: Vec3): number {
  const share = clamp((point.x * end.x + point.y * end.y + point.z * end.z) / (size(end) ** 2 || 1), 0, 1);
  return size(add(point, end, -share));
}

/** 眠っている time 秒の間に回って離れた後の、プレイヤーから見たカメラの位置 */
function cameraAfter(camera: Vec3, time: number): Vec3 {
  const cos = Math.cos(ORBIT_SPEED * time);
  const sin = Math.sin(ORBIT_SPEED * time);
  const pull = 1 + Math.min(1, time / 4) / 3;
  return { x: (camera.x * cos - camera.z * sin) * pull, y: camera.y * pull, z: (camera.x * sin + camera.z * cos) * pull };
}

/** 道の上の time 秒後の体軸の、尾と頭 */
function axisAt(path: Path, time: number, length: number, forward: Vec3): [Vec3, Vec3] {
  const point = pointAt(path, time);
  // 着いた後は道が止まるので、プレイヤーの向きとみなす
  const moving = between(point, pointAt(path, time + 0.25));
  const half = add({ x: 0, y: 0, z: 0 }, size(moving) > 0.5 ? unit(moving) : forward, length / 2);
  return [add(point, half, -1), add(point, half)];
}

/** 2 本の線分の間の距離を、片方を刻んで調べる */
function betweenAxes([a, b]: [Vec3, Vec3], [c, d]: [Vec3, Vec3]): number {
  let nearest = Infinity;
  for (let i = 0; i <= 8; i++) {
    const point = between(c, add(a, between(a, b), i / 8));
    nearest = Math.min(nearest, fromSegment(point, between(c, d)));
  }
  return nearest;
}

/** 道の余裕。1 以上なら、プレイヤーにもほかの仲間にもカメラの手前にもぶつからない */
function marginOf(session: Session, member: Member, path: Path, around: Surroundings, length: number): number {
  const camera = between(around.player, around.view);
  const forward = forwardOf(around);
  const half = add({ x: 0, y: 0, z: 0 }, forward, around.player.length / 2);
  const player: [Vec3, Vec3] = [add({ x: 0, y: 0, z: 0 }, half, -1), half];
  let margin = Infinity;
  for (let time = 0.5; time <= path.duration; time += 0.25) {
    const point = pointAt(path, time);
    const axis = axisAt(path, time, length, forward);
    margin = Math.min(margin, size(point) / (length * 0.9), betweenAxes(axis, player) / (length * 0.3));
    // 定位置はいつかカメラの手前に来るので、着く間際は見ない
    if (time < path.duration * 0.75) margin = Math.min(margin, fromSegment(point, cameraAfter(camera, time)) / (length * 0.8));
    for (const other of session.members) {
      if (other === member || !other.path) continue;
      const theirs = axisAt(other.path, other.time + time, other.individual.length, forward);
      margin = Math.min(
        margin,
        size(between(pointAt(other.path, other.time + time), point)) / (length * 0.9),
        betweenAxes(axis, theirs) / (length * 0.3),
      );
    }
  }
  return margin;
}

const bulges = (path: Path, length: number): Vec3[] => {
  const across = unit(between(path.points[0]!, path.points[SAMPLES]!));
  const side = { x: -across.z * length * 2, y: 0, z: across.x * length * 2 };
  return [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: length * 1.6, z: 0 },
    { x: 0, y: -length * 1.6, z: 0 },
    side,
    add({ x: 0, y: 0, z: 0 }, side, -1),
    { x: 0, y: length * 3, z: 0 },
  ];
};

/** 体が道の向きに追いつけず、尾を先にして滑るように見える秒数。体は TURN_RATE より速く回れない */
function slideSeconds(path: Path, facing: number | null = null): number {
  const STEP_SECONDS = 0.1;
  let yaw = facing;
  let slid = 0;
  for (let time = 0; time < path.duration; time += STEP_SECONDS) {
    const step = between(pointAt(path, time), pointAt(path, time + STEP_SECONDS));
    const heading = Math.atan2(step.z, step.x);
    yaw ??= heading;
    yaw += clamp(wrapAngle(heading - yaw), -TURN_RATE * STEP_SECONDS, TURN_RATE * STEP_SECONDS);
    if (Math.hypot(step.x, step.z) > 5 * STEP_SECONDS && Math.abs(wrapAngle(heading - yaw)) > 1) slid += STEP_SECONDS;
  }
  return slid;
}

/** 現れた瞬間に画面に入らず、何にもぶつからずに来られる道 */
function findPath(session: Session, member: Member, around: Surroundings, floor: FloorHeight): Path | undefined {
  const rises = member.raised ? [1.6, -1.6] : [0];
  const { player, view } = around;
  const { length, species } = member.individual;
  const forward = forwardOf(around);
  const goal = placeOf(around, species, length, member.sleeper.slot);
  const near = Math.max(size(between(player, view)) * 1.4, length * 4);
  const left = session.roused ? Infinity : SLEEP_SECONDS - SPARE - session.time;
  let best: Path | undefined;
  let lowest = Infinity;
  let bearing = 0;
  for (const radius of [1, 1.3, 1.7, 2.2]) {
    // 前から来る道は折り返すので、後ろや横がどれも使えないときだけ選ぶ
    for (const turn of [1.2, 1.6, 2, 2.4, 2.8, Math.PI, -2.8, -2.4, -2, -1.6, -1.2, 0, 0.4, -0.4, 0.8, -0.8]) {
      const score =
        radius +
        (session.bearing === null ? 0 : Math.abs(wrapAngle(turn - session.bearing))) +
        (Math.abs(turn) < 1 ? 10 : 0);
      if (score >= lowest) continue;
      const angle = player.yaw + turn;
      for (const rise of rises) {
        const offset = { x: Math.cos(angle) * near * radius, y: rise * length, z: Math.sin(angle) * near * radius };
        const world = add(player, offset);
        offset.y = withinWater(world.y, floor(world.x, world.z), length, around) - player.y;
        const start = add(player, offset);
        if (!isHidden(around, start, length * 0.6 + 4) || !roomAt(start, length, around, floor)) continue;
        const toward = unit(between(offset, goal));
        const path = bezier(offset, unit(add(toward, forward, 0.8)), goal, forward, 0);
        path.speed = Math.min(ENTRY_SPEED, (1.5 * path.along[SAMPLES]!) / path.duration);
        if (Math.abs(turn) < 1 && slideSeconds(path) > 0.25) continue;
        const first = between(offset, pointAt(path, 0.3));
        if (secondsLeft(path, 0, Math.atan2(first.z, first.x)) > left) continue;
        if (marginOf(session, member, path, around, length) < 1) continue;
        let roomy = true;
        for (let time = 1; time < path.duration && roomy; time += 1) {
          roomy = roomAt(add(player, pointAt(path, time)), length, around, floor);
        }
        if (!roomy) continue;
        [best, lowest, bearing] = [path, score, turn];
        break;
      }
    }
  }
  if (best) session.bearing ??= bearing;
  return best;
}

/** 定位置の番号を、道のりの合計が短くなるように配る。道が交差しにくい */
function assignSlots(whales: Npc[], around: Surroundings): number[] {
  const apart = (npc: Npc, slot: number) =>
    size(between(add(around.player, placeOf(around, npc.individual.species, npc.individual.length, slot)), npc.position));
  let best: number[] = [];
  let shortest = Infinity;
  const search = (chosen: number[], total: number) => {
    if (chosen.length === whales.length) {
      if (total < shortest) [best, shortest] = [chosen, total];
      return;
    }
    for (let slot = 1; slot <= whales.length; slot++) {
      if (!chosen.includes(slot)) search([...chosen, slot], total + apart(whales[chosen.length]!, slot));
    }
  };
  search([], 0);
  return best;
}

/** 近くにいた仲間の、定位置までの道。まっすぐでぶつかるなら膨らませる */
function approachPath(session: Session, member: Member, around: Surroundings): Path {
  const { player } = around;
  const npc = member.npc!;
  const { length, species } = npc.individual;
  const goal = placeOf(around, species, length, member.sleeper.slot);
  const from = between(player, npc.position);
  const moving = {
    x: Math.cos(npc.yaw) * npc.speed - Math.cos(player.yaw) * player.speed,
    y: npc.climb,
    z: Math.sin(npc.yaw) * npc.speed - Math.sin(player.yaw) * player.speed,
  };
  const speed = Math.min(ENTRY_SPEED, size(moving));
  const heading = speed > 0.5 ? unit(moving) : unit(between(from, goal));
  const direct = bezier(from, heading, goal, forwardOf(around), speed);
  let best = direct;
  let highest = -Infinity;
  for (const stretch of [1, 1.3]) {
    for (const bulge of bulges(direct, length)) {
      const path = { ...direct, duration: direct.duration * stretch, bulge };
      const margin = marginOf(session, member, path, around, length);
      const slid = slideSeconds(path, npc.yaw);
      if (margin >= 1 && slid <= 0.2) return path;
      const score = Math.min(margin, 1) * 10 - slid;
      if (score > highest) [best, highest] = [path, score];
    }
  }
  return best;
}

function begin(sleep: Sleep, herd: Herd, around: Surroundings, player: Individual): Session {
  const { x, z } = around.player;
  const distance = ({ position }: Npc) => Math.hypot(position.x - x, position.z - z);
  const near = herd.pods
    .flatMap((pod) => pod.whales)
    // 子は母親に付いて泳ぐので、定位置を配らない。大人の定位置は子の体には狭い
    .filter((npc) => npc.behavior.kind !== 'calf')
    .filter((npc) => npc.individual.species === player.species && distance(npc) < player.length * NEARBY)
    .sort((a, b) => distance(a) - distance(b));
  const slots = COMPANIONS[player.species];
  const assigned = assignSlots(near.slice(0, slots), around);
  const members: Member[] = near.map((npc, i) => {
    npc.behavior = { kind: 'sleeper' };
    const sleeper = { slot: assigned[i] ?? 0, rest: 0 };
    return { individual: npc.individual, sleeper, delay: 0, npc, time: 0, lift: 0, retryAt: 0 };
  });
  for (let slot = near.length + 1; slot <= slots; slot++) {
    const individual = individualOf(player.species, Math.floor(herd.random() * 2 ** 31));
    const delay = (slot - near.length - 1) * STAGGER;
    members.push({ individual, sleeper: { slot, rest: 0 }, delay, time: 0, lift: 0, retryAt: delay });
  }
  sleep.company = new Map(members.map((m) => [m.individual, m.sleeper]));
  const session = { time: 0, members, bearing: null, released: false, roused: false };
  for (const member of members) {
    if (member.npc && member.sleeper.slot > 0) member.path = approachPath(session, member, around);
  }
  sessions.set(sleep.company, session);
  return session;
}

/** 画面の外に現れて泳ぎ始める */
function call(session: Session, member: Member, herd: Herd, around: Surroundings, floor: FloorHeight): void {
  member.retryAt = session.time + RETRY;
  if (!freeSlot(herd, around)) return;
  const path = findPath(session, member, around, floor);
  if (!path) {
    // 高さをずらすのは、同じ高さのどこからも来られないときのためのもの。1 コマで両方を調べると重いので、次のコマに回す
    member.raised = !member.raised;
    if (member.raised) member.retryAt = session.time;
    return;
  }
  const start = add(around.player, path.points[0]!);
  const heading = between(path.points[0]!, path.points[1]!);
  const npc = createPod(herd, member.individual, start, Math.atan2(heading.z, heading.x)).whales[0]!;
  npc.behavior = { kind: 'sleeper' };
  npc.speed = path.speed;
  Object.assign(member, { npc, path });
}

function swimToPlace(session: Session, member: Member, around: Surroundings, floor: FloorHeight, dt: number): void {
  const { sleeper } = member;
  const npc = member.npc!;
  const { position } = npc;
  const { length } = npc.individual;
  const { player } = around;
  if (sleeper.slot === 0) {
    npc.speed = approach(npc.speed, 0, dt, 1);
    npc.climb = approach(npc.climb, 0, dt, 1);
    position.x += Math.cos(npc.yaw) * npc.speed * dt;
    position.z += Math.sin(npc.yaw) * npc.speed * dt;
    position.y += npc.climb * dt;
    npc.pitch = approach(npc.pitch, 0, dt, 0.8);
    npc.roll = approach(npc.roll, 0, dt, 0.8);
    npc.yawRate = 0;
    sleeper.rest = Math.min(1, sleeper.rest + dt / REST_SECONDS);
    return;
  }
  const path = member.path!;
  const { along, aim: course, pace } = following(path, member.time, npc.yaw);
  member.time += dt * pace;
  const settled = smoothstep(clamp(member.time / path.duration, 0, 1));
  // 同じ周期でそろって揺れないように、定位置の番号ごとに変える
  const sway = (period: number) => Math.sin((session.time * 2 * Math.PI) / period + sleeper.slot * 2.4) * settled;
  const forward = forwardOf(around);
  const next = add(add(player, pointAt(path, member.time)), forward, sway(7 + sleeper.slot * 1.3) * 0.08 * length);
  next.y += sway(5 + sleeper.slot * 0.9) * 0.04 * length;
  const lift = withinWater(next.y, floor(next.x, next.z), length, around) - next.y;
  member.lift += clamp(lift - member.lift, -8 * dt, 8 * dt);
  next.y += member.lift;

  const moved = between(position, next);
  Object.assign(position, next);
  const speed = Math.hypot(moved.x, moved.z) / dt;
  const resting = player.yaw + Math.sin(sleeper.slot * 2.1) * 0.12 + sway(11 + sleeper.slot) * 0.04;
  const swimming = speed > 0.1 ? Math.atan2(moved.z, moved.x) : resting;
  // ずれの大きさで目指す向きを切り替えると、境目で回る向きが行き来して体がばたつく
  const aim = along ? course : resting + wrapAngle(swimming - resting) * smoothstep(clamp((speed - 1) / 3, 0, 1));
  const turn = clamp(wrapAngle(aim - npc.yaw), -TURN_RATE * dt, TURN_RATE * dt);
  npc.yaw = wrapAngle(npc.yaw + turn);
  npc.yawRate = turn / dt;
  npc.speed = speed;
  npc.climb = moved.y / dt;
  npc.pitch = approach(npc.pitch, clamp(Math.atan2(npc.climb, Math.max(speed, 3)), -0.5, 0.5), dt, 0.5);
  npc.roll = approach(npc.roll, clamp(npc.yawRate * 0.8, -0.4, 0.4), dt, 0.6);
  npc.swimPhase += (0.5 + 0.09 * speed) * dt;
  npc.swimStrength = approach(npc.swimStrength, 0.6 + 0.04 * Math.min(speed, 12), dt, 0.3);
  if (member.time > path.duration * 0.8) sleeper.rest = Math.min(1, sleeper.rest + dt / REST_SECONDS);
}

const STEP = 0.5;
const STEPS = 16;

/** 離れる向きを試しに 8 秒ぶん泳がせて、位置の列にする */
export function rehearse(npc: Npc, behavior: DepartBehavior, around: Surroundings, floor: FloorHeight): Vec3[] {
  const ghost: Npc = { ...npc, position: { ...npc.position }, behavior: { ...behavior } };
  const { length, species } = npc.individual;
  // 本番の stepHerd と同じく、海面より下は床にしない
  const surface: FloorHeight = (x, z) => Math.max(0, floor(x, z));
  return Array.from({ length: STEPS }, () => {
    stepDepart(ghost, cruiseOf(species), surface, floorClearance(length), STEP);
    return between(around.player, ghost.position);
  });
}

/** 起きてから time 秒後の、プレイヤーから見たカメラの位置。真後ろへ回りながら近づき、見下ろす高さへ上がる */
export function eyeAfterWaking(camera: Vec3, around: Surroundings, time: number): Vec3 {
  const behind = around.player.yaw + Math.PI;
  const aside = wrapAngle(Math.atan2(camera.z, camera.x) - behind) * Math.exp(-time / WAKE_LOOK_SECONDS);
  const near = 0.75 + 0.25 * Math.exp(-time / 0.6);
  const radius = Math.hypot(camera.x, camera.z) * near;
  const scale = cameraScaleFor(SPECIES[around.player.species].length);
  const top = (AIM_HEIGHT + Math.sin(ELEVATION) * DEFAULT_DISTANCE) * scale;
  // steerSleepCamera が WAKE_RISE_TAU で追う目標は、向きが戻るのと一緒に WAKE_LOOK_SECONDS で 0 へ減る
  const lag = WAKE_LOOK_SECONDS / (WAKE_LOOK_SECONDS - WAKE_RISE_TAU);
  const rise =
    ((WAKE_RISE * Math.abs(wrapAngle(Math.atan2(camera.z, camera.x) - behind))) / Math.PI) *
    lag *
    (Math.exp(-time / WAKE_LOOK_SECONDS) - Math.exp(-time / WAKE_RISE_TAU));
  const height = top + (camera.y - top) * Math.exp(-time / 0.5) + radius * Math.tan(rise);
  return { x: Math.cos(behind + aside) * radius, y: height, z: Math.sin(behind + aside) * radius };
}

/** カメラにぶつからず、手前を横切らず、ほかの仲間とも違う向き */
function chooseCourse(npc: Npc, around: Surroundings, floor: FloorHeight, taken: Vec3[][]) {
  const { player } = around;
  const { length } = npc.individual;
  const camera = between(player, around.view);
  const eyes = Array.from({ length: STEPS }, (_, i) => eyeAfterWaking(camera, around, (i + 1) * STEP));
  const lateral =
    (npc.position.z - player.z) * Math.cos(player.yaw) - (npc.position.x - player.x) * Math.sin(player.yaw);
  // 床が 0 は海面。陸が近くに無ければ、試し泳ぎで地面を調べない
  const over = between({ x: 0, y: 0, z: 0 }, npc.position);
  const nearLand = [-150, 0, 150].some((dx) => [-150, 0, 150].some((dz) => floor(over.x + dx, over.z + dz) > 0));
  const ground: FloorHeight = nearLand ? floor : () => 0;
  let best: { behavior: DepartBehavior; path: Vec3[] } | undefined;
  let highest = -Infinity;
  for (const rise of [0, -8, 12]) {
    for (const spread of [0.5, 0.9, 1.3, 1.7, 2.2, 2.7]) {
      for (const side of [-1, 1]) {
        const behavior: DepartBehavior = { kind: 'depart', course: wrapAngle(player.yaw + side * spread), rise, time: 0 };
        const path = rehearse(npc, behavior, around, ground);
        let worst = 1.2;
        let short = 0;
        path.forEach((point, i) => {
          const eye = eyes[i]!;
          let margin = Math.min(size(between(eye, point)) / (length * 2.5), fromSegment(point, eye) / length);
          for (const other of taken) margin = Math.min(margin, size(between(other[i]!, point)) / length);
          worst = Math.min(worst, margin);
          short += Math.max(0, 1.2 - margin);
        });
        const crossing = side * lateral < 0 ? 1 : 0;
        const score = worst * 10 - short * 3 - spread - crossing - Math.abs(rise) * 0.1;
        if (score > highest) [best, highest] = [{ behavior, path }, score];
      }
    }
  }
  return best!;
}

/** 一緒に眠る仲間の、最後の 1 頭が定位置に着くまでの秒数 */
export function arrivalSeconds(sleep: Sleep, species: Individual['species']): number {
  const session = sleep.company && sessions.get(sleep.company);
  // 眠り始める前は仲間がまだ決まっていないので、全員を呼ぶ場合で見積もる
  if (!session) return COMPANIONS[species] ? (COMPANIONS[species] - 1) * STAGGER + DURATION[1] : 0;
  let longest = 0;
  for (const { sleeper, npc, path, time, delay } of session.members) {
    if (sleeper.slot === 0) continue;
    if (npc) longest = Math.max(longest, secondsLeft(path!, time, npc.yaw));
    else if (session.time <= delay + GIVE_UP) longest = Math.max(longest, Math.max(0, delay - session.time) + DURATION[1]);
  }
  return longest;
}

/** 体の向きが yaw の仲間が、道の time 秒の所から泳ぎ切るまでの秒数 */
function secondsLeft(path: Path, time: number, yaw: number): number {
  const STEP_SECONDS = 0.1;
  let at = time;
  let heading = yaw;
  let seconds = 0;
  while (at < path.duration) {
    const { pace, aim } = following(path, at, heading);
    at += STEP_SECONDS * pace;
    heading += clamp(wrapAngle(aim - heading), -TURN_RATE * STEP_SECONDS, TURN_RATE * STEP_SECONDS);
    seconds += STEP_SECONDS;
  }
  return seconds;
}

/** 道の time 秒の所で目指す向きと、体の向きが yaw のときに道を進む速さの割合。急な折り返しでは体が道に追いつけないので遅らせる */
function following(path: Path, time: number, yaw: number) {
  const ahead = between(pointAt(path, time), pointAt(path, time + 0.3));
  const along = Math.hypot(ahead.x, ahead.z) > 1;
  const aim = along ? Math.atan2(ahead.z, ahead.x) : yaw;
  return { along, aim, pace: clamp(1 - (Math.abs(wrapAngle(aim - yaw)) - 0.3) / 0.7, TURNING_PACE, 1) };
}

/** 起きた仲間を 1 頭ずつの群れに分けて、それぞれの向きへ泳がせる */
function release(session: Session, herd: Herd, around: Surroundings, floor: FloorHeight): void {
  session.released = true;
  const adults = session.members.flatMap(({ npc }) => (npc?.behavior.kind === 'sleeper' ? [npc] : []));
  const taken: Vec3[][] = [];
  for (const npc of adults) {
    const { behavior, path } = chooseCourse(npc, around, floor, taken);
    taken.push(path);
    npc.behavior = behavior;
    // 眠っている間は潮を止めてあるので、起きた瞬間にそろって吹かないようにずらす
    npc.nextSpout = herd.time + 4 + 3 * taken.length;
    npc.slot = { x: 0, y: 0, z: 0 };
    let pod = herd.pods.find((p) => p.whales.includes(npc));
    if (!pod) continue;
    const calves = pod.whales.filter((w) => w.behavior.kind === 'calf' && w.behavior.mother === npc);
    if (pod.whales.length > calves.length + 1) {
      pod.whales = pod.whales.filter((w) => w !== npc && !calves.includes(w));
      pod = addPod(herd, npc);
      pod.whales.push(...calves);
    }
    // 並んで泳ぐ約束が残っていると、戻ってプレイヤーに付いてくる
    pod.company = undefined;
    pod.aloof = true;
  }
}

/**
 * 一緒に眠る仲間を、群れのシミュレーションの上で定位置へ泳がせる。足りない分は画面の外から呼ぶ。
 * stepHerd の後に呼ぶ。起き始めたら手を離すので、仲間はその場所から泳ぎ出す
 */
export function gatherSleepers(
  sleep: Sleep,
  herd: Herd,
  around: Surroundings,
  player: Individual,
  floor: FloorHeight,
  dt: number,
): void {
  if (dt <= 0) return;
  if (sleep.phase !== 'sleeping') {
    const session = sleep.company && sessions.get(sleep.company);
    if (session && !session.released) release(session, herd, around, floor);
    return;
  }
  const session = (sleep.company && sessions.get(sleep.company)) || begin(sleep, herd, around, player);
  session.time += dt;
  session.roused = sleep.roused;
  for (const member of session.members) {
    if (!member.npc) {
      if (session.time >= member.retryAt && session.time <= member.delay + GIVE_UP) call(session, member, herd, around, floor);
      continue;
    }
    const pod = herd.pods.find((p) => p.whales.includes(member.npc!));
    if (!pod) continue;
    swimToPlace(session, member, around, floor, dt);
    const npc = member.npc;
    for (const offset of [npc.drift, npc.evade]) offset.x = offset.y = offset.z = 0;
    npc.nextSpout = Math.max(npc.nextSpout, herd.time + 1);
    // 群れの中心が離れたままだと、起きた後に追いかけて急ぐことになる
    Object.assign(pod.position, npc.position);
    pod.yaw = pod.course = around.player.yaw;
    pod.altitude = npc.position.y;
  }
}
