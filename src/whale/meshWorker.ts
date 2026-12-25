import { HUMPBACK_MESH, humpbackSdf } from './humpback';
import { surfaceNets, type MeshData } from './surfaceNets';

export type BuiltMesh = MeshData & { milliseconds: number };

const started = performance.now();
const { min, max, cell, minThickness } = HUMPBACK_MESH;
const mesh = surfaceNets(humpbackSdf(minThickness), min, max, cell);
const message: BuiltMesh = { ...mesh, milliseconds: performance.now() - started };
postMessage(message, { transfer: [mesh.positions.buffer, mesh.normals.buffer, mesh.indices.buffer] as ArrayBuffer[] });
