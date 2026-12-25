import { smoothstep } from './math';

// 雲の座標系は、風で流れる前の位置。世界の座標との差は cloudSpaceOffset で求める
export const WIND = { x: 7, z: 2.5 };
/** 雲はこの高さより上には出ない */
export const CLOUD_TOP = 1900;
/** 球を縦につぶす割合 */
export const PUFF_SQUASH = 0.82;
/** 後から足す雲はここまで。描ける範囲の上端より、ノイズで膨らむ分だけ低くする */
export const ADDED_CLOUD_TOP = 2220;
/** 写実の描画で、ノイズが雲の表面をふくらませる最大の幅 */
export const CLOUD_SWELL = 130;

export interface Puff {
  /** x と z は雲の中心からの差、y は高度 */
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface Cloud {
  id: string;
  x: number;
  z: number;
  /** 平らな底の高度 */
  base: number;
  /** 中心から端までの水平距離 */
  radius: number;
  puffs: Puff[];
}

export interface PlacedCloud {
  cloud: Cloud;
  /** 0〜1。量の変化や、消えかけの雲で 1 より小さくなる */
  strength: number;
}

export interface CloudField {
  seed: number;
  /** 雲の量の倍率。天気が変える */
  amount: number;
  strength: Map<string, number>;
  added: Cloud[];
  addedCount: number;
  /** 中身を変えるたびに増やす。描画側はこれを見て作り直す */
  revision: number;
}

export const createCloudField = (seed = 1): CloudField => ({
  seed,
  amount: 1,
  strength: new Map(),
  added: [],
  addedCount: 0,
  revision: 0,
});

export function setCloudAmount(field: CloudField, amount: number): void {
  if (field.amount === amount) return;
  field.amount = amount;
  field.revision++;
}

export function setCloudStrength(field: CloudField, id: string, strength: number): void {
  field.strength.set(id, strength);
  field.revision++;
}

/** ADDED_CLOUD_TOP からはみ出す雲は、形を保ったまま全体を下げる */
export function addCloud(field: CloudField, shape: Pick<Cloud, 'x' | 'z' | 'base' | 'puffs'>): string {
  const id = `added-${field.addedCount++}`;
  const over = Math.max(...shape.puffs.map((puff) => puff.y + puff.radius * PUFF_SQUASH)) - ADDED_CLOUD_TOP;
  const shift = Math.max(0, over);
  const base = shape.base - shift;
  const puffs = shape.puffs.map((puff) => ({ ...puff, y: puff.y - shift }));
  field.added.push({ id, x: shape.x, z: shape.z, base, puffs, radius: horizontalRadius(puffs) });
  field.revision++;
  return id;
}

export function removeCloud(field: CloudField, id: string): void {
  const index = field.added.findIndex((c) => c.id === id);
  if (index < 0) return setCloudStrength(field, id, 0);
  field.added.splice(index, 1);
  field.strength.delete(id);
  field.revision++;
}

/** 消えかけの雲の大きさの比。画風はこの大きさだけで濃さを表す */
export const puffScale = (strength: number) => Math.sqrt(strength);

/** 消えかけの雲を底の中心へ縮めた後の、球の位置と半径。yaw は同じ形の球が並んで見えないようにする回転 */
export function placedPuff(cloud: Cloud, puff: Puff, strength: number): Puff & { yaw: number } {
  const k = puffScale(strength);
  return {
    x: cloud.x + puff.x * k,
    y: cloud.base + (puff.y - cloud.base) * k,
    z: cloud.z + puff.z * k,
    radius: puff.radius * k,
    // 縮めた後の位置から決めると、薄れる間に回ってしまう
    yaw: (cloud.x + puff.x + (cloud.z + puff.z) * 1.7) % (Math.PI * 2),
  };
}

const horizontalRadius = (puffs: Puff[]) => Math.max(0, ...puffs.map((p) => Math.hypot(p.x, p.z) + p.radius));

function random(seed: number, i: number, j: number, salt: number) {
  let state = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 1274126177) + salt) | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Layer {
  cell: number;
  coverage: number;
  salt: number;
  shape(next: () => number): { base: number; puffs: Puff[] };
}

const puffUnder = (top: number, y: number, radius: number) => Math.min(y, top - radius * PUFF_SQUASH);

