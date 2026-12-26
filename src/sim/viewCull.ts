import type { Vec3 } from './flight';

/** 内側を向いた法線と、原点からの距離 */
export interface Plane extends Vec3 {
  w: number;
}

export interface CullView {
  planes: readonly Plane[];
  eye: Vec3;
  ahead: Vec3;
  up: Vec3;
  /** 射影行列のうち、画角と画面の形で決まる要素 */
  lens: readonly number[];
}

/** 視点がここまで動くか回るまでは選び直さず、その分だけ広く残す */
const SLACK_MOVE = 20;
const SLACK_TURN = (10 * Math.PI) / 180;

const moved = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** 前に選んだ時から、key が指す中身か視点が大きく変わったら true */
export function createViewCheck() {
  let chosen: unknown;
  let seen: CullView | null = null;
  return (key: unknown, view: CullView) => {
    const same =
      seen !== null &&
      key === chosen &&
      !view.lens.some((value, i) => value !== seen!.lens[i]) &&
      moved(view.eye, seen.eye) <= SLACK_MOVE &&
      // 向きと傾きの変化を合わせた値は、全体で回った角より小さくならない
      Math.hypot(moved(view.ahead, seen.ahead), moved(view.up, seen.up)) <= SLACK_TURN;
    if (same) return false;
    chosen = key;
    seen = { planes: view.planes, eye: { ...view.eye }, ahead: { ...view.ahead }, up: { ...view.up }, lens: view.lens };
    return true;
  };
}

/** 中心が (x, y, z) で半径 radius の球が、選び直すまでの間に視界へ入らない */
export function outOfView({ planes, eye }: CullView, x: number, y: number, z: number, radius: number): boolean {
  // Math.hypot は呼ぶたびに確保するので、物の数だけ呼ぶここでは使わない
  const bound = radius + SLACK_MOVE + Math.sqrt((x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2) * SLACK_TURN;
  for (const p of planes) if (p.x * x + p.y * y + p.z * z + p.w < -bound) return true;
  return false;
}

/** 根元と大きさ (place の xyz と w) で置いた物のうち、視界にかかるものを順に詰めて、数を返す */
export function cullPlaced(
  source: { place: Float32Array; form: Float32Array; count: number },
  out: { place: Float32Array; form: Float32Array },
  view: CullView,
  /** 大きさ 1 の物が根元から届く距離 */
  reach: number,
): number {
  const { place, form } = source;
  let count = 0;
  for (let i = 0; i < source.count; i++) {
    const at = i * 4;
    if (outOfView(view, place[at]!, place[at + 1]!, place[at + 2]!, place[at + 3]! * reach)) continue;
    for (let k = 0; k < 4; k++) out.place[count * 4 + k] = place[at + k]!;
    for (let k = 0; k < 2; k++) out.form[count * 2 + k] = form[i * 2 + k]!;
    count++;
  }
  return count;
}
