import type { Lod, WhaleMeshData } from './buildMesh';
import type { MeshRequest, MeshResponse } from './meshWorker';
import type { SpeciesId } from './species';

export interface LoadedMesh {
  mesh: WhaleMeshData;
  milliseconds: number;
}

/** 生成は 1 本の Worker に順に頼む。同じメッシュを二度作らないので、画風の間で 1 つを共有する */
const startWorker = () => new Worker(new URL('./meshWorker.ts', import.meta.url), { type: 'module' });

export function createWhaleMeshes(createWorker: () => Worker = startWorker) {
  const loaded = new Map<string, LoadedMesh>();
  const pending = new Map<string, Promise<LoadedMesh>>();
  const waiting = new Map<number, { resolve(value: LoadedMesh): void; reject(error: Error): void }>();
  const listeners = new Set<() => void>();
  let worker: Worker | undefined;
  let nextId = 0;

  const start = () => {
    const created = createWorker();
    created.onmessage = ({ data }: MessageEvent<MeshResponse>) => {
      const request = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error !== undefined) request?.reject(new Error(data.error));
      else request?.resolve(data);
    };
    created.onerror = (event) => {
      const error = new Error(event.message || 'mesh worker failed');
      for (const request of waiting.values()) request.reject(error);
      waiting.clear();
      created.terminate();
      worker = undefined;
    };
    return created;
  };

  const load = (species: SpeciesId, variant: string, lod: Lod): Promise<LoadedMesh> => {
    const key = `${species} ${variant} ${lod}`;
    let promise = pending.get(key);
    if (!promise) {
      promise = new Promise<LoadedMesh>((resolve, reject) => {
        const id = nextId++;
        waiting.set(id, { resolve, reject });
        worker ??= start();
        worker.postMessage({ id, species, variant, lod } satisfies MeshRequest);
      }).then(
        (value) => {
          loaded.set(key, value);
          for (const listener of listeners) listener();
          return value;
        },
        (error: unknown) => {
          pending.delete(key);
          throw error;
        },
      );
      pending.set(key, promise);
    }
    return promise;
  };

  return {
    load,
    get: (species: SpeciesId, variant: string, lod: Lod) => loaded.get(`${species} ${variant} ${lod}`),
    onLoad: (listener: () => void) => void listeners.add(listener),
  };
}

export type WhaleMeshes = ReturnType<typeof createWhaleMeshes>;
