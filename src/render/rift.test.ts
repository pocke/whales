import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

describe('requestAll', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** intervals の順にフレームが進み、その後は 16ms。コンパイルを頼んだフレームは 120ms 延びる */
  function setup(intervals: number[] = []) {
    let now = 0;
    let stall = 0;
    let frames = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => {
      now += (intervals[frames - 1] ?? 16) + stall;
      stall = 0;
      frames++;
      callback(now);
    });
    let asked = 0;
    const webgl = {
      extensions: { has: () => true },
      getContext: () => ({ RENDERER: 1, getExtension: () => null, getParameter: () => 'OpenGL' }),
      setRenderTarget() {},
      compileAsync: async () => {
        asked++;
        stall = 120;
      },
    } as unknown as THREE.WebGLRenderer;
    const scene = new THREE.Scene();
    for (let i = 0; i < 20; i++) scene.add(mesh(`m${i}`));
    const next = { scene, clipped: new THREE.Group() } as unknown as RiftSide;
    const portal = createRiftPortal(true);
    portal.shape(1);
    const request = (wanted: () => boolean = () => true) => portal.requestAll(webgl, new THREE.PerspectiveCamera(), next, wanted);
    return { portal, webgl, request, frames: () => frames, asked: () => asked };
  }

  // 直前に場面を作った余波で 1 フレームだけ長くても、それを普段とみなさない
  it.each([0, 1])('stops asking though one frame before it was long (%s)', async (at) => {
    const intervals = [16, 16, 16, 16];
    intervals[at] = 200;
    const { request, asked } = setup(intervals);
    await request();
    expect(asked()).toBe(1);
  });

  it('gives back at once when there is nothing to ask for', async () => {
    const { request, frames } = setup();
    await request();
    const before = frames();
    for (let i = 0; i < 30; i++) await request();
    const all = frames();
    await request();
    expect(frames()).toBe(all);
    expect(all).toBeGreaterThan(before);
  });

  it('gives up while measuring the usual frame', async () => {
    const { request, frames, asked } = setup();
    await request(() => false);
    expect(frames()).toBeLessThanOrEqual(1);
    expect(asked()).toBe(0);
  });
});

describe('warmUp of shaders which are already compiled', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** 1 回描くと次のフレームが cost だけ延びる。フレームごとに、描いた物の数を数える */
  async function drawsPerFrame(cost: number, parallel: boolean, baseline = 0) {
    let now = 0;
    let pending = 0;
    const frames = [0];
    vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => {
      // 2 回目のフレームは、延びを調べる基準になる
      now += 16 + pending + (frames.length === 2 ? baseline : 0);
      pending = 0;
      frames.push(0);
      callback(now);
    });
    const webgl = {
      autoClear: true,
      extensions: { has: () => parallel },
      setRenderTarget() {},
      setClearAlpha() {},
      getDrawingBufferSize: (size: THREE.Vector2) => size.set(8, 8),
      compileAsync: async () => {},
      render(object: THREE.Object3D) {
        if (!object.name.startsWith('m')) return;
        frames[frames.length - 1]!++;
        pending += cost;
      },
    } as unknown as THREE.WebGLRenderer;
    const side = (count: number) => {
      const scene = new THREE.Scene();
      for (let i = 0; i < count; i++) scene.add(mesh(`m${i}`));
      return { scene, clipped: new THREE.Group() } as unknown as RiftSide;
    };
    const portal = createRiftPortal(true);
    portal.shape(1);
    await portal.warmUp(webgl, new THREE.PerspectiveCamera(), side(0), side(40));
    return frames;
  }

  it('draws several in a frame while the frames stay even', async () => {
    const frames = await drawsPerFrame(0, true);
    expect(Math.max(...frames)).toBeGreaterThanOrEqual(4);
    expect(frames.filter((count) => count > 0).length).toBeLessThanOrEqual(12);
  });

  it('goes back to one a frame where drawing stretches it', async () => {
    const frames = await drawsPerFrame(20, true);
    expect(Math.max(...frames)).toBeLessThanOrEqual(2);
  });

  it('does not take one long frame at the start as usual', async () => {
    const frames = await drawsPerFrame(20, true, 600);
    expect(Math.max(...frames)).toBeLessThanOrEqual(2);
  });

  it('draws one a frame without the parallel compile', async () => {
    expect(Math.max(...(await drawsPerFrame(0, false)))).toBe(1);
  });
});
