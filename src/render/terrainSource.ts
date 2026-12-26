import * as THREE from 'three';
import type { CameraState } from '../sim/camera';
import type { Terrain } from '../sim/terrain';
import { SAMPLES } from '../sim/terrainChunk';
import { buildDetail, DETAIL_SIZE } from '../sim/terrainDetail';
import { chunkKey, selectChunks, type ChunkId } from '../sim/terrainLod';
import { createStore, type LoadedChunk } from '../sim/terrainStore';
import type { World } from '../sim/world';
import type { WorkerRequest, WorkerResult } from './terrainWorker';

export interface DrawChunk extends LoadedChunk, ChunkId {}

/** この距離を動くか、チャンクが届くまでは、同じ選び方を使う */
const RESELECT_DISTANCE = 16;
const PER_WORKER = 2;

/** 画風によらず共有する、地形の生成と GPU 上の高さ */
export function createTerrainSource(terrain: Terrain, maxLayers: number) {
  // 分割係数 3 で必要なのは最大 770 層ほど、2 では 440 層ほど。残りは来た道を戻るときのキャッシュ
  const capacity = Math.min(maxLayers, 896);
  // 層が少ない GPU は、分割を近くに限って必要なチャンク数を層の数に収める
  const splitFactor = capacity >= 896 ? 3 : capacity >= 512 ? 2 : 1;
  const store = createStore(capacity);

  const heights = new THREE.DataArrayTexture(new Uint16Array(SAMPLES * SAMPLES * 4 * capacity), SAMPLES, SAMPLES, capacity);
  heights.type = THREE.HalfFloatType;
  heights.magFilter = heights.minFilter = THREE.LinearFilter;
  // three は層の指定が残っていると、作り直したテクスチャにもその層しか送らない。
  // 全部の層を送り終えるまでは指定を足さない
  let fullUpload = true;
  heights.onUpdate = () => (fullUpload = false);
  heights.needsUpdate = true;

  const detail = new THREE.DataTexture(buildDetail(), DETAIL_SIZE, DETAIL_SIZE);
  detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
  detail.magFilter = THREE.LinearFilter;
  detail.minFilter = THREE.LinearMipmapLinearFilter;
  detail.generateMipmaps = true;
  detail.anisotropy = 4;
  detail.needsUpdate = true;

  let draw: DrawChunk[] = [];
  let complete = false;
  let dirty = true;
  let selectedAt = { x: Infinity, z: Infinity };
  let generated = 0;
  let generationMilliseconds = 0;

  const count = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2));
  const workers = Array.from({ length: count }, () => {
    const worker = new Worker(new URL('./terrainWorker.ts', import.meta.url), { type: 'module' });
    const send = (message: WorkerRequest) => worker.postMessage(message);
    send({ seed: terrain.seed });
    const state = { send, busy: 0 };
    worker.onmessage = ({ data }: MessageEvent<WorkerResult>) => {
      state.busy--;
      generated++;
      generationMilliseconds += data.milliseconds;
      const slot = store.receive(data.id, data);
      if (slot !== null) {
        (heights.image.data as Uint16Array).set(data.pixels, slot * data.pixels.length);
        if (!fullUpload) heights.addLayerUpdate(slot);
        heights.needsUpdate = true;
        dirty = true;
        source.onChange();
      }
      dispatch(store.next(workers.length * PER_WORKER));
    };
    worker.onerror = (event) => {
      console.error(event.message || 'terrain worker failed');
      source.onError();
    };
    return state;
  });

  function dispatch(ids: readonly ChunkId[]) {
    for (const id of ids) {
      const worker = workers.reduce((a, b) => (b.busy < a.busy ? b : a));
      worker.busy++;
      worker.send({ id });
    }
  }

  const source = {
    terrain,
    heights,
    detail,
    capacity,
    splitFactor,
    onChange: () => {},
    onError: () => {},
    get draw(): readonly DrawChunk[] {
      return draw;
    },
    /** 目に見える範囲の地形が、今のカメラに必要な細かさで揃ったか */
    isReady: () => complete,
    /** WebGL のコンテキストが戻ったときに呼ぶ */
    restore() {
      fullUpload = true;
      heights.clearLayerUpdates();
      heights.needsUpdate = true;
    },
    stats: () => ({
      generated,
      millisecondsPerChunk: generated ? generationMilliseconds / generated : 0,
      drawn: draw.length,
    }),
    /** 毎フレーム呼ぶ。camera の座標は world.origin からの相対座標 */
    stream(world: World, camera: CameraState) {
      const x = world.origin.x + camera.position.x;
      const z = world.origin.z + camera.position.z;
      if (!dirty && Math.hypot(x - selectedAt.x, z - selectedAt.z) < RESELECT_DISTANCE) return;
      dirty = false;
      selectedAt = { x, z };
      const dx = camera.target.x - camera.position.x;
      const dz = camera.target.z - camera.position.z;
      const length = Math.hypot(dx, dz) || 1;
      const view = { x, z, forwardX: dx / length, forwardZ: dz / length };
      const selection = selectChunks(view, splitFactor, (id) => store.get(chunkKey(id)) !== undefined);
      complete = selection.complete;
      dispatch(store.update(selection.wanted, workers.length * PER_WORKER));
      draw = selection.draw.flatMap((id) => {
        const chunk = store.get(chunkKey(id));
        return chunk ? [{ ...id, ...chunk }] : [];
      });
    },
  };
  return source;
}

export type TerrainSource = ReturnType<typeof createTerrainSource>;
