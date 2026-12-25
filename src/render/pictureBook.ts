import * as THREE from 'three';
import type { World } from '../sim/world';
import { createClouds } from './clouds';
import { createLighting } from './material';
import { createSea } from './sea';
import { createSky } from './sky';
import type { Individual } from '../whale/individual';
import type { WhaleMeshes } from '../whale/loadMesh';
import type { Vec3 } from '../sim/flight';
import { createWhaleView, playerInstance } from './whale';

export function createPictureBook(world: World, player: Individual, meshes: WhaleMeshes) {
  const scene = new THREE.Scene();
  const lighting = createLighting(world.sunDirection);
  const whales = createWhaleView(lighting, 'pictureBook', meshes);
  const sea = createSea(lighting);
  const clouds = createClouds(lighting);
  scene.add(createSky(lighting), sea.mesh, clouds.mesh, whales.object);
  return {
    scene,
    update(state: World, viewpoint: Vec3) {
      whales.draw([playerInstance(state.whale, player)], viewpoint);
      sea.update(state);
      clouds.update(state);
    },
  };
}
