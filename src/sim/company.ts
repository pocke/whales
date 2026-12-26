import { CRUISE_SPEED, type Vec3 } from './flight';
import { minimumGap, type Herd, type Pod, type Surroundings } from './herd';
import { wrapAngle } from './math';

/** この秒数そばを泳ぐと、群れが受け入れる */
const JOIN_SECONDS = 12;
/** 群れのどれかの頭から、体の間隔にこの距離を足した中にいれば、そばとみなす (m) */
const NEAR = 90;
/** 向きがこれより近く (rad)、群れが合わせられる速さでそばを泳ぐ間だけ、秒数を数える */
const JOIN_HEADING = 0.5;
const JOIN_MAX_SPEED = CRUISE_SPEED + 2;
/** この秒数そばを泳ぐと、群れが速さと向きを合わせ始める */
export const MATCH_SECONDS = 2;
/** 眠りから離れた群れは、ここまで遠ざかるまでは並び直さない (m) */
const APART = 250;
/** 定位置から離れる、速く泳ぐ、向きを大きく変える、のどれかがこの秒数続くと解ける */
const STRAY_DISTANCE = 150;
const STRAY_SPEED = CRUISE_SPEED + 5;
const STRAY_HEADING = 0.7;
const STRAY_SECONDS = 2;
/** 群れで続く動きを、1 頭ごとに遅らせる秒数 */
export const ECHO_DELAY = 0.5;
const TRAIL_STEP = 0.1;
const TRAIL_SAMPLES = 64;

export interface Company {
  /** プレイヤーのために空けた定位置。群れの中心から見た前、上、右 */
  slot: Vec3;
  strayed: number;
}

interface Sample {
  time: number;
  yaw: number;
  pitch: number;
  roll: number;
  y: number;
  climb: number;
}

/** プレイヤーの向き、姿勢、高さの、少し前までの記録 */
export interface Trail {
  samples: Sample[];
  next: number;
}

export const createTrail = (): Trail => ({
  samples: Array.from({ length: TRAIL_SAMPLES }, () => ({ time: -Infinity, yaw: 0, pitch: 0, roll: 0, y: 0, climb: 0 })),
  next: 0,
});

function record(trail: Trail, { player }: Surroundings, time: number) {
  const last = trail.samples[(trail.next + TRAIL_SAMPLES - 1) % TRAIL_SAMPLES];
  if (time - last.time < TRAIL_STEP) return;
  const sample = trail.samples[trail.next];
  sample.time = time;
  sample.yaw = player.yaw;
  sample.pitch = player.pitch;
  sample.roll = player.roll;
  sample.y = player.y;
  sample.climb = player.climb;
  trail.next = (trail.next + 1) % TRAIL_SAMPLES;
}

/** time の時点の値を前後の記録から補う。記録の範囲の外なら端の値 */
export function recall(trail: Trail, time: number): Sample {
  let after: Sample | undefined;
  for (let back = 1; back <= TRAIL_SAMPLES; back++) {
    const before = trail.samples[(trail.next + TRAIL_SAMPLES - back) % TRAIL_SAMPLES];
    if (before.time === -Infinity) break;
    if (before.time > time) {
      after = before;
      continue;
    }
    if (!after) return before;
    const t = (time - before.time) / (after.time - before.time);
    const mix = (a: number, b: number) => a + (b - a) * t;
    return {
      time,
      yaw: wrapAngle(before.yaw + wrapAngle(after.yaw - before.yaw) * t),
      pitch: mix(before.pitch, after.pitch),
      roll: mix(before.roll, after.roll),
      y: mix(before.y, after.y),
      climb: mix(before.climb, after.climb),
    };
  }
  return after ?? trail.samples[trail.next];
}

/** 空けた定位置のワールド座標 */
export function slotPosition(pod: Pod): Vec3 {
  const { x, y, z } = pod.company!.slot;
  const cos = Math.cos(pod.yaw);
  const sin = Math.sin(pod.yaw);
  return { x: pod.position.x + cos * x - sin * z, y: pod.position.y + y, z: pod.position.z + sin * x + cos * z };
}

const distance = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** 定位置の並びの端に、いまのプレイヤーに一番近い空きを作る */
function makeRoom(pod: Pod, { player }: Surroundings): Vec3 {
  const cos = Math.cos(pod.yaw);
  const sin = Math.sin(pod.yaw);
  const dx = player.x - pod.position.x;
  const dz = player.z - pod.position.z;
  const at = { x: dx * cos + dz * sin, y: 0, z: -dx * sin + dz * cos };
  const adults = pod.whales.filter((w) => w.behavior.kind === 'swim');
  const apart = Math.max(...adults.map((w) => minimumGap(w.individual.length, player.length))) * 1.7;
  const around = adults.flatMap(({ slot }) =>
    [
      [0, 1],
      [0, -1],
      [-1, 0.6],
      [-1, -0.6],
      [1, 0.6],
      [1, -0.6],
    ].map(([ahead, right]) => ({ x: slot.x + ahead * apart, y: slot.y, z: slot.z + right * apart })),
  );
  const free = around.filter((place) => adults.every((w) => distance(w.slot, place) >= apart * 0.99));
  return free.sort((a, b) => distance(a, at) - distance(b, at))[0];
}

/** そばを泳ぎ続けた同じ種の群れに加わり、離れたら解く */
export function stepCompany(herd: Herd, around: Surroundings, dt: number): void {
  const { player } = around;
  record(herd.trail, around, herd.time);
  let joined = false;
  for (const pod of herd.pods) {
    const { company } = pod;
    if (!company) continue;
    const leaving =
      distance(slotPosition(pod), player) > STRAY_DISTANCE ||
      player.speed > STRAY_SPEED ||
      Math.abs(wrapAngle(player.yaw - pod.yaw)) > STRAY_HEADING;
    company.strayed = leaving ? company.strayed + dt : 0;
    if (company.strayed > STRAY_SECONDS || pod.leaving || pod.species !== player.species) {
      pod.company = undefined;
      pod.near = 0;
      pod.drawnUntil = 0;
      pod.course = pod.yaw;
    } else joined = true;
  }
  if (joined) {
    // 数えた秒数が残ると、ほかの群れがどれだけ離れてもプレイヤーに合わせ続ける
    for (const pod of herd.pods) if (!pod.company) pod.near = 0;
    return;
  }
  for (const pod of herd.pods) {
    if (pod.species !== player.species || pod.leaving) continue;
    if (pod.aloof) {
      pod.aloof = pod.whales.some((w) => distance(w.position, player) < APART);
      pod.near = 0;
      continue;
    }
    // 眠っている仲間だけの群れには、加わる定位置を作れない
    if (!pod.whales.some((w) => w.behavior.kind === 'swim')) continue;
    const near = pod.whales.some(
      (w) => distance(w.position, player) < minimumGap(w.individual.length, player.length) + NEAR,
    );
    const along = Math.abs(wrapAngle(player.yaw - pod.yaw)) < JOIN_HEADING && player.speed < JOIN_MAX_SPEED;
    pod.near = near && along ? pod.near + dt : Math.max(0, pod.near - dt);
    if (pod.near < JOIN_SECONDS) continue;
    pod.company = { slot: makeRoom(pod, around), strayed: 0 };
    pod.drawnUntil = 0;
    pod.visiting = false;
    return;
  }
}
