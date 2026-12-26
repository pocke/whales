import type { FloorHeight, Vec3 } from './flight';
import { clamp, createRandom, smoothstep } from './math';

const RIVERS = 2;
/** 道筋の点の数と、点の間の弧長。頂点シェーダーにも同じ形で渡す */
export const RIVER_POINTS = 22;
export const RIVER_STEP = 20;
/** 帯の弧長の外で、道筋を残しておく長さ。魚は帯の前後にはみ出す */
const AHEAD = 40;
/** 高さを決めるときに、道筋の先の地面を見る点の数 */
const LOOK = 5;
/** 道筋が 1 区間で下る高さの上限。登りは先の地面を見て手前から上げる */
const SLOPE = 5;
/** 地面や海面から道筋までの高さ */
const CLEARANCE = 16;
/** 帯の厚みの外側にいる魚の分だけ、地面は横にも見る */
const HALF_WIDTH = 18;
/** プレイヤーからこれより遠い魚や鳥は、置き直しても見えない */
export const HIDDEN = 460;
/** 魚と鳥は、プレイヤーからこの間の距離で大きさが 0 になる */
export const FADE_FROM = 300;
export const FADE_TO = 420;
/** 出会うまでの秒数の下限と上限、2 本の川の到着をずらす秒数 */
const SOON = 20;
const LATE = 100;
const APART = 40;
/** まだ見えない川や群れを、クジラの行く先へ向け直す間隔 (秒) */
export const AIM = 1;
/** 高さの見込みに、今の上り下りが続くと数える秒数 */
const CLIMB = 30;

export interface River {
  /** 道筋の点。弧長 from から RIVER_STEP おきに並ぶ。ワールド座標 */
  path: Vec3[];
  from: number;
  /** 帯の先頭の弧長 */
  head: number;
  length: number;
  speed: number;
  /** 置き直すたびに増える */
  born: number;
  /** 次に引き直すまでの秒数 */
  aim: number;
  /** プレイヤーと出会う見込みまでの秒数と、場所 */
  due: number;
  meet: Vec3;
  /** プレイヤーの進路から見た、流れる向きと横のずれ */
  angle: number;
  aside: number;
  /** 道筋の向き。弧長 0 で flow を向き、そこから蛇行する */
  flow: number;
  bends: [number, number];
  /** path より先の点と、各点の地面の高さ */
  next: Vec3[];
  floors: number[];
  random: () => number;
}

export function createRivers(seed: number): River[] {
  return Array.from({ length: RIVERS }, (_, i) => ({
    path: [],
    from: 0,
    head: 0,
    length: 0,
    speed: 0,
    born: 0,
    aim: AIM,
    due: 0,
    meet: { x: 0, y: 0, z: 0 },
    angle: 0,
    aside: 0,
    flow: 0,
    bends: [0, 0],
    next: [],
    floors: [],
    random: createRandom((seed ^ 0x72697672) + i * 7919),
  }));
}

/** 弧長 s の道筋の点 (Catmull-Rom)。render/wildlife.ts の course と同じ式 */
export function riverPoint(river: River, s: number): Vec3 {
  const { path } = river;
  const at = clamp((s - river.from) / RIVER_STEP, 1, RIVER_POINTS - 2);
  const i = Math.min(Math.floor(at), RIVER_POINTS - 3);
  const t = at - i;
  const spline = (a: number, b: number, c: number, d: number) =>
    b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  const [a, b, c, d] = [path[i - 1], path[i], path[i + 1], path[i + 2]];
  return { x: spline(a.x, b.x, c.x, d.x), y: spline(a.y, b.y, c.y, d.y), z: spline(a.z, b.z, c.z, d.z) };
}

const yawAt = (river: River, s: number) => river.flow + river.bends[0] * Math.sin(s / 60) + river.bends[1] * Math.sin(s / 27);

/** p から、弧長 s を中点とする 1 区間を進んだ点。direction が -1 なら戻る */
function walk(river: River, p: Vec3, s: number, direction: number): Vec3 {
  const yaw = yawAt(river, s);
  return { x: p.x + Math.cos(yaw) * RIVER_STEP * direction, y: p.y, z: p.z + Math.sin(yaw) * RIVER_STEP * direction };
}

/** 点とその手前の半区間の、帯の幅の範囲でいちばん高い地面。海では海面 */
function floorAt(river: River, p: Vec3, s: number, ground: FloorHeight) {
  const yaw = yawAt(river, s);
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  let highest = 0;
  for (const back of [0, RIVER_STEP / 2]) {
    for (const side of [-HALF_WIDTH, 0, HALF_WIDTH]) {
      highest = Math.max(highest, ground(p.x - cos * back - sin * side, p.z - sin * back + cos * side));
    }
  }
  return highest;
}

/** 波打つ高さの基準に、この先の地面をよける分を足す。queue の先頭の点の高さを決める */
function height(base: number, s: number, floors: readonly number[], previous: number) {
  let y = Math.max(base + 5 * Math.sin(s / 55), previous - SLOPE);
  for (let k = 0; k <= LOOK; k++) y = Math.max(y, floors[k] + CLEARANCE - k * SLOPE);
  return y;
}

