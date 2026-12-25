import { describe, expect, it, vi } from 'vitest';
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

  it('reports a failed worker so that the request can be made again', () => {
    const first = fakeWorker();
    const create = vi.fn().mockReturnValueOnce(first.worker).mockReturnValue(fakeWorker().worker);
    const baker = createCloudBaker(create);
    const failed = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    baker.bake({ kind: 'noise' }, () => {}, failed);
    first.raw.onerror!({ message: 'boom' } as ErrorEvent);
    expect(failed).toHaveBeenCalled();
    baker.bake({ kind: 'noise' }, () => {});
    expect(create).toHaveBeenCalledTimes(2);
  });
});
