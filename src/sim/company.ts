import type { Vec3 } from './flight';
import { minimumGap, type Herd, type Pod, type Surroundings } from './herd';

/** この秒数そばを泳ぐと、群れが受け入れる */
const JOIN_SECONDS = 12;
/** 群れのどれかの頭から、体の間隔にこの距離を足した中にいれば、そばとみなす (m) */
const NEAR = 90;
/** 定位置からこれだけ離れて、この秒数たつと解ける */
const STRAY_DISTANCE = 150;
const STRAY_SECONDS = 4;
/** 群れで続く動きを、1 頭ごとに遅らせる秒数 */
export const ECHO_DELAY = 0.5;
const TRAIL_STEP = 0.1;
const TRAIL_SAMPLES = 64;

export interface Company {
  /** プレイヤーのために空けた定位置。群れの中心から見た前、上、右 */
  slot: Vec3;
  strayed: number;
}

/** プレイヤーの向きと姿勢の、少し前までの記録 */
export interface Trail {
  samples: { time: number; yaw: number; pitch: number; roll: number }[];
  next: number;
}

export const createTrail = (): Trail => ({
  samples: Array.from({ length: TRAIL_SAMPLES }, () => ({ time: -Infinity, yaw: 0, pitch: 0, roll: 0 })),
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
  trail.next = (trail.next + 1) % TRAIL_SAMPLES;
}

/** time の頃の記録。それより古い記録しか無ければ、一番古いもの */
export function recall(trail: Trail, time: number) {
  for (let back = 1; back < TRAIL_SAMPLES; back++) {
    const sample = trail.samples[(trail.next + TRAIL_SAMPLES - back) % TRAIL_SAMPLES];
    if (sample.time <= time) return sample;
  }
  return trail.samples[trail.next];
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
    company.strayed = distance(slotPosition(pod), player) > STRAY_DISTANCE ? company.strayed + dt : 0;
    if (company.strayed > STRAY_SECONDS || pod.leaving || pod.species !== player.species) {
      pod.company = undefined;
      pod.near = 0;
      pod.course = pod.yaw;
    } else joined = true;
  }
  if (joined) return;
  for (const pod of herd.pods) {
    if (pod.species !== player.species || pod.leaving) continue;
    const near = pod.whales.some(
      (w) => distance(w.position, player) < minimumGap(w.individual.length, player.length) + NEAR,
    );
    pod.near = near ? pod.near + dt : Math.max(0, pod.near - dt);
    if (pod.near < JOIN_SECONDS) continue;
    pod.company = { slot: makeRoom(pod, around), strayed: 0 };
    pod.drawnUntil = 0;
    pod.visiting = false;
    return;
  }
}
