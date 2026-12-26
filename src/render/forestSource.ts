import * as THREE from 'three';
import { CANOPY_SIZE, CANOPY_TEXEL, splatCanopy } from '../sim/canopy';
import { createCellRing } from '../sim/cellRing';
import { GRASS_CELL, TREE_CELL, TREE_STRIDE } from '../sim/forest';
import { createRefresh, type Viewpoint } from '../sim/refresh';
import type { ForestLayer, ForestRequest, ForestResult } from './forestWorker';
import type { TerrainSource } from './terrainSource';

export const TREE_RADIUS = 1800;
export const GRASS_RADIUS = 140;
const IN_FLIGHT = 3;
/** 影の地図の一辺の半分 */
const CANOPY_REACH = (CANOPY_SIZE * CANOPY_TEXEL) / 2;
/** これだけ動いたら、影の地図を描き直す */
const CANOPY_STEP = 128;
/** 樹冠の半径の、木の高さに対する割合。TREE_KINDS の順 */
const CROWN = [0.22, 0.36, 0.6, 0.3];

function createSource(terrain: TerrainSource) {
  const rings = {
    trees: createCellRing<Float32Array>(TREE_CELL, TREE_RADIUS, IN_FLIGHT),
    grass: createCellRing<Float32Array>(GRASS_CELL, GRASS_RADIUS, IN_FLIGHT),
  };
  const worker = new Worker(new URL('./forestWorker.ts', import.meta.url), { type: 'module' });
  const send = (message: ForestRequest) => worker.postMessage(message);
  send({ seed: terrain.terrain.seed });
  const request = (layer: ForestLayer, x: number, z: number) => {
    for (const { i, j } of rings[layer].want(x, z)) send({ layer, i, j });
  };
  let at = { x: 0, z: 0 };
  /** 最後に地図を描いた中心と、その後で地図の範囲に届いた升目の数 */
  let drawn = { x: 0, z: 0 };
  let arrived = 0;
  worker.onmessage = ({ data }: MessageEvent<ForestResult>) => {
    rings[data.layer].receive(data.i, data.j, data.data);
    const [x, z] = data.data;
    const reach = CANOPY_REACH + CANOPY_STEP + TREE_CELL * 1.5;
    if (data.layer === 'trees' && x !== undefined && Math.hypot(x - drawn.x, z! - drawn.z) <= reach) arrived++;
    request(data.layer, at.x, at.z);
    // 止まった絵 (写真モードなど) も描き直す
    terrain.onChange();
  };
  worker.onerror = (event) => console.error(event.message || 'forest worker failed');

  const map = new Uint8Array(CANOPY_SIZE ** 2);
  const texture = new THREE.DataTexture(map, CANOPY_SIZE, CANOPY_SIZE, THREE.RedFormat);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  /** canopyFrame は xy: 地図の角の位置 (原点からの相対座標), z: 1 / 一辺の長さ */
  const canopy = { canopyMap: { value: texture }, canopyFrame: { value: new THREE.Vector3(0, 0, 1 / (CANOPY_SIZE * CANOPY_TEXEL)) } };
  const corner = { x: 0, z: 0 };
  const shaded = createRefresh(CANOPY_STEP);

  /** 升目の 1 本目の木で、升目の遠さを見積もる */
  function nearCells(x: number, z: number, reach: number) {
    return [...rings.trees.cells()]
      .filter((data) => data.length > 0)
      .map((data) => ({ data, apart: Math.hypot(data[0]! - x, data[1]! - z) }))
      .filter(({ apart }) => apart <= reach + TREE_CELL * 1.5)
      .sort((a, b) => a.apart - b.apart)
      .map(({ data }) => data);
  }

  function drawCanopy(x: number, z: number, detail: number) {
    map.fill(0);
    corner.x = Math.floor(x / CANOPY_TEXEL) * CANOPY_TEXEL - CANOPY_REACH;
    corner.z = Math.floor(z / CANOPY_TEXEL) * CANOPY_TEXEL - CANOPY_REACH;
    for (const data of nearCells(x, z, CANOPY_REACH)) {
      for (let at = 0; at < data.length; at += TREE_STRIDE) {
        if (data[at + 7]! >= detail * 1.1) continue;
        if (Math.abs(data[at]! - x) > CANOPY_REACH || Math.abs(data[at + 1]! - z) > CANOPY_REACH) continue;
        splatCanopy(map, data[at]! - corner.x, data[at + 1]! - corner.z, data[at + 4]! * CROWN[data[at + 5]!]!);
      }
    }
    texture.needsUpdate = true;
  }

  return {
    rings,
    canopy,
    nearCells,
    /** 毎フレーム呼ぶ。地図は画風で共有するので、描き直したかもここで覚える */
    shade(at: Viewpoint, origin: { x: number; z: number }) {
      // 遠くの升目が届いても、カメラが少し動いただけでも、描き直さない
      if (shaded.due(arrived, { ...at, y: 0 })) {
        drawn = { x: at.x, z: at.z };
        drawCanopy(at.x, at.z, at.detail);
      }
      canopy.canopyFrame.value.x = corner.x - origin.x;
      canopy.canopyFrame.value.y = corner.z - origin.z;
    },
    /** 毎フレーム呼ぶ。座標はワールド座標 */
    stream(x: number, z: number) {
      at = { x, z };
      request('grass', x, z);
      request('trees', x, z);
    },
  };
}

const sources = new WeakMap<TerrainSource, ReturnType<typeof createSource>>();

/** 画風によらず共有する、木と草の配置 */
export function forestSource(terrain: TerrainSource) {
  let source = sources.get(terrain);
  if (!source) sources.set(terrain, (source = createSource(terrain)));
  return source;
}
