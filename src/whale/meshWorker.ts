import { buildWhaleMesh, type Lod, type WhaleMeshData } from './buildMesh';
import type { SpeciesId } from './species';

export interface MeshRequest {
  id: number;
  species: SpeciesId;
  variant: string;
  lod: Lod;
}

export type MeshResponse = { id: number } & (
  | { mesh: WhaleMeshData; milliseconds: number; error?: undefined }
  | { error: string }
);

onmessage = ({ data: { id, species, variant, lod } }: MessageEvent<MeshRequest>) => {
  const started = performance.now();
  try {
    const mesh = buildWhaleMesh(species, variant, lod);
    const message: MeshResponse = { id, mesh, milliseconds: performance.now() - started };
    postMessage(message, {
      transfer: [mesh.positions.buffer, mesh.normals.buffer, mesh.indices.buffer, mesh.fins.buffer, ...(mesh.paint ? [mesh.paint.buffer] : [])] as ArrayBuffer[],
    });
  } catch (error) {
    postMessage({ id, error: String(error) } satisfies MeshResponse);
  }
};
