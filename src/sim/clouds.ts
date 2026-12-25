// TODO: 空と雲を作る段階で差し替える仮の配置
export const CLOUD_CELL = 900;
export const CLOUD_VIEW_RADIUS = 5000;
/** この距離ぶん移動するたびに雲を置き直す */
export const CLOUD_REPLACE_STEP = 200;
/** カメラから start より遠い雲は縮み、end で見えなくなる。置き直しで出入りする雲は end より遠い */
export const CLOUD_FADE = { start: 3000, end: 3800 };

export interface Puff {
  x: number;
  y: number;
  z: number;
  radius: number;
}

function random(i: number, j: number) {
  let state = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cluster(i: number, j: number): Puff[] {
  const next = random(i, j);
  if (next() > 0.45) return [];
  const x = (i + next()) * CLOUD_CELL;
  const z = (j + next()) * CLOUD_CELL;
  const y = 180 + next() * 320;
  return Array.from({ length: 5 + Math.floor(next() * 6) }, (_, k) => {
    const radius = 14 + next() * 26;
    return { x: x + (k - 4) * 24 + next() * 20, y: y + radius * 0.4 + next() * 8, z: z + (next() - 0.5) * 70, radius };
  });
}

export function cloudsAround(x: number, z: number, radius: number): Puff[] {
  const puffs: Puff[] = [];
  const span = Math.ceil(radius / CLOUD_CELL);
  const ci = Math.floor(x / CLOUD_CELL);
  const cj = Math.floor(z / CLOUD_CELL);
  for (let i = ci - span; i <= ci + span; i++) {
    for (let j = cj - span; j <= cj + span; j++) {
      if (Math.hypot((i + 0.5) * CLOUD_CELL - x, (j + 0.5) * CLOUD_CELL - z) <= radius) puffs.push(...cluster(i, j));
    }
  }
  return puffs;
}