const LAYERS: Layer[] = [
  {
    // 大きな積雲
    cell: 1900,
    coverage: 0.66,
    salt: 0,
    shape(next) {
      const size = 0.6 + next() ** 2 * 1.3;
      const base = 550 + next() * 750;
      const puffs = Array.from({ length: 8 + Math.floor(next() * 9) }, () => {
        const u = next() + next() - 1;
        const v = next() + next() - 1;
        const core = 1 - Math.hypot(u, v) * 0.6;
        const radius = size * (75 + 95 * core * next() + 40 * core);
        const y = base + radius * 0.4 + core * core * next() * 140 * size;
        return { x: u * 380 * size, y: puffUnder(CLOUD_TOP, y, radius), z: v * 270 * size, radius };
      });
      return { base, puffs };
    },
  },
  {
    // ちぎれた小さな雲
    cell: 850,
    coverage: 0.26,
    salt: 0x5bd1e995,
    shape(next) {
      const size = 0.25 + next() * 0.35;
      const base = 520 + next() * 1200;
      const puffs = Array.from({ length: 3 + Math.floor(next() * 4) }, (_, k) => {
        const radius = size * (60 + next() * 100);
        return {
          x: (k - 2) * 90 * size + (next() - 0.5) * 60 * size,
          y: puffUnder(CLOUD_TOP, base + radius * 0.4 + next() * 30 * size, radius),
          z: (next() - 0.5) * 220 * size,
          radius,
        };
      });
      return { base, puffs };
    },
  },
];

/** 生成する雲の、中心から端までの水平距離の上限 */
const MAX_GENERATED_RADIUS = 1300;
const CACHE_LIMIT = 6000;
const cache = new Map<string, { cloud: Cloud; threshold: number }>();

function generated(seed: number, layer: number, i: number, j: number) {
  const key = `${seed}:${layer}:${i},${j}`;
  let entry = cache.get(key);
  if (!entry) {
    const { cell, salt, shape } = LAYERS[layer]!;
    const next = random(seed, i, j, salt);
    const threshold = next();
    const x = (i + next()) * cell;
    const z = (j + next()) * cell;
    const { base, puffs } = shape(next);
    entry = { threshold, cloud: { id: key, x, z, base, radius: horizontalRadius(puffs), puffs } };
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    cache.set(key, entry);
  }
  return entry;
}

/** 雲の座標系の (x, z) から radius 以内にかかる雲 */
export function cloudsNear(field: CloudField, x: number, z: number, radius: number): PlacedCloud[] {
  const found: PlacedCloud[] = [];
  const take = (cloud: Cloud, presence: number) => {
    const strength = presence * (field.strength.get(cloud.id) ?? 1);
    if (strength > 0 && Math.hypot(cloud.x - x, cloud.z - z) - cloud.radius <= radius) {
      found.push({ cloud, strength });
    }
  };
  LAYERS.forEach(({ cell, coverage }, layer) => {
    const reach = radius + MAX_GENERATED_RADIUS;
    for (let i = Math.floor((x - reach) / cell); i <= Math.floor((x + reach) / cell); i++) {
      for (let j = Math.floor((z - reach) / cell); j <= Math.floor((z + reach) / cell); j++) {
        const { cloud, threshold } = generated(field.seed, layer, i, j);
        const presence = smoothstep((coverage * field.amount - threshold) / 0.06);
        if (presence > 0) take(cloud, presence);
      }
    }
  });
  for (const cloud of field.added) take(cloud, 1);
  return found;
}

/** 雲の座標系の点が、どれだけ雲の中にあるか (0〜1) */
export function cloudDensity(field: CloudField, x: number, y: number, z: number): number {
  let density = 0;
  for (const { cloud, strength } of cloudsNear(field, x, z, 0)) {
    const floor = smoothstep((y - cloud.base + 20) / 40);
    if (floor === 0) continue;
    for (const puff of cloud.puffs) {
      const { radius, ...center } = placedPuff(cloud, puff, strength);
      const distance = Math.hypot(x - center.x, (y - center.y) / PUFF_SQUASH, z - center.z);
      density = Math.max(density, floor * smoothstep((radius * 1.1 - distance) / (radius * 0.4)));
    }
  }
  return density;
}

/** 原点からの相対座標に足すと、雲の座標系になる値 */
export const cloudSpaceOffset = (origin: { x: number; z: number }, weatherSeconds: number) => ({
  x: origin.x - WIND.x * weatherSeconds,
  z: origin.z - WIND.z * weatherSeconds,
});
