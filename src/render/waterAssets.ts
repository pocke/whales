import * as THREE from 'three';
import { causticData } from '../sim/causticData';
import type { StyleId } from './style';

const SIZE = 256;

let caustics: THREE.DataTexture | null = null;

/** 画風をまたいで 1 枚を使い回す */
export function causticTexture() {
  if (caustics) return caustics;
  const texture = new THREE.DataTexture(causticData(SIZE), SIZE, SIZE, THREE.RedFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return (caustics = texture);
}

type Rgb = [number, number, number];
/** 水の色 (深い、中間、明るい)。写実以外は画面の色で決めて、線形に直す */
const PALETTES: Record<StyleId, [Rgb, Rgb, Rgb]> = {
  pictureBook: [[0.03, 0.15, 0.4], [0.06, 0.45, 0.68], [0.55, 0.92, 0.94]],
  lowPoly: [[0.06, 0.2, 0.4], [0.12, 0.5, 0.66], [0.6, 0.9, 0.88]],
  watercolor: [[0.08, 0.14, 0.42], [0.1, 0.46, 0.64], [0.72, 0.94, 0.86]],
  realistic: [[0.002, 0.012, 0.032], [0.005, 0.07, 0.115], [0.12, 0.42, 0.46]],
};

export function waterPalette(style: StyleId) {
  const linear = style === 'realistic' ? (v: number) => v : (v: number) => v ** 2.2;
  const [deep, mid, bright] = PALETTES[style].map((color) => ({ value: new THREE.Vector3(...(color.map(linear) as Rgb)) }));
  return { waterDeep: deep, waterMid: mid, waterBright: bright };
}
