import { emptyGeometry, loftShape, type Geometry } from './loft';
import { buildLowPolyMesh } from './lowPolyMesh';
import { shapeField, type Shape } from './shape';
import { shapeOf, type SpeciesId } from './species';
import { surfaceNets, type MeshData } from './surfaceNets';
import { addTusk } from './tusk';

export const LODS = ['near', 'mid', 'far', 'lowPoly'] as const;
export type Lod = (typeof LODS)[number];

export interface WhaleMeshData extends MeshData {
  /** 頂点ごとに [胸びれ, 尾びれ, 背びれ, 牙] の重み */
  fins: Float32Array;
  /** 頂点ごとの塗り分け (lowPolyMesh.ts の PAINT)。ローポリのメッシュだけが持つ */
  paint?: Float32Array;
}

/** sdf は格子の間隔、loft は面の大きさを体長で割った値 */
const DETAIL = {
  near: { method: 'sdf', size: 1 / 190, tusk: [12, 140] },
  mid: { method: 'sdf', size: 1 / 70, tusk: [8, 60] },
  far: { method: 'loft', size: 1 / 13, tusk: [4, 4] },
} as const;

function normalsOf(positions: number[], indices: number[]) {
  const normals = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const u = [0, 1, 2].map((k) => positions[b + k] - positions[a + k]);
    const v = [0, 1, 2].map((k) => positions[c + k] - positions[a + k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) normals[i + k] += n[k];
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    for (let k = 0; k < 3; k++) normals[i + k] /= length;
  }
  return normals;
}

function fromGeometry({ positions, indices, fins }: Geometry): WhaleMeshData {
  return {
    positions: new Float32Array(positions),
    normals: normalsOf(positions, indices),
    indices: new Uint32Array(indices),
    fins: new Float32Array(fins),
  };
}

function fromSdf(shape: Shape, cell: number): WhaleMeshData {
  const { sdf, weights, min, max } = shapeField(shape, cell * 0.7);
  const low = min.map((v) => v - 2 * cell);
  const high = max.map((v) => v + 2 * cell);
  // z の標本を左右対称に置く
  const half = Math.ceil(Math.max(-low[2], high[2]) / cell);
  low[2] = -half * cell;
  high[2] = half * cell;
  const mesh = surfaceNets(sdf, low, high, cell, { skipFar: true, mirrorZ: true });
  const fins = new Float32Array((mesh.positions.length / 3) * 4);
  for (let i = 0; i < mesh.positions.length / 3; i++) {
    fins.set(weights(mesh.positions[3 * i], mesh.positions[3 * i + 1], mesh.positions[3 * i + 2]), 4 * i);
  }
  return { ...mesh, fins };
}

const join = (a: WhaleMeshData, b: WhaleMeshData): WhaleMeshData => {
  const offset = a.positions.length / 3;
  const concat = (x: Float32Array, y: Float32Array) => {
    const out = new Float32Array(x.length + y.length);
    out.set(x);
    out.set(y, x.length);
    return out;
  };
  const indices = new Uint32Array(a.indices.length + b.indices.length);
  indices.set(a.indices);
  indices.set(b.indices.map((i) => i + offset), a.indices.length);
  return {
    positions: concat(a.positions, b.positions),
    normals: concat(a.normals, b.normals),
    fins: concat(a.fins, b.fins),
    indices,
  };
};

export function buildWhaleMesh(species: SpeciesId, variant: string, lod: Lod): WhaleMeshData {
  if (lod === 'lowPoly') return buildLowPolyMesh(species, variant);
  const shape = shapeOf(species, variant);
  const detail = DETAIL[lod];
  const size = (lod === 'near' && shape.nearCells ? 1 / shape.nearCells : detail.size) * shape.length;
  const body =
    detail.method === 'sdf'
      ? fromSdf(shape, size)
      : fromGeometry(loftShape(shape, size, shape.length * (lod === 'far' ? 0.006 : 0.004)));
  if (!shape.tusk) return body;
  const tusk = emptyGeometry();
  const [sides, stations] = detail.tusk;
  addTusk(tusk, shape, sides, stations, lod !== 'far');
  return join(body, fromGeometry(tusk));
}
