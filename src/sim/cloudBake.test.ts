import { describe, expect, it } from 'vitest';
import { asFloats, runBakeJob } from './cloudBake';
import { baseMap, bulkVolume, distanceVolume, shadowMap, skipMap } from './cloudMaps';
import { addCloud, createCloudField, setCloudStrength } from './clouds';
import { noiseData } from './noiseData';
import { paperData } from './paper';
import { puffInstances } from './puffInstances';

/** Worker へ渡すと、複製されたものが届く */
const edited = () => {
  const field = createCloudField();
  const id = addCloud(field, { x: 0, z: 0, base: 800, puffs: [{ x: 0, y: 900, z: 0, radius: 200 }] });
  setCloudStrength(field, id, 0.5);
  return field;
};

describe('a job run in the cloud worker', () => {
  it('generates the paper texture of the requested size', () => {
    expect(runBakeJob({ kind: 'paper', size: 64 })).toEqual([paperData(64)]);
  });

  it('bakes the distance volume and the skip map from a copy of the field', () => {
    const result = runBakeJob(structuredClone({ kind: 'volume' as const, field: edited(), x: 100, z: 200 }));
    expect(result[0]).toEqual(distanceVolume(edited(), 100, 200));
    expect(result[1]).toEqual(skipMap(edited(), 100, 200));
    expect(result[2]).toEqual(baseMap(edited(), 100, 200));
    expect(result[3]).toEqual(bulkVolume(edited(), 100, 200));
  });

  it('bakes the shadow map', () => {
    const [map] = runBakeJob({ kind: 'shadow', field: edited(), x: 0, z: 0, size: 4000, texels: 32 });
    expect(map).toEqual(shadowMap(edited(), 0, 0, 4000, 32));
  });

  it('lays out the puffs so that they can be read back as floats', () => {
    const view = { x: 0, y: 900, z: 0, radius: 12_500, nearRadius: 3000, nearCapacity: 100, farCapacity: 100 };
    const { near, far } = puffInstances(edited(), view);
    const floats = runBakeJob({ kind: 'puffs', field: edited(), view }).map(asFloats);
    expect(floats).toEqual([near.matrices, near.clouds, near.heights, far.matrices, far.clouds, far.heights]);
  });

  it('makes the noise', () => {
    expect(runBakeJob({ kind: 'noise' })[0]).toEqual(noiseData());
  });
});
