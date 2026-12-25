import type { BuiltMesh } from './meshWorker';

export function loadWhaleMesh(): Promise<BuiltMesh> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./meshWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<BuiltMesh>) => {
      resolve(event.data);
      worker.terminate();
    };
    worker.onerror = (event) => {
      reject(new Error(event.message || 'mesh worker failed'));
      worker.terminate();
    };
  });
}
