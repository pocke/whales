import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCloudBaker } from './cloudBaker';
import type { BakeRequest, BakeResponse } from './cloudWorker';

function fakeWorker() {
  const sent: BakeRequest[] = [];
  const worker = {
    onmessage: null as ((event: MessageEvent<BakeResponse>) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    postMessage: (request: BakeRequest) => void sent.push(request),
    terminate: () => {},
  };
  const reply = (id: number, maps: Uint8Array<ArrayBuffer>[]) =>
    worker.onmessage!({ data: { id, maps } } as MessageEvent<BakeResponse>);
  return { worker: worker as unknown as Worker, sent, reply, raw: worker };
}

describe('the cloud baker', () => {
  it('hands each result to the request it belongs to, then tells the listeners', () => {
    const { worker, sent, reply } = fakeWorker();
    const baker = createCloudBaker(() => worker);
    const order: string[] = [];
    baker.onBaked(() => order.push('listener'));
    baker.bake({ kind: 'noise' }, ([map]) => order.push(`first ${map![0]}`));
    baker.bake({ kind: 'noise' }, ([map]) => order.push(`second ${map![0]}`));
    reply(sent[1]!.id, [new Uint8Array([2])]);
    reply(sent[0]!.id, [new Uint8Array([1])]);
    expect(order).toEqual(['second 2', 'listener', 'first 1', 'listener']);
  });

  it('starts one worker when it is first needed', () => {
    const create = vi.fn(() => fakeWorker().worker);
    const baker = createCloudBaker(create);
    expect(create).not.toHaveBeenCalled();
    baker.bake({ kind: 'noise' }, () => {});
    baker.bake({ kind: 'noise' }, () => {});
    expect(create).toHaveBeenCalledTimes(1);
  });

  const boom = { message: 'boom' } as ErrorEvent;
  const workers = () => {
    const made = [fakeWorker(), fakeWorker(), fakeWorker(), fakeWorker(), fakeWorker()];
    let next = 0;
    const create = vi.fn(() => made[next++]!.worker);
    return { made, create };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('sends the waiting requests to a new worker after a failure', () => {
    const { made, create } = workers();
    const baker = createCloudBaker(create);
    const apply = vi.fn();
    const failed = vi.fn();
    baker.bake({ kind: 'noise' }, apply, failed);
    made[0]!.raw.onerror!(boom);
    baker.bake({ kind: 'noise' }, apply, failed);
    expect(create).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(made[1]!.sent).toHaveLength(2);
    for (const { id } of made[1]!.sent) made[1]!.reply(id, []);
    expect(apply).toHaveBeenCalledTimes(2);
    expect(failed).not.toHaveBeenCalled();
  });

  it('ignores further errors from a worker it has already given up on', () => {
    const { made, create } = workers();
    const baker = createCloudBaker(create);
    const failed = vi.fn();
    baker.bake({ kind: 'noise' }, () => {}, failed);
    baker.bake({ kind: 'noise' }, () => {}, failed);
    for (let i = 0; i < 4; i++) made[0]!.raw.onerror!(boom);
    vi.advanceTimersByTime(10_000);
    expect(create).toHaveBeenCalledTimes(2);
    expect(made[1]!.sent).toHaveLength(2);
    expect(failed).not.toHaveBeenCalled();
  });

  it('stops creating workers once it has given up on the waiting requests', () => {
    const create = vi.fn(() => {
      throw new Error('blocked');
    });
    const baker = createCloudBaker(create);
    const failed = vi.fn();
    for (let i = 0; i < 4; i++) baker.bake({ kind: 'noise' }, () => {}, failed);
    vi.advanceTimersByTime(10_000);
    expect(create).toHaveBeenCalledTimes(4);
    expect(failed).toHaveBeenCalledTimes(4);
  });

  it('gives up after three retries', () => {
    const { made, create } = workers();
    const baker = createCloudBaker(create);
    const failed = vi.fn();
    baker.bake({ kind: 'noise' }, () => {}, failed);
    for (const [i, { raw }] of made.slice(0, 4).entries()) {
      expect(failed).not.toHaveBeenCalled();
      raw.onerror!(boom);
      vi.advanceTimersByTime(1000 * (i + 1));
    }
    expect(create).toHaveBeenCalledTimes(4);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it('treats a worker which cannot be created as a failed one', () => {
    const second = fakeWorker();
    const create = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('blocked');
      })
      .mockReturnValue(second.worker);
    const baker = createCloudBaker(create);
    expect(() => baker.bake({ kind: 'noise' }, () => {})).not.toThrow();
    vi.advanceTimersByTime(1000);
    expect(second.sent).toHaveLength(1);
  });
});
