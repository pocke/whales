import * as THREE from 'three';
import type { Herd, Npc } from '../sim/herd';
import type { World } from '../sim/world';
import { createClouds } from './clouds';
import { createLighting } from './material';
import { createSea } from './sea';
import { createSky } from './sky';
import { createSpouts } from './spouts';
import type { Individual } from '../whale/individual';
import type { WhaleMeshes } from '../whale/loadMesh';
import { createInstance, createWhaleView, writeNpc, writePlayer, type WhaleInstance } from './whale';

export function createPictureBook(world: World, player: Individual, meshes: WhaleMeshes) {
  const scene = new THREE.Scene();
  const lighting = createLighting(world.sunDirection);
  const whales = createWhaleView(lighting, 'pictureBook', meshes);
  const spouts = createSpouts(lighting, 'pictureBook');
  const sea = createSea(lighting);
  const clouds = createClouds(lighting);
  scene.add(createSky(lighting), sea.mesh, clouds.mesh, whales.object, spouts.object);

  const own = createInstance(player);
  const instances = new WeakMap<Npc, WhaleInstance>();
  const list: WhaleInstance[] = [];
  return {
    scene,
    warmUpTargets: () => whales.warmUpTargets().add(spouts.warmUpTarget()),
    preload: () => whales.preload(),
    update(state: World, herd: Herd, camera: THREE.Camera) {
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
      sea.update(state);
      clouds.update(state);
    },
  };
}
