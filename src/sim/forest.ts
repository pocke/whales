import { lowPolyFaceCenter, lowPolyGround } from './lowPolyGround';
import { cellHash } from './seabed';
import type { Terrain } from './terrain';
import { DETAIL_SIZE } from './terrainDetail';

export const TREE_KINDS = ['conifer', 'broadleaf', 'shrub', 'beach'] as const;
export type TreeKind = (typeof TREE_KINDS)[number];

export const TREE_CELL = 256;
/** 木 1 本の値: x, z, 地面の高さ, ローポリの地面の高さ, 木の高さ, 種類, 色の違い, 間引く順 */
export const TREE_STRIDE = 8;
export const GRASS_CELL = 32;
/** 草 1 株の値: x, z, 地面の高さ, ローポリの地面の高さ, 草の高さ, 色の違い, 地面の法線の x, z, 森の濃さ */
export const GRASS_STRIDE = 9;

const TREE_SPACING = 10;
const GRASS_SPACING = 1.9;
/** いちばん細かい段の、地形のメッシュの格子の間隔 (m)。terrain.ts の stride 2 × 1 テクセル 8m */
const MESH = 16;
/** これより高い所は岩と雪になる */
const TREE_LINE = 620;
/** 木が生え始める inland。ローポリ以外の画風では、砂の色はこれより低い所で終わる */
const SAND_END = 7;
/** ローポリの面の中心がこの inland より低いと、面全体に砂の色が濃く残る */
const FACE_SAND_END = 5;
/** 浜の松が生える、砂の内側の帯の幅 (inland の差) */
const PINE_BELT = 7;

/** 種類ごとの高さの下限と幅 (m)。TREE_KINDS の順 */
const HEIGHTS = [[11, 9], [8.6, 8], [2.5, 3], [7, 7]] as const;

/** terrain.ts のシェーダーが読むのと同じ模様のノイズ (R) */
function noiseAt(detail: Uint8Array, x: number, z: number, period: number) {
  const u = (x / period) * DETAIL_SIZE - 0.5;
  const v = (z / period) * DETAIL_SIZE - 0.5;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const fx = u - i;
  const fz = v - j;
  const wrap = (n: number) => ((n % DETAIL_SIZE) + DETAIL_SIZE) % DETAIL_SIZE;
  const at = (di: number, dj: number) => detail[(wrap(j + dj) * DETAIL_SIZE + wrap(i + di)) * 4]!;
  const top = at(0, 0) + (at(1, 0) - at(0, 0)) * fx;
  const bottom = at(0, 1) + (at(1, 1) - at(0, 1)) * fx;
  return (top + (bottom - top) * fz) / 255;
}

const memo = (height: Terrain['height']) => {
  const known = new Map<string, number>();
  return (x: number, z: number) => {
    const key = `${x},${z}`;
    let h = known.get(key);
    if (h === undefined) known.set(key, (h = height(x, z)));
    return h;
  };
};

/** (x, z) で地形のメッシュが描く高さと傾き。格子点の高さだけを使う */
function drawnGround(height: Terrain['height'], x: number, z: number) {
  const i = Math.floor(x / MESH);
  const j = Math.floor(z / MESH);
  const u = x / MESH - i;
  const v = z / MESH - j;
  const lower = u + v < 1;
  const corner = lower ? height(i * MESH, j * MESH) : height((i + 1) * MESH, (j + 1) * MESH);
  const east = height((i + 1) * MESH, j * MESH);
  const south = height(i * MESH, (j + 1) * MESH);
  const dx = lower ? east - corner : corner - south;
  const dz = lower ? south - corner : corner - east;
  const y = lower ? corner + dx * u + dz * v : corner - dx * (1 - u) - dz * (1 - v);
  const length = Math.hypot(dx, MESH, dz);
  return { y, up: MESH / length, nx: -dx / length, nz: -dz / length };
}

/** 砂浜の色が終わる高さからの差 (m)。noise は 2048m 周期の模様 */
const aboveSand = (h: number, noise: number) => h + (noise - 0.5) * 8 - 8;

/** 地面の色を決めるのと同じ値から、そこが森か、岩かを見る */
function soil(terrain: Terrain, detail: Uint8Array, x: number, z: number, h: number, up: number) {
  const nz = noiseAt(detail, x, z, 2048);
  return {
    nz,
    woods: terrain.moisture(x, z) + (nz - 0.5) * 0.3,
    rocky: (h - 520) / 900 - (up - 0.72) * 1.1 + (nz - 0.5) * 0.4 > 0,
    inland: aboveSand(h, nz),
  };
}

