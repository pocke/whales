import { clamp, smoothstep } from './math';

/** 水中で海底から保つ距離。陸の上は flight.ts の FLOOR_CLEARANCE */
const SEA_CLEARANCE = 5;
/** 水中の進む速さの、空中に対する割合 */
export const WATER_DRAG = 0.65;
/** この速さ (m/s) より勢いよく水面を抜けると跳ねる */
export const BREACH_VERTICAL = 7;
/** この傾き (rad) より上を向いて水面を抜けると跳ねる */
export const BREACH_PITCH = 0.2;
export const LEAP_GRAVITY = 12;

/** 地面の高さから見た海らしさ。0 で陸、1 で深さ 6 m 以上の海。岸で値を急に変えると、浅瀬でがくがくする */
export const seaness = (ground: number) => smoothstep(clamp(-ground / 6, 0, 1));

/** 地面の高さに応じて、陸の値と海の値の間を取る */
export const overGround = (ground: number, land: number, sea: number) => land + (sea - land) * seaness(ground);

/** 小さいクジラは、浅い所でも潜れるように海底へ近づく */
export const clearanceOver = (ground: number, land: number, bodyLength = 14) =>
  overGround(ground, land, clamp(bodyLength * 0.36, 1.5, SEA_CLEARANCE));

/** 0 で空中、1 で水中。水面の前後は少しずつ変える */
export const immersion = (y: number) => smoothstep(clamp((1 - y) / 4, 0, 1));

/**
 * カメラの床の高さ。クジラが潜るほど、海面から海底へ下げる。
 * camera.ts はこの高さに余白を足すので、海底側は余白より低く返す
 */
export function cameraFloorAt(ground: number, whaleY: number): number {
  if (ground >= 0) return ground;
  return (ground - 4 * seaness(ground)) * smoothstep(clamp(-whaleY / 8, 0, 1));
}

/** 水中のクジラを追うカメラの高さの上限 */
const CAMERA_UNDER = -1.5;

/** クジラが潜るほど、上にいるカメラを水面の下へ引き込む */
export function cameraHeight(y: number, whaleY: number): number {
  return y - Math.max(0, y - CAMERA_UNDER) * smoothstep(clamp(-whaleY / 6, 0, 1));
}
