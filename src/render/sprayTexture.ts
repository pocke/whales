import * as THREE from 'three';
import { sprayNoise } from '../sim/sprayNoise';

const SIZE = 256;
export const SPRAY_ANISOTROPY = 4;

let noise: THREE.DataTexture | null = null;

/** 画風と部品をまたいで 1 枚を使い回す */
export function sprayTexture() {
  if (noise) return noise;
  const texture = new THREE.DataTexture(sprayNoise(SIZE), SIZE, SIZE);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  // 海面の泡は斜めから読むので、奥行き方向にだけ多く取る
  texture.anisotropy = SPRAY_ANISOTROPY;
  texture.needsUpdate = true;
  return (noise = texture);
}
