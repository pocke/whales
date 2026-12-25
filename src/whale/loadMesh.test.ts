import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWhaleMeshes, RETRY_DELAYS } from './loadMesh';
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
  afterEach(() => void vi.useRealTimers());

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

  const failLast = (worker: { posted: MeshRequest[]; worker: Worker }) =>
    reply(worker.worker, { id: worker.posted.at(-1)!.id, error: 'boom' });

  it('retries a failed mesh after a pause and resolves the same promise', async () => {
    vi.useFakeTimers();
    const { workers, create } = fakeWorkers();
    const meshes = createWhaleMeshes(create);
    const first = meshes.load('blue', 'adult', 'far');
    failLast(workers[0]);
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS[0] - 1);
    expect(workers[0].posted).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(workers[0].posted).toHaveLength(2);
    reply(workers[0].worker, { id: workers[0].posted[1].id, mesh: {}, milliseconds: 1 });
    expect(await first).toBe(meshes.get('blue', 'adult', 'far'));
  });

  it('gives up after the last retry and does not ask the worker again', async () => {
    vi.useFakeTimers();
    const { workers, create } = fakeWorkers();
    const meshes = createWhaleMeshes(create);
    const first = meshes.load('blue', 'adult', 'far');
    const failure = expect(first).rejects.toThrow('boom');
    for (const delay of RETRY_DELAYS) {
      failLast(workers[0]);
      await vi.advanceTimersByTimeAsync(delay);
    }
    failLast(workers[0]);
    await failure;
    await expect(meshes.load('blue', 'adult', 'far')).rejects.toThrow('boom');
    expect(workers[0].posted).toHaveLength(RETRY_DELAYS.length + 1);
  });

  it('starts a new worker after the worker itself failed', async () => {
    vi.useFakeTimers();
    const { workers, create } = fakeWorkers();
    const meshes = createWhaleMeshes(create);
    void meshes.load('blue', 'adult', 'far');
    workers[0].worker.onerror!({ message: 'gone' } as ErrorEvent);
    expect(workers[0].terminated).toBe(true);
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS[0]);
    expect(workers).toHaveLength(2);
    expect(workers[1].posted).toHaveLength(1);
  });
});
