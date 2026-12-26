import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createRiftPortal, punching, windowShape, type RiftSide } from './rift';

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

describe('windowShape', () => {
  // 画面の正面 100m 先に、こちらを向いた裂け目
  const pose = { x: 100, y: 20, z: 5, yaw: 0, halfWidth: 70, halfHeight: 50, whaleY: 0, length: 14 };
  const origin = { x: 0, z: 0 };
  const camera = new THREE.PerspectiveCamera(90, 2, 0.1, 1000);
  camera.position.set(0, 0, 0);
  camera.lookAt(1, 0, 0);
  camera.updateMatrixWorld();
  const from = { x: 0, y: 0.1, halfWidth: 0.05, halfHeight: 0.1 };

  /** 開き具合 openness の窓の中心と端が、画面のどこに映るか */
  function onScreen(openness: number) {
    const { across, up, halfWidth, halfHeight } = windowShape(pose, origin, camera, from, openness);
    const project = (a: number, u: number) => new THREE.Vector3(pose.x, pose.y + u, pose.z - a).project(camera);
    const center = project(across, up);
    return {
      x: center.x,
      y: center.y,
      halfWidth: Math.abs(project(across + halfWidth, up).x - center.x),
      halfHeight: project(across, up + halfHeight).y - center.y,
    };
  }

  it('starts where the ring is on the screen, as large as it', () => {
    const shape = onScreen(0);
    for (const key of ['x', 'y', 'halfWidth', 'halfHeight'] as const) expect(shape[key]).toBeCloseTo(from[key]);
  });

  it('ends as the rift in the world', () => {
    expect(windowShape(pose, origin, camera, from, 1)).toEqual({ across: 0, up: 0, halfWidth: 70, halfHeight: 50 });
  });

  it('grows in both directions from the start, never as a thin crack', () => {
    for (const openness of [0.05, 0.2, 0.5]) {
      const { halfWidth, halfHeight } = windowShape(pose, origin, camera, from, openness);
      expect(halfWidth / halfHeight).toBeGreaterThan(0.9);
      expect(halfWidth / halfHeight).toBeLessThan(1.5);
    }
  });

  it('grows from a small ring around its center when the camera looks away from the rift', () => {
    const away = camera.clone();
    away.lookAt(-1, 0, 0);
    away.updateMatrixWorld();
    const shape = windowShape(pose, origin, away, from, 0);
    expect(shape).toMatchObject({ across: 0, up: 0 });
    expect(shape.halfWidth / shape.halfHeight).toBeCloseTo(1.4);
    expect(shape.halfHeight).toBeLessThan(10);
  });
});
