import type { PuffInstances } from './puffInstances';
import { createViewCheck, outOfView, type CullView } from './viewCull';

/** reach は、球の半径に対する、でこぼこを含めた大きさの比 */
export function createPuffCuller(reach: number) {
  const stale = createViewCheck();

  return {
    /** 視界にかかる球を順番を変えずに out へ詰めて、数を返す。前の結果がまだ使えるなら null */
    cull(puffs: PuffInstances, out: PuffInstances, view: CullView): number | null {
      if (!stale(puffs, view)) return null;
      const { matrices, clouds, heights } = puffs;
      let count = 0;
      for (let i = 0; i < heights.length; i++) {
        const m = i * 16;
        const x = matrices[m + 12]!;
        const y = matrices[m + 13]!;
        const z = matrices[m + 14]!;
        const radius = Math.sqrt(matrices[m]! ** 2 + matrices[m + 2]! ** 2);
        // 雲の底より下の面は底まで持ち上げて描くので、その分も含める
        if (outOfView(view, x, y, z, radius * reach + Math.max(0, clouds[i * 4 + 1]! - y))) continue;
        for (let k = 0; k < 16; k++) out.matrices[count * 16 + k] = matrices[m + k]!;
        for (let k = 0; k < 4; k++) out.clouds[count * 4 + k] = clouds[i * 4 + k]!;
        out.heights[count] = heights[i]!;
        count++;
      }
      return count;
    },
  };
}
