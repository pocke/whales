import { cloudsNear, placedPuff, PUFF_SQUASH, puffScale, type Cloud, type CloudField } from './clouds';

export interface PuffView {
  x: number;
  y: number;
  z: number;
  radius: number;
  nearRadius: number;
  nearCapacity: number;
  farCapacity: number;
}

export interface PuffInstances {
  count: number;
  matrices: Float32Array<ArrayBuffer>;
  clouds: Float32Array<ArrayBuffer>;
  heights: Float32Array<ArrayBuffer>;
}

/** 視点の周りの球を、近い層と遠い層に分け、奥から手前の順に並べる。位置は視点の (x, z) からの差 */
export function puffInstances(field: CloudField, view: PuffView): { near: PuffInstances; far: PuffInstances } {
  const { x, y, z } = view;
  const puffs: { placed: ReturnType<typeof placedPuff>; cloud: Cloud; width: number; height: number; distance: number }[] = [];
  for (const { cloud, strength } of cloudsNear(field, x, z, view.radius)) {
    const scale = puffScale(strength);
    const height = Math.max(1, (Math.max(...cloud.puffs.map((p) => p.y + p.radius * PUFF_SQUASH)) - cloud.base) * scale);
    for (const puff of cloud.puffs) {
      const placed = placedPuff(cloud, puff, strength);
      const distance = Math.hypot(placed.x - x, placed.y - y, placed.z - z);
      puffs.push({ placed, cloud, width: cloud.radius * scale, height, distance });
    }
  }
  puffs.sort((a, b) => b.distance - a.distance);

  const layer = (found: typeof puffs, capacity: number): PuffInstances => {
    // あふれるときは奥の球から捨てる
    const shown = found.slice(Math.max(0, found.length - capacity));
    const matrices = new Float32Array(shown.length * 16);
    const clouds = new Float32Array(shown.length * 4);
    const heights = new Float32Array(shown.length);
    shown.forEach(({ placed, cloud, width, height }, i) => {
      const { radius, yaw } = placed;
      const cos = Math.cos(yaw) * radius;
      const sin = Math.sin(yaw) * radius;
      // y 軸まわりの回転、縦につぶした拡大、平行移動の順に掛けた行列 (列優先)
      matrices.set(
        [cos, 0, -sin, 0, 0, radius * PUFF_SQUASH, 0, 0, sin, 0, cos, 0, placed.x - x, placed.y, placed.z - z, 1],
        i * 16,
      );
      clouds.set([cloud.x - x, cloud.base, cloud.z - z, width], i * 4);
      heights[i] = height;
    });
    return { count: shown.length, matrices, clouds, heights };
  };

  return {
    near: layer(puffs.filter((p) => p.distance < view.nearRadius), view.nearCapacity),
    far: layer(puffs.filter((p) => p.distance >= view.nearRadius), view.farCapacity),
  };
}
