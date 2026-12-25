import { runBakeJob, type BakeJob } from '../sim/cloudBake';

export type BakeRequest = { id: number } & BakeJob;
export interface BakeResponse {
  id: number;
  maps: Uint8Array<ArrayBuffer>[];
}

onmessage = ({ data }: MessageEvent<BakeRequest>) => {
  const maps = runBakeJob(data);
  postMessage({ id: data.id, maps } satisfies BakeResponse, { transfer: maps.map((map) => map.buffer) });
};
