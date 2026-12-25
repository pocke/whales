import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createRiftPortal, punching, type RiftSide } from './rift';

const mesh = (name: string, parameters: THREE.ShaderMaterialParameters = {}) => {
  const object = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial(parameters));
  object.name = name;
  return object;
};

/** drawCurrent が描いた順に、物の名前と、そのときの合成のしかたを並べる */
function drawn() {
  const side = (...meshes: THREE.Mesh[]): RiftSide => {
    const clipped = new THREE.Group().add(...meshes);
    return { scene: new THREE.Scene().add(clipped), clipped } as unknown as RiftSide;
  };
  const current = side(mesh('currentWhale'), mesh('currentCloud', { transparent: true }));
  const next = side(mesh('nextWhale'), mesh('nextSpout', { transparent: true }));
  const log: { name: string; blendSrc: number; blendDst: number; blending: number }[] = [];
  const webgl = {
    autoClear: true,
    render(scene: THREE.Object3D) {
      scene.traverseVisible((object) => {
        if (!(object instanceof THREE.Mesh) || !object.name) return;
        const { blending, blendSrc, blendDst } = object.material;
        log.push({ name: object.name, blending, blendSrc, blendDst });
      });
    },
  };
  createRiftPortal(true)
    .pass(current, next)
    .drawCurrent(webgl as unknown as THREE.WebGLRenderer, new THREE.PerspectiveCamera(), null!);
  return { log, current, next };
}

describe('drawCurrent', () => {
  // 透ける物は深度を書かないので、後から打ち抜くと手前の雲まで消える
  it('draws the transparent things of the current style after punching those of the next one', () => {
    const { log } = drawn();
    expect(log.map((entry) => entry.name)).toEqual(['currentWhale', 'nextWhale', 'nextSpout', 'currentCloud']);
  });

  // 奥の画風を混ぜる割合は alpha で決まるので、透ける物は濃さの分だけ alpha を削る
  it('takes away as much coverage as a transparent thing beyond the rift has', () => {
    const spout = drawn().log.find((entry) => entry.name === 'nextSpout')!;
    expect(spout).toMatchObject({
      blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
  });

  it('leaves every object and material as it was', () => {
    const { current, next } = drawn();
    for (const object of [...current.clipped.children, ...next.clipped.children] as THREE.Mesh[]) {
      expect(object.visible).toBe(true);
      expect((object.material as THREE.Material).blending).toBe(THREE.NormalBlending);
    }
  });
});

describe('punching', () => {
  // クジラは粗さが違うと別のメッシュになり、材質は同じ物を使う
  it('restores a material shared by several meshes', () => {
    const material = new THREE.ShaderMaterial();
    const group = new THREE.Group().add(new THREE.Mesh(undefined, material), new THREE.Mesh(undefined, material));
    let during: THREE.Blending | undefined;
    punching(group, () => (during = material.blending));
    expect(during).toBe(THREE.CustomBlending);
    expect(material.blending).toBe(THREE.NormalBlending);
  });
});
