import { describe, expect, it } from 'vitest';
import { runBakeJob } from './cloudBake';
import { distanceVolume, shadowMap, skipMap } from './cloudMaps';
import { addCloud, createCloudField, setCloudStrength } from './clouds';
import { noiseData } from './noiseData';

/** Worker へ渡すと、複製されたものが届く */
const edited = () => {
  const field = createCloudField();
  const id = addCloud(field, { x: 0, z: 0, base: 800, puffs: [{ x: 0, y: 900, z: 0, radius: 200 }] });
  setCloudStrength(field, id, 0.5);
  return field;
};

describe('a job run in the cloud worker', () => {
  it('bakes the distance volume and the skip map from a copy of the field', () => {
    const result = runBakeJob(structuredClone({ kind: 'volume' as const, field: edited(), x: 100, z: 200 }));
    expect(result[0]).toEqual(distanceVolume(edited(), 100, 200));
    expect(result[1]).toEqual(skipMap(edited(), 100, 200));
  });

  it('bakes the shadow map', () => {
    const [map] = runBakeJob({ kind: 'shadow', field: edited(), x: 0, z: 0, size: 4000, texels: 32 });
    expect(map).toEqual(shadowMap(edited(), 0, 0, 4000, 32));
  });

  it('makes the noise', () => {
    expect(runBakeJob({ kind: 'noise' })[0]).toEqual(noiseData());
  });
});
