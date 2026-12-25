import { describe, expect, it } from 'vitest';
import { createWaterFx } from '../sim/waterFx';
import { createLighting } from './material';
import { createSplash } from './splash';

describe('createSplash', () => {
  it('gives only meshes to warm up, which the rift disposes of one by one', () => {
    const splash = createSplash(createLighting('pictureBook'), 'pictureBook', createWaterFx());
    for (const sample of splash.warmUpTargets()) expect(sample).toHaveProperty('geometry');
  });
});
