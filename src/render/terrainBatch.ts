import * as THREE from 'three';
import { chunkSize, TEXELS } from '../sim/terrainChunk';
import { MAX_LEVEL, morphRange } from '../sim/terrainLod';
import { chunkOffset, patternOffset } from '../sim/terrainPlacement';
import type { World } from '../sim/world';
import type { Lighting } from './material';
import type { DrawChunk, TerrainSource } from './terrainSource';

/**
 * 1 辺を cells 分割した格子。position は (テクセル番号 x, テクセル番号 z, すそなら 1)。
 * 対角線は、1 段粗い格子の対角線と同じ向きにする。
 */
export function chunkGrid(cells: number, skirt: boolean) {
  const step = TEXELS / cells;
  const row = cells + 1;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) positions.push(i * step, j * step, 0);
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * row + i;
      indices.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
  if (skirt) {
    // 上から見て時計回りに縁をたどると、側面の表が外を向く
    const edge: [number, number][] = [];
    for (let i = 0; i < cells; i++) edge.push([i, 0]);
    for (let j = 0; j < cells; j++) edge.push([cells, j]);
    for (let i = cells; i > 0; i--) edge.push([i, cells]);
    for (let j = cells; j > 0; j--) edge.push([0, j]);
    const bottom = positions.length / 3;
    for (const [i, j] of edge) positions.push(i * step, j * step, 1);
    edge.forEach(([i, j], k) => {
      const next = (k + 1) % edge.length;
      const [ni, nj] = edge[next]!;
      const top = j * row + i;
      const nextTop = nj * row + ni;
      indices.push(top, nextTop, bottom + k, nextTop, bottom + next, bottom + k);
    });
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.instanceCount = 0;
  return geometry;
}

/** 画風ごとに 1 組作り、そのメッシュで共有する uniform */
export function createTerrainUniforms(lighting: Lighting, source: TerrainSource) {
  const morph = Array.from({ length: MAX_LEVEL + 1 }, (_, level) => {
    const { start, end } = morphRange(level, source.splitFactor);
    return new THREE.Vector2(start, end);
  });
  return {
    ...lighting,
    heightMap: { value: source.heights },
    detailMap: { value: source.detail },
    morphRanges: { value: morph },
    patternOffset: { value: new THREE.Vector2() },
    time: { value: 0 },
  };
}

export type TerrainUniforms = ReturnType<typeof createTerrainUniforms>;

export function updateTerrainUniforms(uniforms: TerrainUniforms, world: World) {
  const pattern = patternOffset(world.origin);
  uniforms.patternOffset.value.set(pattern.x, pattern.z);
  uniforms.time.value = world.time;
}

/** チャンクの位置と高さの層を読み、頂点の高さを決める GLSL */
export const CHUNK_VERTEX = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray heightMap;
uniform sampler2D instances;
struct Chunk { vec2 offset; float level; int layer; float size; };
Chunk chunk() {
  vec4 a = texelFetch(instances, ivec2(gl_InstanceID, 0), 0);
  return Chunk(a.xy, a.z, int(a.w), ${chunkSize(0)}. * exp2(a.z));
}`;

/**
 * 条件を満たすチャンクだけを 1 回の描画にまとめる。
 * 視錐台の外のチャンクは、描くカメラごとに除く。
 */
export function createBatch(
  source: TerrainSource,
  origin: { x: number; z: number },
  geometry: THREE.InstancedBufferGeometry,
  material: THREE.ShaderMaterial,
  heightRange: (chunk: DrawChunk) => [number, number],
  visible: (chunk: DrawChunk, camera: THREE.Camera) => boolean,
  /** 置く四角 (origin からの座標) が分かってから、描かないと決める */
  lost: (x: number, z: number, size: number, camera: THREE.Camera) => boolean = () => false,
) {
  const data = new Float32Array(source.capacity * 4);
  const instances = new THREE.DataTexture(data, source.capacity, 1, THREE.RGBAFormat, THREE.FloatType);
  instances.needsUpdate = true;
  material.uniforms['instances'] = { value: instances };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  const frustum = new THREE.Frustum();
  const matrix = new THREE.Matrix4();
  const box = new THREE.Box3();
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix, camera.coordinateSystem, camera.reversedDepth);
    const { draw } = source;
    let end = 0;
    let changed = false;
    const write = (value: number) => {
      if (data[end] !== value) {
        data[end] = value;
        changed = true;
      }
      end++;
    };
    for (let i = 0; i < draw.length; i++) {
      const chunk = draw[i]!;
      if (!visible(chunk, camera)) continue;
      const size = chunkSize(chunk.level);
      const { x, z } = chunkOffset(chunk, origin);
      if (lost(x, z, size, camera)) continue;
      // 分割代入は配列のイテレータを確保する
      const range = heightRange(chunk);
      box.min.set(x, range[0], z);
      box.max.set(x + size, range[1], z + size);
      if (!frustum.intersectsBox(box)) continue;
      write(x);
      write(z);
      write(chunk.level);
      write(chunk.slot);
    }
    geometry.instanceCount = end / 4;
    if (changed) instances.needsUpdate = true;
    material.uniformsNeedUpdate = true;
  };
  return mesh;
}
