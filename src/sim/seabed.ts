import { clamp } from './math';

export const KINDS = ['rock', 'coral', 'fan', 'weed'] as const;
export type SeabedKind = (typeof KINDS)[number];

export interface SeabedItem {
  kind: SeabedKind;
  x: number;
  /** 海底の高さ */
  y: number;
  z: number;
  size: number;
  yaw: number;
  /** 0〜1。色の違い */
  tint: number;
}

const CELL = 12;
export const SEABED_RADIUS = 130;
/** 1 回に地形の高さを調べる升目の数。地形の高さの計算は重い */
const BUDGET = 16;
/** これより浅い所には置かない */
const SHALLOWEST = -3;

export interface Seabed {
  height: (x: number, z: number) => number;
  cells: Map<string, SeabedItem[]>;
  version: number;
  /** 周りを埋め終えた升目。ここから動くまで何もしない */
  filled?: string;
}

export const createSeabed = (height: Seabed['height']): Seabed => ({ height, cells: new Map(), version: 0 });

export const cellHash = (i: number, j: number, salt: number) => {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(salt, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function fillCell({ height }: Seabed, i: number, j: number): SeabedItem[] {
  const bed = height((i + 0.5) * CELL, (j + 0.5) * CELL);
  if (bed > SHALLOWEST) return [];
  // 大きな升目ごとに、サンゴ礁や海藻の林にまとめる
  const patch = cellHash(Math.floor(i / 5), Math.floor(j / 5), 7);
  const count = 2 + Math.floor(cellHash(i, j, 1) * (patch < 0.6 ? 6 : 3));
  const items: SeabedItem[] = [];
  for (let n = 0; n < count; n++) {
    const random = (salt: number) => cellHash(i, j, 16 + n * 8 + salt);
    const x = (i + random(0)) * CELL;
    const z = (j + random(1)) * CELL;
    const y = height(x, z);
    if (y > SHALLOWEST) continue;
    const pick = random(2);
    const reef = patch < 0.42 && bed > -45;
    const forest = !reef && patch < 0.66;
    const kind: SeabedKind = reef
      ? pick < 0.55 ? 'coral' : pick < 0.8 ? 'fan' : 'rock'
      : forest
        ? pick < 0.65 ? 'weed' : pick < 0.8 ? 'fan' : 'rock'
        : pick < 0.6 ? 'rock' : pick < 0.8 ? 'weed' : 'fan';
    const scale = random(3) ** 2;
    items.push({
      kind,
      x,
      y,
      z,
      size: kind === 'weed' ? Math.min(3 + 9 * random(3), -y * 0.7) : kind === 'rock' ? 0.5 + 3.5 * scale : 1.2 + 2.8 * scale,
      yaw: random(4) * Math.PI * 2,
      tint: clamp(random(5), 0, 1),
    });
  }
  return items;
}

/** (x, z) の周りの升目を近い方から少しずつ埋めて、遠くなった升目を捨てる */
export function stepSeabed(seabed: Seabed, x: number, z: number): void {
  const reach = Math.ceil(SEABED_RADIUS / CELL);
  const ci = Math.floor(x / CELL);
  const cj = Math.floor(z / CELL);
  if (seabed.filled === `${ci},${cj}`) return;
  let budget = BUDGET;
  let changed = false;
  for (let ring = 0; ring <= reach && budget > 0; ring++) {
    for (let di = -ring; di <= ring && budget > 0; di++) {
      for (let dj = -ring; dj <= ring && budget > 0; dj++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== ring) continue;
        const key = `${ci + di},${cj + dj}`;
        if (seabed.cells.has(key)) continue;
        const items = fillCell(seabed, ci + di, cj + dj);
        seabed.cells.set(key, items);
        budget--;
        changed ||= items.length > 0;
      }
    }
  }
  // 予算が残っていれば、調べ残した升目は無い
  seabed.filled = budget > 0 ? `${ci},${cj}` : undefined;
  for (const [key, items] of seabed.cells) {
    const [i, j] = key.split(',').map(Number);
    if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) <= reach + 3) continue;
    seabed.cells.delete(key);
    changed ||= items.length > 0;
  }
  if (changed) seabed.version++;
}
