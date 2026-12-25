import * as THREE from 'three';
import type { Chorus } from '../sim/chorus';
import type { Herd, Npc } from '../sim/herd';
import type { World } from '../sim/world';
import type { Individual } from '../whale/individual';
import type { WhaleMeshes } from '../whale/loadMesh';
import { createClouds } from './clouds';
import { createLighting } from './material';
import { createRings } from './rings';
import { createSky } from './sky';
import { createSpouts } from './spouts';
import type { StyleId } from './style';
import { createTerrainView } from './terrain';
import type { TerrainSource } from './terrainSource';
import { createInstance, createWhaleView, writeNpc, writePlayer, type WhaleInstance } from './whale';

export function createPictureBook(
  player: () => Individual,
  meshes: WhaleMeshes,
  terrainSource: TerrainSource,
  style: StyleId,
) {
  const scene = new THREE.Scene();
  const lighting = createLighting(style);
  const whales = createWhaleView(lighting, style, meshes);
  const spouts = createSpouts(lighting, style);
  const rings = createRings(lighting, style);
  const terrain = createTerrainView(lighting, style, terrainSource);
  const sky = createSky(lighting, style);
  const clouds = createClouds(lighting, style);
  scene.add(sky.mesh, terrain.object, clouds.object, whales.object, spouts.object, rings.object);

  const own = createInstance(player());
  const instances = new WeakMap<Npc, WhaleInstance>();
  const list: WhaleInstance[] = [];
  return {
    scene,
    tonemap: style === 'realistic',
    settleFrames: clouds.settleFrames,
    prepare(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
      sky.prepare(renderer, camera);
      clouds.prepare(renderer, camera);
    },
    composite: clouds.composite,
    warmUpTargets: () => whales.warmUpTargets().add(spouts.warmUpTarget(), rings.warmUpTarget()),
    preload: () => whales.preload(),
    update(state: World, herd: Herd, chorus: Chorus, camera: THREE.Camera) {
      own.individual = player();
      let count = 0;
      list[count++] = writePlayer(own, state.whale);
      for (const pod of herd.pods) {
        for (const npc of pod.whales) {
          let instance = instances.get(npc);
          if (!instance) instances.set(npc, (instance = createInstance(npc.individual)));
          list[count++] = writeNpc(instance, npc, state.origin);
        }
      }
      list.length = count;
      whales.draw(list, camera.position, camera);
      spouts.draw(herd.spouts, herd.time, state.origin);
      rings.draw(chorus.rings, herd.time, state.origin, camera.position);
      terrain.update(state);
      sky.update(state);
      clouds.update(state);
    },
  };
}
