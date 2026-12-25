import { describe, expect, it } from 'vitest';
import { createWhaleMeshes } from './loadMesh';
import type { MeshRequest } from './meshWorker';

function fakeWorkers() {
  const workers: { posted: MeshRequest[]; terminated: boolean; worker: Worker }[] = [];
  const create = () => {
    const entry = { posted: [] as MeshRequest[], terminated: false, worker: undefined as unknown as Worker };
    entry.worker = {
      postMessage: (request: MeshRequest) => entry.posted.push(request),
      terminate: () => (entry.terminated = true),
    } as unknown as Worker;
    workers.push(entry);
    return entry.worker;
  };
  return { workers, create };
}

const reply = (worker: Worker, data: object) => worker.onmessage!({ data } as MessageEvent);

describe('createWhaleMeshes', () => {
  it('asks the worker once for the same mesh', async () => {
    const { workers, create } = fakeWorkers();
    const meshes = createWhaleMeshes(create);
    const first = meshes.load('orca', 'male', 'near');
    const second = meshes.load('orca', 'male', 'near');
    expect(workers[0].posted).toHaveLength(1);
    reply(workers[0].worker, { id: workers[0].posted[0].id, mesh: {}, milliseconds: 1 });
    expect(await first).toBe(await second);
    expect(meshes.get('orca', 'male', 'near')).toBe(await first);
  });

  it('asks again after a mesh failed', async () => {
    const { workers, create } = fakeWorkers();
    const meshes = createWhaleMeshes(create);
    const first = meshes.load('blue', 'adult', 'far');
    reply(workers[0].worker, { id: workers[0].posted[0].id, error: 'boom' });
    await expect(first).rejects.toThrow('boom');
    void meshes.load('blue', 'adult', 'far');
    expect(workers[0].posted).toHaveLength(2);
  });

  it('starts a new worker after the worker itself failed', async () => {
    const { workers, create } = fakeWorkers();
    const meshes = createWhaleMeshes(create);
    const first = meshes.load('blue', 'adult', 'far');
    workers[0].worker.onerror!({ message: 'gone' } as ErrorEvent);
    await expect(first).rejects.toThrow('gone');
    expect(workers[0].terminated).toBe(true);
    void meshes.load('blue', 'adult', 'far');
    expect(workers).toHaveLength(2);
  });
});
