import * as THREE from 'three';
import { createPictureBook } from '../src/render/pictureBook';
import { createRenderer } from '../src/render/renderer';
import { createRiftPortal } from '../src/render/rift';
import { STYLES } from '../src/render/style';
import { createTerrainSource } from '../src/render/terrainSource';
import { createAbilities } from '../src/sim/ability';
import { createChorus } from '../src/sim/chorus';
import { createTerrain } from '../src/sim/terrain';
import { createWaterStage } from '../src/sim/waterStage';
import { individualOf } from '../src/whale/individual';
import { buildWhaleMesh } from '../src/whale/buildMesh';
import type { WhaleMeshes } from '../src/whale/loadMesh';

declare const shadersMade: [site: string, material: THREE.Material][];

// 地形や水彩の紙は Worker に頼む。まとめ読みした部品からは Worker を起動できず、コンパイルの確認に中身は要らない
window.Worker = class {
  postMessage() {}
  terminate() {}
} as unknown as typeof Worker;

const renderer = createRenderer(document.body.appendChild(document.createElement('canvas')));
renderer.resize(64, 64, 1);

const meshes: WhaleMeshes = {
  get: (species, variant) => ({ mesh: buildWhaleMesh(species, variant, 'far'), milliseconds: 0 }),
  load: () => Promise.reject(new Error('every mesh is already there')),
  onLoad: () => {},
};
const terrain = createTerrainSource(createTerrain(1), 1);
const compile = (object: THREE.Object3D) => renderer.webgl.compile(object, renderer.camera);

for (const style of STYLES) {
  const view = createPictureBook(
    () => individualOf('humpback', 1),
    meshes,
    terrain,
    style,
    createWaterStage(),
    createChorus(1),
    createAbilities(1),
  );
  // 材質が使う物の種類 (インスタンス描画かどうか) でシェーダーが変わるので、まず実際の物でコンパイルする
  compile(view.scene);
  compile(view.warmUpTargets());
}
const portal = createRiftPortal(renderer.webgl.capabilities.reversedDepthBuffer);

// 止まる環境かを調べる小さなシェーダーは、呼んだときに作る
void portal.probe(renderer.webgl, renderer.camera).then(() => {
  // 画面全体の処理のように、場面に置かれていない材質は、平面に貼ってコンパイルする
  const plane = new THREE.PlaneGeometry();
  for (const [, material] of shadersMade) {
    if (!renderer.webgl.properties.has(material)) compile(new THREE.Mesh(plane, material));
  }
  // リンクの失敗は、uniform を初めて読むときにコンソールへ出る
  for (const program of renderer.webgl.info.programs ?? []) program.getUniforms();

  document.body.dataset.sites = JSON.stringify([...new Set(shadersMade.map(([site]) => site))]);
});
