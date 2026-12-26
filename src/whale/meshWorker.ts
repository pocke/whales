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
    const arrays = [mesh.positions, mesh.normals, mesh.indices, mesh.fins, mesh.paint];
    postMessage(message, {
      transfer: arrays.filter((array) => array !== undefined).map((array) => array.buffer as ArrayBuffer),
    });
  } catch (error) {
    postMessage({ id, error: String(error) } satisfies MeshResponse);
  }
};
