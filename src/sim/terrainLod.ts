import { chunkSize } from './terrainChunk';

export const MAX_LEVEL = 6;
export const VIEW_RADIUS = 28_000;
/** 親の分割距離のこの割合より手前では、頂点を親の形へ寄せ始めない */
const MORPH_START = 0.75;

export interface ChunkId {
  level: number;
  ix: number;
  iz: number;
}

export interface ChunkView {
  x: number;
  z: number;
  forwardX: number;
  forwardZ: number;
}

/** ix, iz が -2^20 以上 2^20 未満なら重ならない */
export const chunkKey = ({ level, ix, iz }: ChunkId) => ((ix + 0x100000) * 0x200000 + (iz + 0x100000)) * 8 + level;

/** 距離がこの範囲で、レベル level の頂点が 1 段粗い形へ連続的に変わる。end は親を分割する距離 */
export const morphRange = (level: number, splitFactor: number) => {
  const end = splitFactor * chunkSize(level + 1);
  // 1 段細かいチャンクとの境目は、その親の対角線 (√2 * chunkSize(level)) だけ分割距離より遠くに
  // できるので、そこではまだ寄せ始めない。splitFactor が 1.5 未満だと両立できず、隙間はすそで隠す
  const boundary = splitFactor * chunkSize(level) + Math.SQRT2 * chunkSize(level);
  return { start: Math.min(0.98, Math.max(MORPH_START, boundary / end)) * end, end };
};

/**
 * カメラの水平距離が chunkSize * splitFactor より近いチャンクを 4 分割する。
 * draw は今あるデータで描くもの、wanted は必要なものを読み込む順に並べたもの。
 */
export function selectChunks(view: ChunkView, splitFactor: number, ready: (id: ChunkId) => boolean) {
  const draw: ChunkId[] = [];
  const wanted: { id: ChunkId; priority: number }[] = [];
  let complete = true;

  const distanceTo = ({ level, ix, iz }: ChunkId) => {
    const size = chunkSize(level);
    const dx = Math.max(ix * size - view.x, 0, view.x - (ix + 1) * size);
    const dz = Math.max(iz * size - view.z, 0, view.z - (iz + 1) * size);
    // Math.hypot は呼ぶたびに確保するので、訪れるチャンクの数だけ呼ぶここでは使わない
    return Math.sqrt(dx * dx + dz * dz);
  };

  const children = ({ level, ix, iz }: ChunkId): ChunkId[] =>
    [0, 1, 2, 3].map((k) => ({ level: level - 1, ix: ix * 2 + (k & 1), iz: iz * 2 + (k >> 1) }));

  function want(id: ChunkId, distance: number) {
    const size = chunkSize(id.level);
    const dx = (id.ix + 0.5) * size - view.x;
    const dz = (id.iz + 0.5) * size - view.z;
    const length = Math.sqrt(dx * dx + dz * dz) || 1;
    const behind = 1 - (dx * view.forwardX + dz * view.forwardZ) / length;
    wanted.push({ id, priority: distance * (1 + behind * 0.6) - size * 2 });
  }

  function visit(id: ChunkId) {
    const distance = distanceTo(id);
    if (distance > VIEW_RADIUS) return;
    want(id, distance);
    const split = id.level > 0 && distance < splitFactor * chunkSize(id.level);
    const loaded = ready(id);
    if (split) {
      const next = children(id);
      // 範囲外の子は読み込まないので、そろったかの判定から外す
      const allReady = next.every((c) => distanceTo(c) > VIEW_RADIUS || ready(c));
      if (allReady || !loaded) next.forEach(visit);
      else {
        draw.push(id);
        complete = false;
        next.forEach((c) => {
          const d = distanceTo(c);
          if (d <= VIEW_RADIUS) want(c, d);
        });
      }
    } else if (loaded) {
      draw.push(id);
    } else {
      complete = false;
      const next = id.level > 0 ? children(id) : [];
      if (next.length && next.every(ready)) {
        draw.push(...next);
        // 描いている間に追い出されないようにする
        next.forEach((c) => want(c, distanceTo(c)));
      }
    }
  }

  const root = chunkSize(MAX_LEVEL);
  for (let ix = Math.floor((view.x - VIEW_RADIUS) / root); ix * root <= view.x + VIEW_RADIUS; ix++) {
    for (let iz = Math.floor((view.z - VIEW_RADIUS) / root); iz * root <= view.z + VIEW_RADIUS; iz++) {
      visit({ level: MAX_LEVEL, ix, iz });
    }
  }
  wanted.sort((a, b) => a.priority - b.priority);
  return { draw, wanted: wanted.map((w) => w.id), complete };
}
