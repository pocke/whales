import * as THREE from 'three';
import type { Vec3 } from '../sim/flight';
import type { World } from '../sim/world';
import type { Individual } from '../whale/individual';
import type { WhaleMeshes } from '../whale/loadMesh';
import { createClouds } from './clouds';
import { createLighting } from './material';
import { createSky } from './sky';
import type { StyleId } from './style';
import { createTerrainView } from './terrain';
import type { TerrainSource } from './terrainSource';
import { createWhaleView, playerInstance } from './whale';

export function createPictureBook(
  world: World,
  player: Individual,
  meshes: WhaleMeshes,
  terrainSource: TerrainSource,
  style: StyleId,
) {
  const scene = new THREE.Scene();
  const lighting = createLighting(world.sunDirection);
  const whales = createWhaleView(lighting, style, meshes);
  const terrain = createTerrainView(lighting, style, terrainSource);
  const clouds = createClouds(lighting);
  scene.add(createSky(lighting), terrain.object, clouds.mesh, whales.object);
  return {
    scene,
    update(state: World, viewpoint: Vec3) {
      whales.draw([playerInstance(state.whale, player)], viewpoint);
      terrain.update(state);
      clouds.update(state);
    },
  };
}
