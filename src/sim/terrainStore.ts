import type { HeightRange } from './terrainChunk';
import { chunkKey, type ChunkId } from './terrainLod';

export interface LoadedChunk extends HeightRange {
  slot: number;
}

/** 読み込んだチャンクと、生成中のチャンクを管理する。slot はテクスチャの層の番号 */
export function createStore(capacity: number) {
  const loaded = new Map<number, LoadedChunk & { usedAt: number }>();
  const pending = new Set<number>();
  const free = Array.from({ length: capacity }, (_, i) => capacity - 1 - i);
  let wantedNow = new Set<number>();
  let now = 0;
  /** 直前の update の wanted と、そのうち見終えた数 */
  let queue: ChunkId[] = [];
  let seen = 0;

  function takeSlot() {
    if (free.length) return free.pop()!;
    let oldest: number | undefined;
    let usedAt = now;
    for (const [key, chunk] of loaded) {
      if (chunk.usedAt < usedAt) {
        usedAt = chunk.usedAt;
        oldest = key;
      }
    }
    if (oldest === undefined) return null;
    const { slot } = loaded.get(oldest)!;
    loaded.delete(oldest);
    return slot;
  }

  /** 生成を始めたチャンクが届くたびに全部を見直すと、数百の一覧を毎回たどるので、続きから選ぶ */
  function next(maxPending: number) {
    const start: ChunkId[] = [];
    while (seen < queue.length && pending.size < maxPending) {
      const id = queue[seen++]!;
      const key = chunkKey(id);
      if (loaded.has(key) || pending.has(key)) continue;
      pending.add(key);
      start.push(id);
    }
    return start;
  }

  return {
    next,
    get: (key: number): LoadedChunk | undefined => loaded.get(key),
    get pendingCount() {
      return pending.size;
    },
    /** wanted は優先順。新しく生成を始めるチャンクを返す */
    update(wanted: ChunkId[], maxPending: number) {
      now++;
      wantedNow = new Set();
      for (const id of wanted) {
        const key = chunkKey(id);
        wantedNow.add(key);
        const chunk = loaded.get(key);
        if (chunk) chunk.usedAt = now;
      }
      queue = wanted;
      seen = 0;
      return next(maxPending);
    },
    /** 生成結果を置く slot を返す。古くなった結果や、空きが作れないときは null */
    receive(id: ChunkId, range: HeightRange) {
      const key = chunkKey(id);
      pending.delete(key);
      if (!wantedNow.has(key) || loaded.has(key)) return null;
      const slot = takeSlot();
      if (slot === null) return null;
      loaded.set(key, { slot, minHeight: range.minHeight, maxHeight: range.maxHeight, usedAt: now });
      return slot;
    },
  };
}
