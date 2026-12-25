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
  player: () => Individual | null,
  meshes: WhaleMeshes,
  terrainSource: TerrainSource,
  style: StyleId,
) {
  const scene = new THREE.Scene();
  const lighting = createLighting(style);
  const whales = createWhaleView(lighting, style, meshes);
  const terrain = createTerrainView(lighting, style, terrainSource);
  const sky = createSky(lighting, style);
  const clouds = createClouds(lighting, style);
  scene.add(sky.mesh, terrain.object, clouds.object, whales.object);
  return {
    scene,
    tonemap: style === 'realistic',
    settleFrames: clouds.settleFrames,
    prepare(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
      sky.prepare(renderer, camera);
      clouds.prepare(renderer, camera);
    },
    composite: clouds.composite,
    update(state: World, viewpoint: Vec3) {
      const shown = player();
      whales.draw(shown ? [playerInstance(state.whale, shown)] : [], viewpoint);
      terrain.update(state);
      sky.update(state);
      clouds.update(state);
    },
  };
}
