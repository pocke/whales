import { baseMap, bulkVolume, distanceVolume, shadowMap, skipMap } from './cloudMaps';
import type { CloudField } from './clouds';
import { noiseData } from './noiseData';
import { paperData } from './paper';
import { puffInstances, type PuffView } from './puffInstances';

export type BakeJob =
  | { kind: 'noise' }
  | { kind: 'paper'; size: number }
  | { kind: 'puffs'; field: CloudField; view: PuffView }
  | { kind: 'volume'; field: CloudField; x: number; z: number }
  | { kind: 'shadow'; field: CloudField; x: number; z: number; size: number; texels: number };

const bytes = (values: Float32Array<ArrayBuffer>) => new Uint8Array(values.buffer);

/** 'puffs' の結果を、Float32Array の並びに戻す。順は近い層の行列・雲・高さ、遠い層の行列・雲・高さ */
export const asFloats = (map: Uint8Array<ArrayBuffer>) => new Float32Array(map.buffer);

/** 雲の地図と、描画で使うテクスチャを焼く。時間がかかるので、cloudWorker.ts から呼ぶ */
export function runBakeJob(job: BakeJob): Uint8Array<ArrayBuffer>[] {
  switch (job.kind) {
    case 'noise':
      return [noiseData()];
    case 'paper':
      return [paperData(job.size)];
    case 'puffs': {
      const { near, far } = puffInstances(job.field, job.view);
      return [near, far].flatMap(({ matrices, clouds, heights }) => [bytes(matrices), bytes(clouds), bytes(heights)]);
    }
    case 'volume':
      return [
        distanceVolume(job.field, job.x, job.z),
        skipMap(job.field, job.x, job.z),
        baseMap(job.field, job.x, job.z),
        bulkVolume(job.field, job.x, job.z),
      ];
    case 'shadow':
      return [shadowMap(job.field, job.x, job.z, job.size, job.texels)];
  }
}
