import type { BakeJob } from '../sim/cloudBake';
import type { BakeRequest, BakeResponse } from './cloudWorker';

type Apply = (maps: Uint8Array<ArrayBuffer>[]) => void;

const RETRIES = 3;
const RETRY_DELAY = 1000;
/** 画風を切り替える前に、焼き上がりを待つ上限 (ms)。過ぎたら雲が無いまま切り替える */
export const BAKE_WAIT = 10_000;

/** 雲の地図を Worker で焼く。焼き上がったら apply を呼ぶ。Worker が壊れたら作り直して頼み直し、直らなければ failed を呼ぶ */
export function createCloudBaker(createWorker: () => Worker) {
  const waiting = new Map<number, { job: BakeJob; apply: Apply; failed: () => void }>();
  const listeners = new Set<() => void>();
  let worker: Worker | undefined;
  let failures = 0;
  let retrying = false;
  let nextId = 0;

  const start = () => {
    const created = createWorker();
    created.onmessage = ({ data }: MessageEvent<BakeResponse>) => {
      const request = waiting.get(data.id);
      waiting.delete(data.id);
      failures = 0;
      request?.apply(data.maps);
      for (const listener of listeners) listener();
    };
    created.onerror = (event) => {
      // terminate した Worker からも、残りの仕事の error が届く
      if (worker === created) fail(event.message || 'cloud worker failed');
    };
    return created;
  };

  const send = (id: number) => {
    try {
      worker ??= start();
      worker.postMessage({ id, ...waiting.get(id)!.job } satisfies BakeRequest);
    } catch (error) {
      fail(error);
    }
  };

  const fail = (reason: unknown) => {
    console.error(reason);
    worker?.terminate();
    worker = undefined;
    if (++failures > RETRIES) {
      const given = [...waiting.values()];
      waiting.clear();
      for (const request of given) request.failed();
      return;
    }
    retrying = true;
    setTimeout(() => {
      retrying = false;
      for (const id of [...waiting.keys()]) {
        // 途中でまた失敗したら、残りは次の回に送る
        if (retrying) break;
        // 諦めた仕事は送らない
        if (waiting.has(id)) send(id);
      }
    }, RETRY_DELAY * failures);
  };

  return {
    bake(job: BakeJob, apply: Apply, failed: () => void = () => {}) {
      const id = nextId++;
      waiting.set(id, { job, apply, failed });
      if (!retrying) send(id);
    },
    /** 何かが焼き上がるたびに呼ぶ。静止した画面を描き直すのに使う */
    onBaked(listener: () => void) {
      listeners.add(listener);
    },
  };
}

/** 画風をまたいで 1 本の Worker を使い回す */
export const cloudBaker = createCloudBaker(() => new Worker(new URL('./cloudWorker.ts', import.meta.url), { type: 'module' }));
