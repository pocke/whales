import { distanceVolume, shadowMap, skipMap } from './cloudMaps';
import type { CloudField } from './clouds';
import { noiseData } from './noiseData';

export type BakeJob =
  | { kind: 'noise' }
  | { kind: 'volume'; field: CloudField; x: number; z: number }
  | { kind: 'shadow'; field: CloudField; x: number; z: number; size: number; texels: number };

/** 雲の描画に使う地図を焼く。時間がかかるので、cloudWorker.ts から呼ぶ */
export function runBakeJob(job: BakeJob): Uint8Array<ArrayBuffer>[] {
  switch (job.kind) {
    case 'noise':
      return [noiseData()];
    case 'volume':
      return [distanceVolume(job.field, job.x, job.z), skipMap(job.field, job.x, job.z)];
    case 'shadow':
      return [shadowMap(job.field, job.x, job.z, job.size, job.texels)];
  }
}
