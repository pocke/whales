import * as THREE from 'three';
import { createRebuildCheck, REBUILD_DISTANCE, SHADOW, shadowMap, snapShadowCenter } from '../sim/cloudMaps';
import type { CloudField } from '../sim/clouds';

const { size, texels } = SHADOW;

function create(field: CloudField) {
  const texture = new THREE.DataTexture(new Uint8Array(texels * texels), texels, texels, THREE.RedFormat);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  const outdated = createRebuildCheck(REBUILD_DISTANCE);
  const center = { x: 0, z: 0 };
  return {
    texture,
    center,
    size,
    /** x と z は雲の座標系 */
    update(x: number, z: number) {
      if (!outdated(x, z, field.revision, performance.now() / 1000)) return;
      center.x = snapShadowCenter(x);
      center.z = snapShadowCenter(z);
      texture.image.data = shadowMap(field, center.x, center.z, size, texels);
      texture.needsUpdate = true;
    },
  };
}

const shared = new WeakMap<CloudField, ReturnType<typeof create>>();

/** 影の地図は画風によらないので、雲の配置ごとに 1 枚を使い回す */
export function sharedCloudShadow(field: CloudField) {
  let shadow = shared.get(field);
  if (!shadow) shared.set(field, (shadow = create(field)));
  return shadow;
}