/** 道筋の先へ点を 1 つ足し、後ろの点を 1 つ捨てる */
function extend(river: River, ground: FloorHeight) {
  const { path, next, floors } = river;
  const count = RIVER_POINTS + next.length;
  const s = river.from + count * RIVER_STEP;
  const added = walk(river, next[next.length - 1], s - RIVER_STEP / 2, 1);
  next.push(added);
  floors.push(floorAt(river, added, s, ground));
  const point = next.shift()!;
  const at = river.from + RIVER_POINTS * RIVER_STEP;
  point.y = height(river.meet.y, at, floors, path[RIVER_POINTS - 1].y);
  floors.shift();
  path.shift();
  path.push(point);
  river.from += RIVER_STEP;
}

/**
 * 弧長 0 が meet を通り、wait 秒後にそこへ帯の中ほどが来るように道筋を引く
 */
function lay(river: River, meet: Vec3, flow: number, wait: number, ground: FloorHeight) {
  river.flow = flow;
  river.meet = meet;
  river.due = wait;
  river.born++;
  const middle = -river.speed * wait;
  river.head = middle + river.length / 2;
  river.from = Math.floor((river.head - river.length - AHEAD) / RIVER_STEP) * RIVER_STEP;

  // meet から道筋の始まりまで戻ってから、先へ引き直す
  let p = meet;
  let s = 0;
  while (s > river.from) {
    p = walk(river, p, s - RIVER_STEP / 2, -1);
    s -= RIVER_STEP;
  }
  while (s < river.from) {
    p = walk(river, p, s + RIVER_STEP / 2, 1);
    s += RIVER_STEP;
  }
  const points = [p];
  for (let i = 1; i < RIVER_POINTS + LOOK; i++) points.push(walk(river, points[i - 1], river.from + (i - 0.5) * RIVER_STEP, 1));
  const floors = points.map((q, i) => floorAt(river, q, river.from + i * RIVER_STEP, ground));
  let previous = -Infinity;
  for (let i = 0; i < RIVER_POINTS; i++) {
    previous = points[i].y = height(meet.y, river.from + i * RIVER_STEP, floors.slice(i), previous);
  }
  river.path = points.slice(0, RIVER_POINTS);
  river.next = points.slice(RIVER_POINTS);
  river.floors = floors.slice(RIVER_POINTS);
}

const hidden = (river: River, player: Vec3) => {
  for (let s = river.head + RIVER_STEP; s > river.head - river.length - RIVER_STEP; s -= RIVER_STEP) {
    const p = riverPoint(river, s);
    if (Math.hypot(p.x - player.x, p.y - player.y, p.z - player.z) < HIDDEN) return false;
  }
  return true;
};

/** wait 秒後のクジラの高さの見込み。上り下りは長く続かないので、先の分は数えない */
export const heightAt = (player: Vec3, drift: Vec3, wait: number) => Math.max(player.y + drift.y * Math.min(wait, CLIMB), 0) + 6;

/**
 * クジラが今の調子で泳げば、due 秒後に meet で出会う。
 * @param linger due を過ぎても meet の近くに相手がいる秒数
 */
export function onCourse(due: number, meet: Vec3, linger: number, player: Vec3, drift: Vec3) {
  if (due < -linger) return false;
  const wait = Math.max(due, 0);
  const miss = Math.hypot(player.x + drift.x * wait - meet.x, player.z + drift.z * wait - meet.z);
  return miss < 90 + wait && Math.abs(heightAt(player, drift, wait) - meet.y) < 50;
}

const coming = (river: River, player: Vec3, drift: Vec3) => onCourse(river.due, river.meet, river.length / river.speed / 2, player, drift);

/** wait 秒後のクジラの行く先へ引いた川が、まだどこからも見えなければそれにする */
function aimAt(river: River, player: Vec3, drift: Vec3, wait: number, ground: FloorHeight) {
  const heading = Math.atan2(drift.z, drift.x);
  const meet = {
    x: player.x + drift.x * wait - Math.sin(heading) * river.aside,
    y: heightAt(player, drift, wait),
    z: player.z + drift.z * wait + Math.cos(heading) * river.aside,
  };
  // 地面を調べるのは重いので、平らな地面で引いても見えてしまう候補は先に捨てる
  const flat = { ...river };
  lay(flat, meet, heading + river.angle, wait, () => -Infinity);
  if (!hidden(flat, player)) return false;
  const trial = { ...river };
  lay(trial, meet, heading + river.angle, wait, ground);
  if (!hidden(trial, player)) return false;
  Object.assign(river, trial);
  return true;
}

