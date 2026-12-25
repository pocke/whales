import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildWhaleMesh } from '../whale/buildMesh';
import { individualOf } from '../whale/individual';
import type { LoadedMesh, WhaleMeshes } from '../whale/loadMesh';
import { createLighting } from './material';
import { createWhaleView, type WhaleInstance } from './whale';

const whale: WhaleInstance = {
  individual: individualOf('humpback', 1),
  position: { x: 0, y: 0, z: 0 },
  yaw: 0,
  pitch: 0,
  roll: 0,
  swimPhase: 0,
  swimStrength: 1,
  turnBend: 0,
  opacity: 1,
  lod: 'far',
};
const viewpoint = { x: 0, y: 0, z: 30 };
const lighting = () => createLighting({ x: 0, y: 1, z: 0 });

const loadedMeshes = (): WhaleMeshes => {
  const loaded: LoadedMesh = { mesh: buildWhaleMesh('humpback', 'adult', 'far'), milliseconds: 0 };
  return { get: () => loaded, load: () => Promise.resolve(loaded), onLoad: () => {} };
};

const geometryOf = (object: THREE.Object3D) => (object.children[0] as THREE.Mesh).geometry;

/** three は geometry の dispose の時点で付いている属性の GL バッファを消す */
function deletedOnDispose(geometry: THREE.BufferGeometry) {
  const names: string[] = [];
  geometry.addEventListener('dispose', () => {
    names.push(...Object.keys(geometry.attributes), ...(geometry.index ? ['index'] : []));
  });
  return names;
}

const OWN = ['iExtra', 'iPlace', 'iQuat', 'iShape', 'iSwim', 'iTraits'];

describe('createWhaleView', () => {
  it('keeps the shared vertex buffers when a batch grows', () => {
    const view = createWhaleView(lighting(), 'pictureBook', loadedMeshes());
    view.draw([whale], viewpoint);
    const deleted = deletedOnDispose(geometryOf(view.object));
    view.draw([whale, whale, whale], viewpoint);
    expect(deleted.sort()).toEqual(OWN);
  });

  it('keeps the shared vertex buffers when the view is disposed', () => {
    const view = createWhaleView(lighting(), 'pictureBook', loadedMeshes());
    view.draw([whale], viewpoint);
    const deleted = deletedOnDispose(geometryOf(view.object));
    view.dispose();
    expect(deleted.sort()).toEqual(OWN);
    expect(view.object.children).toHaveLength(0);
  });

  it('asks again for a mesh that failed, but not on every frame forever', async () => {
    let calls = 0;
    const meshes: WhaleMeshes = {
      get: () => undefined,
      load: () => {
        calls++;
        return Promise.reject(new Error('boom'));
      },
      onLoad: () => {},
    };
    const view = createWhaleView(lighting(), 'pictureBook', meshes);
    const original = console.error;
    console.error = () => {};
    try {
      for (let frame = 0; frame < 10; frame++) {
        view.draw([whale], viewpoint);
        await new Promise((done) => setTimeout(done));
      }
    } finally {
      console.error = original;
    }
    expect(calls).toBe(3);
  });
});
