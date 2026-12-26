import * as THREE from 'three';
import { createLighting } from '../src/render/material';
import { createGouache } from '../src/render/gouache';
import { createMotes } from '../src/render/motes';
import { createRealisticSplash } from '../src/render/realisticSplash';
import { createRenderer } from '../src/render/renderer';
import { createSplash } from '../src/render/splash';
import { createWildlifeView } from '../src/render/wildlife';
import { createWildlife, moveWildlife } from '../src/sim/wildlife';
import { createRings } from '../src/render/rings';
import { createSpouts } from '../src/render/spouts';
import { STYLES, type StyleId } from '../src/render/style';
import { createUnderwater } from '../src/render/underwater';
import { createWatercolor } from '../src/render/watercolor';
import { createWhaleView, type WhaleInstance } from '../src/render/whale';
import { buildWhaleMesh } from '../src/whale/buildMesh';
import { createAbilities } from '../src/sim/ability';
import { createChorus } from '../src/sim/chorus';
import { createSeabed } from '../src/sim/seabed';
import { createSpoutPool } from '../src/sim/spouts';
import { createWaterFx, stepWaterFx } from '../src/sim/waterFx';
import { createWorld } from '../src/sim/world';
import { individualOf } from '../src/whale/individual';
import type { WhaleMeshes } from '../src/whale/loadMesh';
import { SPECIES, SPECIES_IDS } from '../src/whale/species';

// 水彩は紙を Worker に頼む。まとめ読みした部品からは Worker を起動できず、コンパイルの確認に中身は要らない
window.Worker = class {
  postMessage() {}
  terminate() {}
} as unknown as typeof Worker;

const renderer = createRenderer(document.body.appendChild(document.createElement('canvas')));
renderer.resize(64, 64, 1);

const meshesFor = (style: StyleId): WhaleMeshes => ({
  get: (species, variant) => ({ mesh: buildWhaleMesh(species, variant, style === 'lowPoly' ? 'lowPoly' : 'far'), milliseconds: 0 }),
  load: () => Promise.reject(new Error('every mesh is already there')),
  onLoad: () => {},
});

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

const fx = createWaterFx();
for (const y of [1, -1]) stepWaterFx(fx, [{ id: 0, x: 0, y, z: 0, vy: -10, length: 14, yaw: 0, pitch: 0, speed: 8 }], 0.1);
// 水中の物は、カメラが水中にあるときに描く
const diver = new THREE.PerspectiveCamera();
diver.position.set(0, -5, 0);

let drawn = 0;
const source = new THREE.WebGLRenderTarget(64, 64, { depthTexture: new THREE.DepthTexture(64, 64, THREE.FloatType) });
for (const light of [false, true]) {
  createGouache(() => ({ light }))(renderer.webgl, renderer.camera, source);
  drawn++;
}
for (const style of STYLES) {
  const lighting = createLighting(style);
  const view = createWhaleView(lighting, style, meshesFor(style));
  view.draw(whales, { x: 0, y: 0, z: 40 });
  const spouts = createSpouts(lighting, style);
  spouts.draw(blows, 1, { x: 0, z: 0 });
  const splash = (style === 'realistic' ? createRealisticSplash : createSplash)(lighting, style, fx);
  splash.draw({ x: 0, z: 0 }, 0, { x: 0, y: 0, z: 40 });
  const wildlife = createWildlife(1);
  moveWildlife(wildlife, { x: 0, y: 100, z: 0, length: 14 }, [], () => 0, 0.1);
  const creatures = createWildlifeView(lighting, style, wildlife);
  creatures.draw({ x: 0, z: 0 }, 1, { x: 0, y: 0, z: 40 });
  const underwater = createUnderwater(lighting, style, createSeabed(() => -30));
  underwater.update(createWorld(), diver);
  const rings = createRings(lighting, style);
  rings.draw([ring], 1, { x: 0, z: 0 }, { x: 0, y: 0, z: 40 });
  const motes = createMotes(lighting, style);
  motes.draw(grains, 1, { x: 0, z: 0 });
  const scene = new THREE.Scene().add(view.object, spouts.object, splash.object, creatures.object, underwater.object, rings.object, motes.object);
  scene.traverseVisible((object) => void (drawn += object instanceof THREE.Mesh ? 1 : 0));
  const state = { position: { x: 0, y: 0, z: 40 }, target: { x: 0, y: 0, z: 0 } } as never;
  renderer.render({ scene }, state);
  if (style === 'watercolor') {
    let light = false;
    const { composite } = createWatercolor(() => ({ light }));
    for (light of [false, true, false]) renderer.render({ scene, composite }, state);
  }
}
document.body.dataset.compiled = String(drawn);
