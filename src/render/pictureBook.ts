import * as THREE from 'three';
import type { World } from '../sim/world';
import { createClouds } from './clouds';
import { createLighting } from './material';
import { createSea } from './sea';
import { createSky } from './sky';
import { createWhaleView } from './whale';

export function createPictureBook(world: World) {
  const scene = new THREE.Scene();
  const lighting = createLighting(world.sunDirection);
  const whale = createWhaleView(lighting);
  const sea = createSea(lighting);
  const clouds = createClouds(lighting);
  scene.add(createSky(lighting), sea.mesh, clouds.mesh, whale.mesh);
  return {
    scene,
    setWhaleMesh: whale.setMesh,
    update(state: World) {
      whale.update(state);
      sea.update(state);
      clouds.update(state);
    },
  };
}
