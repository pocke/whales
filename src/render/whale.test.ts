import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildWhaleMesh } from '../whale/buildMesh';
import { individualOf } from '../whale/individual';
import type { LoadedMesh, WhaleMeshes } from '../whale/loadMesh';
import { createWhale } from '../sim/flight';
import { createSwap } from '../sim/swap';
import { createLighting } from './material';
import { noiseLattice } from './noiseLattice';
import { createInstance, createWhaleView, lodFor, writePlayer, writeSwimmer, type WhaleInstance } from './whale';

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
const lighting = () => createLighting();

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
  it.each(['pictureBook', 'watercolor', 'realistic'] as const)(
    'reads the %s skin patterns from the shared lattice texture, except for the bump height',
    (style) => {
      const height = /k\.bump|\b(cluster|barnacle|ripple|thin)\b/;
      for (const { mesh } of createWhaleView(lighting(), style, loadedMeshes()).samples()) {
        const { uniforms, fragmentShader } = mesh.material as THREE.ShaderMaterial;
        expect(uniforms.noiseLattice!.value).toBe(noiseLattice());
        const lines = fragmentShader.split('struct Skin')[1]!.split('\n');
        // マッコウのしわの座標を揺らす bend は、名前が同じ傷の bend と違って凹凸に効く
        const hashed = lines.filter((line) => line.includes('noise3(') && !line.includes('q * 23. + 3.'));
        expect(hashed.filter((line) => !height.test(line))).toEqual([]);
        expect(lines.filter((line) => line.includes('latticeNoise(') && height.test(line))).toEqual([]);
      }
    },
  );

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

  it('asks for a mesh once, leaving retries to the loader', async () => {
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
    expect(calls).toBe(1);
  });

  it('does not draw whales outside the camera frustum', () => {
    const view = createWhaleView(lighting(), 'pictureBook', loadedMeshes());
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 2, 40000);
    camera.position.set(0, 0, 30);
    camera.updateMatrixWorld();
    const at = (x: number, y: number, z: number): WhaleInstance => ({ ...whale, position: { x, y, z } });
    view.draw([at(0, 0, 0), at(0, 0, 100), at(500, 0, 0), at(0, -500, 0), at(30, 0, 0)], viewpoint, camera);
    expect((geometryOf(view.object) as THREE.InstancedBufferGeometry).instanceCount).toBe(2);
    view.draw([at(0, 0, 100)], viewpoint, camera);
    expect(view.object.children.every((child) => !child.visible)).toBe(true);
  });

  it('asks for the mesh of a whale outside the view, so that it is there when the camera turns', () => {
    const asked: string[] = [];
    const meshes: WhaleMeshes = {
      get: () => undefined,
      load: (species, _, lod) => {
        asked.push(`${species} ${lod}`);
        return new Promise(() => {});
      },
      onLoad: () => {},
    };
    const view = createWhaleView(lighting(), 'pictureBook', meshes);
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 2, 40000);
    camera.position.set(0, 0, 30);
    camera.updateMatrixWorld();
    view.draw([{ ...whale, position: { x: 0, y: 0, z: 100 } }], viewpoint, camera);
    expect(asked).toEqual(['humpback far']);
  });

  it('can ask for the far mesh of every variant ahead of time', () => {
    const asked: string[] = [];
    const meshes: WhaleMeshes = {
      get: () => undefined,
      load: (species, variant, lod) => {
        asked.push(`${species} ${variant} ${lod}`);
        return new Promise(() => {});
      },
      onLoad: () => {},
    };
    createWhaleView(lighting(), 'pictureBook', meshes).preload();
    expect(asked).toHaveLength(7);
    expect(asked.every((key) => key.endsWith(' far'))).toBe(true);
  });

  // 画風を切り替えた先は far を頼まないので、先読みが無いとローポリのメッシュで代わりに描く
  it('preloads the far meshes too when the game starts in the low poly style', () => {
    const asked: string[] = [];
    const meshes: WhaleMeshes = {
      get: (species, variant, lod) => {
        asked.push(`${species} ${variant} ${lod}`);
        return undefined;
      },
      load: () => Promise.reject(new Error()),
      onLoad: () => {},
    };
    createWhaleView(lighting(), 'lowPoly', meshes).preload();
    expect(asked.filter((key) => key.endsWith(' far'))).toHaveLength(7);
    expect(asked.filter((key) => key.endsWith(' lowPoly'))).toHaveLength(7);
  });

  it('has a material ready to compile for every species and variant before any whale is drawn', () => {
    const view = createWhaleView(lighting(), 'pictureBook', loadedMeshes());
    const targets = view.warmUpTargets().children as THREE.Mesh[];
    const prepared = targets.map((child) => child.material);
    // three は normal 属性の有無でも別のシェーダーを作る
    expect(targets.every((child) => child.geometry.hasAttribute('normal'))).toBe(true);
    // 予熱では実際に描くので、視界の外として省かれないようにする
    expect(targets.every((child) => !child.frustumCulled && child.visible)).toBe(true);
    view.draw([whale], viewpoint);
    expect(prepared).toHaveLength(7);
    expect(prepared).toContain((view.object.children[0] as THREE.Mesh).material);
  });
});