/** 行く手の遠くに、斜めに横切るか並んで流れる川を引く */
function place(river: River, player: Vec3, drift: Vec3, taken: number, ground: FloorHeight) {
  const { random } = river;
  river.speed = 7.5 + random() * 2.5;
  river.length = 220 + random() * 40;
  river.bends = [(random() < 0.5 ? -1 : 1) * (0.3 + random() * 0.2), (random() - 0.5) * 0.3];
  const speed = Math.hypot(drift.x, drift.z);
  const side = random() < 0.5 ? -1 : 1;
  // 並んで流れる川は、クジラのほうが速くないと追いつくまでが長すぎる
  const beside = random() < 0.25 && speed > 11;
  // ゆっくり泳ぐクジラには、向かってくる流れのほうが早く届く
  river.angle = side * (beside ? random() * 0.2 : (speed < 10 ? 1.7 : 0.8) + random() * 0.9);
  river.aside = beside ? side * (30 + random() * 15) : (random() - 0.5) * 30;
  for (let wait = SOON; ; wait += 5) {
    if (wait > LATE && Math.abs(river.angle) < 0.5) {
      river.angle = (side * Math.PI) / 2;
      river.aside = 0;
      wait = SOON;
    }
    if (Math.abs(wait - taken) >= APART && aimAt(river, player, drift, wait, ground)) return;
  }
}

/** 最初の川は、始めから見える近くに流れている */
export function startRivers(rivers: River[], player: Vec3 & { yaw?: number }, drift: Vec3, ground: FloorHeight) {
  const [first, ...rest] = rivers;
  const { random } = first;
  const yaw = player.yaw ?? 0;
  first.speed = 6.5 + random() * 3;
  first.length = 220 + random() * 40;
  first.bends = [0.35, (random() - 0.5) * 0.3];
  const meet = { x: player.x + Math.cos(yaw) * 110, y: Math.max(player.y, 0) + 6, z: player.z + Math.sin(yaw) * 110 };
  first.angle = (random() < 0.5 ? -1 : 1) * 1.1;
  lay(first, meet, yaw + first.angle, 8, ground);
  for (const river of rest) place(river, player, drift, first.due, ground);
}

export function stepRivers(rivers: River[], player: Vec3, drift: Vec3, ground: FloorHeight, dt: number) {
  for (const river of rivers) {
    river.due -= dt;
    river.head += river.speed * dt;
    while (river.head + AHEAD > river.from + (RIVER_POINTS - 2) * RIVER_STEP) extend(river, ground);
    river.aim -= dt;
    if (river.aim > 0) continue;
    river.aim = AIM;
    // 一度見えた川は、クジラがどう泳いでも動かさない
    if (!hidden(river, player)) continue;
    if (river.due > 0 && aimAt(river, player, drift, river.due, ground)) continue;
    if (coming(river, player, drift)) continue;
    const other = rivers.find((r) => r !== river);
    place(river, player, drift, other && coming(other, player, drift) ? other.due : -APART, ground);
  }
}

/** クジラが通った場所。age は通ってからの秒数 */
export interface Wake {
  x: number;
  y: number;
  z: number;
  age: number;
}

/** 通り道を覚えておく点の数と間隔。覚えている間をかけて、魚は流れへ戻る */
const SAMPLES = 12;
/** riverWake の点の数 */
export const WAKE_POINTS = SAMPLES + 2;
const INTERVAL = 0.4;
const FADE = SAMPLES * INTERVAL - INTERVAL;
/** 頭からこの秒数だけ先の場所から、魚はよけ始める */
const LEAD = 0.9;

export function followWake(wake: Wake[], player: Vec3, jumped: boolean, dt: number) {
  if (jumped) wake.length = 0;
  for (const p of wake) p.age += dt;
  if (!wake.length || wake[0].age >= INTERVAL) {
    wake.unshift({ x: player.x, y: player.y, z: player.z, age: 0 });
    wake.length = Math.min(wake.length, SAMPLES);
  }
}

export interface WakePoint {
  x: number;
  y: number;
  z: number;
  /** よける強さ (0〜1) */
  strength: number;
}

/** 魚がよける折れ線。これから通る場所、今いる場所、通ってきた場所の順で、いつも同じ数 */
export function riverWake({
  wake,
  last,
  velocity,
  length,
}: {
  wake: readonly Wake[];
  last: Vec3;
  velocity: Vec3;
  length: number;
}): WakePoint[] {
  const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
  // 遅いほど頭の先から体の中心へ寄せる。止まる時に向きが決まらず、点が跳ぶため
  const lead = LEAD + length / 2 / Math.max(speed, 6);
  const ahead = { x: last.x + velocity.x * lead, y: last.y + velocity.y * lead, z: last.z + velocity.z * lead, strength: 0 };
  const behind = Array.from({ length: SAMPLES }, (_, i) => {
    const p = wake[i] ?? wake[wake.length - 1] ?? { ...last, age: FADE };
    return { x: p.x, y: p.y, z: p.z, strength: wake[i] ? 1 - smoothstep(p.age / FADE) : 0 };
  });
  return [ahead, { ...last, strength: 1 }, ...behind];
}
