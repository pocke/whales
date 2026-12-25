import type { BakeJob } from '../sim/cloudBake';
import type { BakeRequest, BakeResponse } from './cloudWorker';

type Apply = (maps: Uint8Array<ArrayBuffer>[]) => void;

/** 雲の地図を Worker で焼く。焼き上がったら apply を呼ぶ */
export function createCloudBaker(createWorker: () => Worker) {
  const waiting = new Map<number, { apply: Apply; failed: () => void }>();
  const listeners = new Set<() => void>();
  let worker: Worker | undefined;
  let nextId = 0;

  const start = () => {
    const created = createWorker();
    created.onmessage = ({ data }: MessageEvent<BakeResponse>) => {
      const request = waiting.get(data.id);
      waiting.delete(data.id);
      request?.apply(data.maps);
      for (const listener of listeners) listener();
    };
    created.onerror = (event) => {
      console.error(event.message || 'cloud worker failed');
      created.terminate();
      worker = undefined;
      const failed = [...waiting.values()];
      waiting.clear();
      for (const request of failed) request.failed();
    };
    return created;
  };

  return {
    bake(job: BakeJob, apply: Apply, failed: () => void = () => {}) {
      const id = nextId++;
      waiting.set(id, { apply, failed });
      worker ??= start();
      worker.postMessage({ id, ...job } satisfies BakeRequest);
    },
    /** 何かが焼き上がるたびに呼ぶ。静止した画面を描き直すのに使う */
    onBaked(listener: () => void) {
      listeners.add(listener);
    },
  };
}

/** 画風をまたいで 1 本の Worker を使い回す */
export const cloudBaker = createCloudBaker(() => new Worker(new URL('./cloudWorker.ts', import.meta.url), { type: 'module' }));
