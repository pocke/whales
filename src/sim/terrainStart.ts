import { FLOOR_CLEARANCE, type FloorHeight, type Vec3 } from './flight';
import type { Terrain } from './terrain';
import { REBASE_DISTANCE, type World } from './world';

export interface Start {
  x: number;
  z: number;
  yaw: number;
  altitude: number;
}

const DIRECTIONS = 12;
const START_ALTITUDE = 420;

/** 周りが開けていないと、後ろを映すタイトル画面が山肌で埋まる */
function isOpen(terrain: Terrain, x: number, z: number) {
  for (let k = 0; k < DIRECTIONS; k++) {
    const a = (k / DIRECTIONS) * Math.PI * 2;
    for (let d = 0; d <= 2500; d += 500) {
      if (terrain.height(x + Math.cos(a) * d, z + Math.sin(a) * d) > START_ALTITUDE - 150) return false;
    }
  }
  return true;
}

function score(terrain: Terrain, x: number, z: number, yaw: number) {
  let water = 0;
  let count = 0;
  let peak = 0;
  let coast = 0;
  for (let a = -0.5; a <= 0.5; a += 0.25) {
    let wet: boolean | null = null;
    for (let d = 500; d <= 11_000; d += 500) {
      const h = terrain.height(x + Math.cos(yaw + a) * d, z + Math.sin(yaw + a) * d);
      count++;
      if (h < 0) water++;
      if (wet !== null && wet !== h < 0) coast++;
      wet = h < 0;
      // 近すぎる山は視界を塞ぐので数えない
      if (d > 3000) peak = Math.max(peak, h);
    }
  }
  return Math.min(peak, 1500) / 1500 - 2.5 * Math.abs(water / count - 0.5) + Math.min(coast, 20) / 30;
}

/** 海と島と山が見渡せる場所を、原点の周りから探す */
export function findStart(terrain: Terrain): Start {
  // 開けた場所が 1 つも無いときは、原点の上空から始める
  let best = { x: 0, z: 0, yaw: 0, altitude: Math.max(0, terrain.height(0, 0)) + START_ALTITUDE };
  let bestScore = -Infinity;
  for (let i = -6; i <= 6; i++) {
    for (let j = -6; j <= 6; j++) {
      const x = i * 3000;
      const z = j * 3000;
      if (!isOpen(terrain, x, z)) continue;
      for (let k = 0; k < DIRECTIONS; k++) {
        const yaw = (k / DIRECTIONS) * Math.PI * 2;
        const value = score(terrain, x, z, yaw);
        if (value > bestScore) {
          bestScore = value;
          best = { x, z, yaw, altitude: START_ALTITUDE };
        }
      }
    }
  }
  return best;
}

const SEA_STEP = 750;
/** この距離まで探して無ければ、海は無いことにする */
const SEA_REACH = 36_000;
/** これより深いと、海底の景色が水にかすむ */
const DEEPEST_BED = -48;
const SHALLOWEST_BED = -28;
/** 周りと行く手は、泳いでいても海底に持ち上げられない深さにする */
const PATH_BED = -24;
const PATH_LENGTH = 800;
const SEA_ALTITUDE = -14;

function isDeepAround(terrain: Terrain, x: number, z: number) {
  for (let k = 0; k < DIRECTIONS; k++) {
    const a = (k / DIRECTIONS) * Math.PI * 2;
    for (const d of [60, 150]) {
      if (terrain.height(x + Math.cos(a) * d, z + Math.sin(a) * d) > PATH_BED) return false;
    }
  }
  return true;
}

function isDeepAhead(terrain: Terrain, x: number, z: number, yaw: number) {
  for (let d = 40; d <= PATH_LENGTH; d += 40) {
    if (terrain.height(x + Math.cos(yaw) * d, z + Math.sin(yaw) * d) > PATH_BED) return false;
  }
  return true;
}

/** 海底が見える深さの海を、原点に近い方から探す */
export function findSeaStart(terrain: Terrain): Start | null {
  for (let ring = 0; ring <= SEA_REACH / SEA_STEP; ring++) {
    for (let i = -ring; i <= ring; i++) {
      for (let j = -ring; j <= ring; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
        const x = i * SEA_STEP;
        const z = j * SEA_STEP;
        const bed = terrain.height(x, z);
        if (bed > SHALLOWEST_BED || bed < DEEPEST_BED || !isDeepAround(terrain, x, z)) continue;
        for (let k = 0; k < DIRECTIONS; k++) {
          const yaw = (k / DIRECTIONS) * Math.PI * 2;
          if (isDeepAhead(terrain, x, z, yaw)) return { x, z, yaw, altitude: SEA_ALTITUDE };
        }
      }
    }
  }
  return null;
}

export function placeAt(world: World, start: Start) {
  const snap = (v: number) => Math.round(v / REBASE_DISTANCE) * REBASE_DISTANCE;
  world.origin = { x: snap(start.x), z: snap(start.z) };
  const { whale } = world;
  whale.position = { x: start.x - world.origin.x, y: start.altitude, z: start.z - world.origin.z };
  whale.yaw = whale.targetYaw = start.yaw;
}

/** URL で指定した開始位置と向き。地面より低い高さを指定しても、地面の上に出す */
export function overrideStart(found: Start, given: { at: Vec3 | null; yaw: number | null }, floor: FloorHeight): Start {
  const yaw = given.yaw ?? found.yaw;
  if (!given.at) return { ...found, yaw };
  const { x, y, z } = given.at;
  return { x, z, yaw, altitude: Math.max(y, floor(x, z) + FLOOR_CLEARANCE) };
}
