import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLighting } from './material';
import { createRealisticClouds } from './realisticClouds';
import { createRiftPortal } from './rift';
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
    expect(dispose).toHaveBeenCalledTimes(5);
  });
});

describe('the ray march of the realistic clouds', () => {
  it('draws into one buffer and leaves splitting it to a later pass', () => {
    const [march, split] = createRealisticClouds(createLighting()).passes!();
    expect(march!.target!.textures).toHaveLength(1);
    expect(split!.target!.textures).toHaveLength(2);
  });
});

describe('the buffer behind the rift', () => {
  it('takes as many samples as the main render target', () => {
    let samples = 2;
    const portal = createRiftPortal(true, () => samples);
    const buffer = () => portal.pass({} as never, {} as never).buffer;
    expect(buffer().samples).toBe(2);
    const dispose = released();
    samples = 4;
    expect(buffer().samples).toBe(4);
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
