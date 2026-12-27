import * as THREE from 'three';

/** 格子の一辺の点の数。latticeNoise の模様は、この数だけ進むと繰り返す */
export const NOISE_LATTICE = 128;

let shared: THREE.Data3DTexture | null = null;

/** latticeNoise が読む、格子点ごとの乱数 */
export function noiseLattice() {
  if (shared) return shared;
  const data = new Uint8Array(NOISE_LATTICE ** 3);
  for (let i = 0; i < data.length; i++) {
    let n = Math.imul(i, 0x5f356495);
    n = Math.imul(n ^ (n >>> 15), 0x85ebca6b);
    n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
    data[i] = (n ^ (n >>> 16)) >>> 24;
  }
  const texture = new THREE.Data3DTexture(data, NOISE_LATTICE, NOISE_LATTICE, NOISE_LATTICE);
  texture.format = THREE.RedFormat;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return (shared = texture);
}

/**
 * glsl.ts の noise3 と同じ分布の値ノイズを、格子の値をテクスチャから読んで作る。読む位置を smoothstep で寄せると、線形フィルタ 1 回で済む。
 * 何枚も重なる葉や海藻、何重にも模様を引くクジラの肌で noise3 を使うと、画素ごとに 8 つの hash を計算して内蔵 GPU で重い。
 * 線形フィルタの補間は 256 段なので、微分して凹凸にする値に使うと、近くで細かい粒が出る。凹凸には noise3 を使う
 */
export const LATTICE_NOISE = /* glsl */ `
uniform highp sampler3D noiseLattice;
float latticeNoise(vec3 x) {
  vec3 f = fract(x);
  return textureLod(noiseLattice, (floor(x) + f * f * (3. - 2. * f) + .5) / ${NOISE_LATTICE}., 0.).r;
}
`;