describe('lodFor', () => {
  it('chooses by distance in body lengths', () => {
    expect([lodFor(90, 10), lodFor(200, 10), lodFor(500, 10), lodFor(200, 26)]).toEqual(['near', 'mid', 'far', 'near']);
  });

  it('keeps the previous level around a boundary', () => {
    expect(lodFor(105, 10, 'near')).toBe('near');
    expect(lodFor(105, 10, 'mid')).toBe('mid');
    expect(lodFor(420, 10, 'mid')).toBe('mid');
    expect(lodFor(420, 10, 'far')).toBe('far');
    expect(lodFor(115, 10, 'near')).toBe('mid');
    expect(lodFor(95, 10, 'mid')).toBe('near');
  });
});

describe('writePlayer', () => {
  it('widens the beat of the kicking tail and tells the body how hard it kicks', () => {
    const own = createInstance(individualOf('humpback', 1));
    const state = createWhale();
    const usual = writePlayer(own, state).swimStrength;
    state.kick.amount = 0.8;
    state.kick.brace = 0.5;
    own.extra = [0.5, 0, 0, 0];
    expect(writePlayer(own, state).swimStrength).toBeGreaterThan(usual * 1.2);
    expect(own.extra).toEqual([0.5, 0, 0, 0.5]);
  });
});

describe('writeSwimmer', () => {
  const state = createWhale();
  state.position = { x: 10, y: 120, z: 20 };
  state.yaw = Math.PI / 2;
  const member = createSwap(individualOf('orca', 1), { lookYaw: 0, swimPhase: 3 }).members[0]!;

  it('puts the whale ahead of or behind the spot, along the way it faces', () => {
    member.offset = -40;
    const instance = writeSwimmer(createInstance(member.individual), member, state);

    expect(instance.position.x).toBeCloseTo(10);
    expect(instance.position.z).toBeCloseTo(-20);
    expect(instance.swimPhase).toBe(3);
  });

  it('draws its own tail beat, fading and body brace', () => {
    member.offset = 0;
    const usual = writeSwimmer(createInstance(member.individual), member, state).swimStrength;
    Object.assign(member, { opacity: 0.5, drive: 1 });
    Object.assign(member.kick, { amount: 1, brace: 0.7 });
    const instance = writeSwimmer(createInstance(member.individual), member, state);

    expect(instance.swimStrength).toBeGreaterThan(usual);
    expect(instance.opacity).toBe(0.5);
    expect(instance.extra![3]).toBe(0.7);
    expect(state.position).toEqual({ x: 10, y: 120, z: 20 });
  });
});

describe('holding back a species whose shader is not ready', () => {
  const shown = (view: ReturnType<typeof createWhaleView>) => view.object.children.filter((child) => child.visible).length;

  it('leaves its whales out until it is let go', () => {
    const view = createWhaleView(lighting(), 'pictureBook', loadedMeshes());
    view.hold(new Set(['humpback']));
    view.draw([whale], viewpoint);
    expect(shown(view)).toBe(0);
    view.hold(new Set());
    view.draw([whale], viewpoint);
    expect(shown(view)).toBe(1);
  });

  it('tells the species drawn last time', () => {
    const view = createWhaleView(lighting(), 'pictureBook', loadedMeshes());
    view.draw([whale], viewpoint);
    expect([...view.drawnSpecies()]).toEqual(['humpback']);
    view.draw([], viewpoint);
    expect([...view.drawnSpecies()]).toEqual([]);
  });

  it('tells which species a material of a sample is for', () => {
    const view = createWhaleView(lighting(), 'pictureBook', loadedMeshes());
    const samples = view.samples();
    expect(new Set(samples.map((sample) => sample.species)).size).toBeGreaterThan(1);
    for (const { species, mesh } of samples) expect(view.speciesOf(mesh.material as THREE.Material)).toBe(species);
  });
});
