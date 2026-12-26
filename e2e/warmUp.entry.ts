import * as THREE from 'three';
import { createLighting } from '../src/render/material';
import { createRealisticClouds } from '../src/render/realisticClouds';

const renderer = new THREE.WebGLRenderer();
const camera = new THREE.PerspectiveCamera();
const gl = renderer.getContext();

// 先回りの用意 (rift.ts) と同じく、描き先の 1 画素の複製に描く
const results = createRealisticClouds(createLighting('realistic'))
  .passes!()
  .map(({ object, target }) => {
    const scratch = target!.clone();
    scratch.setSize(1, 1);
    renderer.setRenderTarget(scratch);
    renderer.render(object, camera);
    renderer.setRenderTarget(null);
    scratch.dispose();
    return gl.getError();
  });
document.body.dataset.warmUp = JSON.stringify(results);
