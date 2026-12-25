import { smoothstep } from './math';

export const SEA_LEVEL = 0;
export const MAX_HEIGHT = 1900;

export interface Terrain {
  seed: number;
  height(x: number, z: number): number;
  /** 0〜1。森と草地の塗り分けに使う */
  moisture(x: number, z: number): number;
}

const smooth = (from: number, to: number, x: number) => smoothstep((x - from) / (to - from));

const PEAK_START = 1400;

export function createTerrain(seed: number): Terrain {
  const salt = Math.imul(seed | 0, 0x27d4eb2d) | 0;

  const hash = (i: number, j: number) => {
    let n = Math.imul(i, 1597334677) ^ Math.imul(j, 0x3449f0bf) ^ salt;
    n = Math.imul(n ^ (n >>> 15), 0x85ebca6b);
    n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };

  function noise(x: number, y: number) {
    const i = Math.floor(x);
    const j = Math.floor(y);
    const fx = x - i;
    const fy = y - j;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const a = hash(i, j);
    const b = hash(i + 1, j);
    const c = hash(i, j + 1);
    const d = hash(i + 1, j + 1);
    return a + (b - a) * u + (c - a + (a - b - c + d) * u) * v;
  }

  // 格子の向きが見えないように、オクターブごとに回しながら 2 倍にする
  function fbm(x: number, y: number, octaves: number) {
    let amplitude = 0.5;
    let sum = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amplitude * noise(x, y);
      const nx = 1.6 * x - 1.2 * y + 17.3;
      y = 1.2 * x + 1.6 * y + 17.3;
      x = nx;
      amplitude *= 0.5;
    }
    return sum;
  }

  function ridged(x: number, y: number, octaves: number) {
    let amplitude = 0.5;
    let sum = 0;
    let weight = 1;
    for (let i = 0; i < octaves; i++) {
      let n = 1 - Math.abs(noise(x, y) * 2 - 1);
      n *= n;
      sum += amplitude * n * weight;
      weight = Math.min(1, n * 1.6);
      const nx = 1.6 * x - 1.2 * y + 31.7;
      y = 1.2 * x + 1.6 * y + 31.7;
      x = nx;
      amplitude *= 0.5;
    }
    return sum;
  }

  function height(x: number, z: number) {
    const wx = x + (noise(x / 2600 + 5.2, z / 2600) - 0.5) * 1500;
    const wz = z + (noise(x / 2600, z / 2600 + 9.7) - 0.5) * 1500;
    const continent = fbm(wx / 9000, wz / 9000, 7) - 0.49;
    let h = continent * (continent > 0 ? 650 : 900);

    const inland = smooth(0.025, 0.2, continent);
    if (inland > 0) {
      const range = 0.12 + 0.88 * smooth(0.38, 0.62, noise(x / 14000 + 3.1, z / 14000 + 7.7));
      h += inland * range * (ridged(x / 5200, z / 5200, 8) * 2300 - 250);
    }
    if (continent > 0) {
      const hilly = 0.25 + 1.5 * smooth(0.4, 0.7, noise(x / 4200, z / 4200));
      h += (fbm(x / 600, z / 600, 4) * 70 * hilly + fbm(x / 170, z / 170, 2) * 14) * smooth(0, 0.05, continent);
    } else {
      const offshore = smooth(0, 0.05, -continent);
      h += (fbm(x / 1400 + 11, z / 1400, 4) - 0.5) * 110 * offshore;
      // 沖の島々
      const islands = offshore * (1 - smooth(0.1, 0.18, -continent));
      if (islands > 0) h += islands * smooth(0.6, 0.82, fbm(wx / 1700 + 41, wz / 1700 + 23, 4)) * 260;
    }

    const shore = Math.abs(h) / 45;
    if (shore < 1) h *= 0.45 + 0.55 * shore * shore * (3 - 2 * shore);
    if (h > PEAK_START) h = PEAK_START + (MAX_HEIGHT - PEAK_START) * Math.tanh((h - PEAK_START) / (MAX_HEIGHT - PEAK_START));
    return h;
  }

  return {
    seed,
    height,
    moisture: (x, z) => fbm(x / 900 + 7, z / 900 + 7, 4),
  };
}