/** 升目 (i, j) を spacing おきに調べて、pick が返した値を並べる */
function scatter(
  terrain: Terrain,
  cell: number,
  spacing: number,
  salt: number,
  i: number,
  j: number,
  pick: (x: number, z: number, random: (n: number) => number, ground: ReturnType<typeof drawnGround>) => number[] | null,
) {
  const height = memo(terrain.height);
  const count = Math.floor(cell / spacing);
  const step = cell / count;
  const out: number[] = [];
  // 海の底だけの升目は、候補を 1 つずつ調べない
  const probes = [0, 0.5, 1].flatMap((u) => [0, 0.5, 1].map((v) => height((i + u) * cell, (j + v) * cell)));
  if (probes.every((h) => h < -20)) return new Float32Array();
  for (let a = 0; a < count; a++) {
    for (let b = 0; b < count; b++) {
      const random = (n: number) => cellHash(i * count + a, j * count + b, salt + n);
      const x = i * cell + (a + 0.1 + 0.8 * random(0)) * step;
      const z = j * cell + (b + 0.1 + 0.8 * random(1)) * step;
      const ground = drawnGround(height, x, z);
      if (ground.y < 2) continue;
      const values = pick(x, z, random, ground);
      if (values) out.push(x, z, ground.y, lowPolyGround(height, x, z), ...values);
    }
  }
  return new Float32Array(out);
}

export function growTrees(terrain: Terrain, detail: Uint8Array, i: number, j: number): Float32Array<ArrayBuffer> {
  const height = memo(terrain.height);
  const sandyFace = (x: number, z: number) => {
    const [cx, cz] = lowPolyFaceCenter(x, z);
    return aboveSand(height(cx, cz), noiseAt(detail, cx, cz, 2048)) < FACE_SAND_END;
  };
  return scatter(terrain, TREE_CELL, TREE_SPACING, 40, i, j, (x, z, random, { y, up }) => {
    const { woods, rocky, inland } = soil(terrain, detail, x, z, y, up);
    if (rocky || up < 0.76 || y > TREE_LINE || inland < SAND_END || sandyFace(x, z)) return null;
    // 大きな升目ごとに、樹種と林間の空き地をまとめる
    const stand = cellHash(Math.floor(x / 140), Math.floor(z / 140), 51);
    const glade = cellHash(Math.floor((x + z * 0.4) / 46), Math.floor((z - x * 0.4) / 46), 52) < 0.14;
    const roll = random(2);
    let kind: TreeKind;
    if (inland < SAND_END + PINE_BELT && stand <= 0.6 && roll <= 0.22) {
      // 浜の松は、大きな升目のいくつかに固まる
      kind = 'beach';
    } else if (woods > 0.52) {
      if (glade || roll > 0.9) return null;
      const conifers = stand < 0.45 || y > 260;
      kind = random(3) < 0.08 ? 'shrub' : (random(4) < 0.85) === conifers ? 'conifer' : 'broadleaf';
    } else if (woods > 0.45) {
      // 森の縁は、低い木がまばらに生える
      if (roll > 0.3) return null;
      kind = random(3) < 0.7 ? 'shrub' : 'broadleaf';
    } else {
      if (roll > 0.035) return null;
      kind = random(3) < 0.55 ? 'shrub' : 'broadleaf';
    }
    const index = TREE_KINDS.indexOf(kind);
    // 高い所の木は低くする
    const size = random(5) * (1 - 0.4 * Math.min(1, Math.max(0, (y - 350) / 270)));
    const [lowest, spread] = HEIGHTS[index]!;
    return [lowest + spread * size, index, random(6), random(7)];
  });
}

export function growGrass(terrain: Terrain, detail: Uint8Array, i: number, j: number): Float32Array<ArrayBuffer> {
  return scatter(terrain, GRASS_CELL, GRASS_SPACING, 70, i, j, (x, z, random, { y, up, nx, nz }) => {
    const { woods, rocky, inland } = soil(terrain, detail, x, z, y, up);
    if (rocky || up < 0.8 || y > 520 || inland < 1) return null;
    // 草むらはまとまって生える
    const patch = cellHash(Math.floor(x / 17), Math.floor(z / 17), 71);
    if (random(2) > (woods > 0.52 ? 0.25 : 0.2 + patch * 0.8)) return null;
    return [1.1 + 1.4 * random(3) * patch + 0.4 * random(4), random(5), nx, nz, woods];
  });
}
