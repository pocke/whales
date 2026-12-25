// 繰り返せる 3D ノイズ。rgb は独立な値ノイズ、a はセルノイズ (雲のかたまり感に使う)
import * as THREE from 'three';
import { smoothstep } from '../sim/math';

const SIZE = 64;

function lattice(cells: number, seed: number) {
  let state = seed;
  return Float32Array.from({ length: cells ** 3 }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    return (state >>> 0) / 4294967296;
  });
}

const at = (values: Float32Array, cells: number, x: number, y: number, z: number) =>
  values[((z % cells) * cells + (y % cells)) * cells + (x % cells)]!;

function valueNoise(cells: number, seed: number) {
  const values = lattice(cells, seed);
  return (x: number, y: number, z: number) => {
    const i = Math.floor(x * cells);
    const j = Math.floor(y * cells);
    const k = Math.floor(z * cells);
    const u = smoothstep(x * cells - i);
    const v = smoothstep(y * cells - j);
    const w = smoothstep(z * cells - k);
    const line = (dj: number, dk: number) => {
      const a = at(values, cells, i, j + dj, k + dk);
      return a + (at(values, cells, i + 1, j + dj, k + dk) - a) * u;
    };
    const near = line(0, 0) + (line(1, 0) - line(0, 0)) * v;
    const far = line(0, 1) + (line(1, 1) - line(0, 1)) * v;
    return near + (far - near) * w;
  };
}

function cellNoise(cells: number, seed: number) {
  const ox = lattice(cells, seed);
  const oy = lattice(cells, seed + 1);
  const oz = lattice(cells, seed + 2);
  return (x: number, y: number, z: number) => {
    const px = x * cells;
    const py = y * cells;
    const pz = z * cells;
    const ci = Math.floor(px);
    const cj = Math.floor(py);
    const ck = Math.floor(pz);
    let nearest = 1;
    for (let k = ck - 1; k <= ck + 1; k++) {
      for (let j = cj - 1; j <= cj + 1; j++) {
        const row = (((k + cells) % cells) * cells + ((j + cells) % cells)) * cells;
        for (let i = ci - 1; i <= ci + 1; i++) {
          const index = row + ((i + cells) % cells);
          const ex = i + ox[index]! - px;
          const ey = j + oy[index]! - py;
          const ez = k + oz[index]! - pz;
          const squared = ex * ex + ey * ey + ez * ez;
          if (squared < nearest) nearest = squared;
        }
      }
    }
    return 1 - Math.sqrt(nearest);
  };
}

let shared: THREE.Data3DTexture | null = null;

/** 画風をまたいで 1 枚を使い回す */
export function noiseTexture() {
  if (shared) return shared;
  const fbm = (seed: number) => {
    const low = valueNoise(8, seed);
    const high = valueNoise(16, seed + 7);
    return (x: number, y: number, z: number) => low(x, y, z) * 0.67 + high(x, y, z) * 0.33;
  };
  const channels = [fbm(1), fbm(101), fbm(201)];
  const coarse = cellNoise(5, 301);
  const fine = cellNoise(10, 401);
  channels.push((x, y, z) => coarse(x, y, z) * 0.7 + fine(x, y, z) * 0.3);

  const data = new Uint8Array(SIZE ** 3 * 4);
  let o = 0;
  for (let k = 0; k < SIZE; k++) {
    for (let j = 0; j < SIZE; j++) {
      for (let i = 0; i < SIZE; i++) {
        for (const channel of channels) data[o++] = channel(i / SIZE, j / SIZE, k / SIZE) * 255;
      }
    }
  }
  shared = new THREE.Data3DTexture(data, SIZE, SIZE, SIZE);
  shared.magFilter = shared.minFilter = THREE.LinearFilter;
  shared.wrapS = shared.wrapT = shared.wrapR = THREE.RepeatWrapping;
  shared.needsUpdate = true;
  return shared;
}
