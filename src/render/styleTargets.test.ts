import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLighting } from './material';
import { createRealisticClouds } from './realisticClouds';
import { createWatercolor } from './watercolor';

afterEach(() => vi.restoreAllMocks());

const released = () => vi.spyOn(THREE.WebGLRenderTarget.prototype, 'dispose');

describe('leaving a style', () => {
  it('gives back the buffers of the watercolor', () => {
    const dispose = released();
    createWatercolor().release();
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  it('gives back the buffers of the realistic clouds', () => {
    const dispose = released();
    createRealisticClouds(createLighting()).release!();
    expect(dispose).toHaveBeenCalledTimes(4);
  });
});
