import * as THREE from 'three';
import { createRebuildCheck, REBUILD_DISTANCE, SHADOW, snapShadowCenter } from '../sim/cloudMaps';
import type { CloudField } from '../sim/clouds';
import { cloudBaker } from './cloudBaker';

const { size, texels } = SHADOW;

function create(field: CloudField) {
  const texture = new THREE.DataTexture(new Uint8Array(texels * texels), texels, texels, THREE.RedFormat);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  const outdated = createRebuildCheck(REBUILD_DISTANCE);
  const center = { x: 0, z: 0 };
  let baking = false;
  return {
    texture,
    center,
    size,
    /** x と z は雲の座標系。焼き上がるまでは前の地図を使う */
    update(x: number, z: number) {
      if (baking || !outdated(x, z, field.revision, performance.now() / 1000)) return;
      baking = true;
      const at = { x: snapShadowCenter(x), z: snapShadowCenter(z) };
      cloudBaker.bake(
        { kind: 'shadow', field, ...at, size, texels },
        ([map]) => {
          baking = false;
          texture.image.data = map!;
          texture.needsUpdate = true;
          Object.assign(center, at);
        },
        () => (baking = false),
      );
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
