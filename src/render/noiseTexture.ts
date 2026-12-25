import * as THREE from 'three';
import { NOISE_SIZE } from '../sim/noiseData';
import { cloudBaker } from './cloudBaker';

let shared: THREE.Data3DTexture | null = null;
let ready = false;
const RETRY_DELAY = 30_000;

/** 中身が届くまでは、どこも同じ値 */
export const noiseReady = () => ready;

/** 画風をまたいで 1 枚を使い回す */
export function noiseTexture() {
  if (shared) return shared;
  // 雲のふちの式の (noise.a - .6) がほぼ 0 になる値
  const data = new Uint8Array(NOISE_SIZE ** 3 * 4).fill(150);
  const texture = new THREE.Data3DTexture(data, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  const request = () =>
    cloudBaker.bake(
      { kind: 'noise' },
      ([noise]) => {
        texture.image.data = noise!;
        texture.needsUpdate = true;
        ready = true;
      },
      () => setTimeout(request, RETRY_DELAY),
    );
  request();
  return (shared = texture);
}
