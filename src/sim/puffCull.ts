import type { Vec3 } from './flight';
import type { PuffInstances } from './puffInstances';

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

/** reach は、球の半径に対する、でこぼこを含めた大きさの比 */
export function createPuffCuller(reach: number) {
  let source: PuffInstances | null = null;
  let seen: CullView | null = null;
  const moved = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  /** 単位ベクトルの端の距離は、間の角にほぼ等しい */
  const stale = (view: CullView) =>
    !seen ||
    view.lens.some((value, i) => value !== seen!.lens[i]) ||
    moved(view.eye, seen.eye) > SLACK_MOVE ||
    // 向きと傾きの変化を合わせた値は、全体で回った角より小さくならない
    Math.hypot(moved(view.ahead, seen.ahead), moved(view.up, seen.up)) > SLACK_TURN;

  return {
    /** 視界にかかる球を順番を変えずに out へ詰めて、数を返す。前の結果がまだ使えるなら null */
    cull(puffs: PuffInstances, out: PuffInstances, view: CullView): number | null {
      if (puffs === source && !stale(view)) return null;
      source = puffs;
      const { planes, eye, ahead, up, lens } = view;
      seen = { planes, eye: { ...eye }, ahead: { ...ahead }, up: { ...up }, lens };
      const { matrices, clouds, heights } = puffs;
      let count = 0;
      for (let i = 0; i < heights.length; i++) {
        const m = i * 16;
        const x = matrices[m + 12]!;
        const y = matrices[m + 13]!;
        const z = matrices[m + 14]!;
        const radius = Math.hypot(matrices[m]!, matrices[m + 2]!);
        // 雲の底より下の面は底まで持ち上げて描くので、その分も含める
        const bound =
          radius * reach +
          Math.max(0, clouds[i * 4 + 1]! - y) +
          SLACK_MOVE +
          Math.hypot(x - eye.x, y - eye.y, z - eye.z) * SLACK_TURN;
        if (planes.some((p) => p.x * x + p.y * y + p.z * z + p.w < -bound)) continue;
        out.matrices.set(matrices.subarray(m, m + 16), count * 16);
        out.clouds.set(clouds.subarray(i * 4, i * 4 + 4), count * 4);
        out.heights[count] = heights[i]!;
        count++;
      }
      return count;
    },
  };
}
