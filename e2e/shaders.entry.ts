import * as THREE from 'three';
import { createLighting } from '../src/render/material';
import { createMotes } from '../src/render/motes';
import { createRenderer } from '../src/render/renderer';
import { createRings } from '../src/render/rings';
import { createSpouts } from '../src/render/spouts';
import { STYLES } from '../src/render/style';
import { createWhaleView, type WhaleInstance } from '../src/render/whale';
import { buildWhaleMesh } from '../src/whale/buildMesh';
import { createAbilities } from '../src/sim/ability';
import { createChorus } from '../src/sim/chorus';
import { createSpoutPool } from '../src/sim/spouts';
import { individualOf } from '../src/whale/individual';
import type { WhaleMeshes } from '../src/whale/loadMesh';
import { SPECIES, SPECIES_IDS } from '../src/whale/species';

const renderer = createRenderer(document.body.appendChild(document.createElement('canvas')));
renderer.resize(64, 64, 1);

const meshes: WhaleMeshes = {
  get: (species, variant) => ({ mesh: buildWhaleMesh(species, variant, 'far'), milliseconds: 0 }),
  load: () => Promise.reject(new Error('every mesh is already there')),
  onLoad: () => {},
};

const whales = SPECIES_IDS.flatMap((species) =>
  SPECIES[species].variants.map((variant): WhaleInstance => {
    const individual = { ...individualOf(species, 1), variant: variant.id };
    const pose = { yaw: 0, pitch: 0, roll: 0, swimPhase: 0, swimStrength: 1, turnBend: 0, opacity: 0.5 };
    return { ...pose, individual, position: { x: 0, y: 0, z: 0 }, lod: 'far' };
  }),
);

const blows = createSpoutPool();
blows[0].start = 0;
const [ring] = createChorus(1).rings;
ring.start = 0;
const { motes: grains } = createAbilities(1);
Object.assign(grains[0], { born: 0, life: 2, size: 1 });

let drawn = 0;
for (const style of STYLES) {
  const lighting = createLighting(style);
  const view = createWhaleView(lighting, style, meshes);
  view.draw(whales, { x: 0, y: 0, z: 40 });
  const spouts = createSpouts(lighting, style);
  spouts.draw(blows, 1, { x: 0, z: 0 });
  const rings = createRings(lighting, style);
  rings.draw([ring], 1, { x: 0, z: 0 }, { x: 0, y: 0, z: 40 });
  const motes = createMotes(lighting, style);
  motes.draw(grains, 1, { x: 0, z: 0 });
  const scene = new THREE.Scene().add(view.object, spouts.object, rings.object, motes.object);
  scene.traverseVisible((object) => void (drawn += object instanceof THREE.Mesh ? 1 : 0));
  renderer.render({ scene }, { position: { x: 0, y: 0, z: 40 }, target: { x: 0, y: 0, z: 0 } } as never);
}
document.body.dataset.compiled = String(drawn);
