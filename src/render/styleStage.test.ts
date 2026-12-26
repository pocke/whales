import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCamera } from '../sim/camera';
import { createHerd } from '../sim/herd';
import { createWorld } from '../sim/world';
import { createRiftClip } from './riftClip';
import { createStyleStage, type StyleView } from './styleStage';
import type { StyleId } from './style';

const MESHES = 20;

function setup(configure: (view: StyleView, style: StyleId) => void = () => {}) {
  /** 温めるためにコンパイルした物の画風を、順に並べる */
  const compiled: string[] = [];
  const webgl = {
    autoClear: true,
    setRenderTarget() {},
    setClearAlpha() {},
    render() {},
    getDrawingBufferSize: (size: THREE.Vector2) => size.set(8, 8),
    compileAsync: async (object: THREE.Object3D) => void compiled.push(object.name),
  };
  const createView = (style: StyleId): StyleView => {
    const scene = new THREE.Scene();
    for (let i = 0; i < MESHES; i++) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
      mesh.name = style;
      scene.add(mesh);
    }
    const view: StyleView = {
      scene,
      clipped: new THREE.Group(),
      clip: createRiftClip(),
      settleFrames: 1,
      warmUpTargets: () => new THREE.Group(),
      preload() {},
      update() {},
    };
    configure(view, style);
    return view;
  };
  const stage = createStyleStage({
    renderer: { depthMode: 'reversed', camera: new THREE.PerspectiveCamera(), webgl } as never,
    createView,
    load: async () => {},
    initial: 'pictureBook',
    floor: () => 0,
    onEvent() {},
    onChange() {},
  });
  const world = createWorld();
  world.whale.position.y = 120;
  const herd = createHerd(1);
  const camera = createCamera(world.whale);
  const frames = async (count: number) => {
    for (let i = 0; i < count; i++) await vi.advanceTimersByTimeAsync(1);
  };
  const step = async (count = 1) => {
    for (let i = 0; i < count; i++) {
      stage.step(world, herd, camera, 14, 1 / 60);
      await frames(1);
    }
  };
  const count = (style: StyleId) => compiled.filter((name) => name === style).length;
  return { stage, world, herd, step, frames, compiled, count };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => setTimeout(callback, 1));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('choosing another style during the preparation', () => {
  it('stops preparing the first one, and opens to the second', async () => {
    const { stage, step, compiled, count } = setup();
    stage.requestStyle('realistic');
    await step(8);
    expect(count('realistic')).toBeGreaterThan(0);
    stage.requestStyle('watercolor');
    await step(60);
    expect(stage.rift).toMatchObject({ next: 'watercolor', phase: 'opening' });
    expect(count('realistic')).toBeLessThan(MESHES);
    expect(compiled.lastIndexOf('realistic')).toBeLessThan(compiled.indexOf('watercolor'));
  });

  it('stops preparing when the current style is chosen', async () => {
    const { stage, step, count } = setup();
    stage.requestStyle('realistic');
    await step(8);
    stage.requestStyle('pictureBook');
    await step(60);
    expect(stage.rift.phase).toBe('idle');
    expect(count('realistic')).toBeLessThan(MESHES);
  });
});

describe('choosing a style that was prepared before', () => {
  it('warms it up again without waiting a frame for each mesh', async () => {
    const { stage, step } = setup();
    stage.requestStyle('realistic');
    await step(60);
    expect(stage.rift.phase).toBe('opening');
    for (let i = 0; i < 2000 && stage.rift.phase !== 'idle'; i++) await step();
    stage.requestStyle('pictureBook');
    for (let i = 0; i < 2000 && stage.rift.phase !== 'idle'; i++) await step();
    stage.requestStyle('realistic');
    await step(6);
    expect(stage.rift.phase).toBe('opening');
  });
});

describe('giving up after the preparation has finished', () => {
  it('releases the buffer of the rift and prepares again the next time', async () => {
    const released = vi.spyOn(THREE.WebGLRenderTarget.prototype, 'dispose');
    const { stage, frames, step, compiled } = setup();
    // メニューを開いている間は、用意だけが進んで裂け目は進まない
    stage.requestStyle('realistic');
    stage.step(createWorld(), createHerd(1), createCamera(createWorld().whale), 14, 1 / 60);
    await frames(120);
    const prepared = compiled.length;
    released.mockClear();
    stage.requestStyle('pictureBook');
    expect(released).toHaveBeenCalled();
    stage.requestStyle('realistic');
    await step(1);
    expect(stage.rift.phase).toBe('preparing');
    await step(10);
    expect(compiled.length).toBeGreaterThan(prepared);
  });
});

describe('giving up on a style', () => {
  it.each([
    ['during the preparation', 8, 'pictureBook'],
    ['after it has been prepared', 120, 'pictureBook'],
    ['for yet another style', 120, 'watercolor'],
  ] as const)('gives back its buffers (%s)', async (_, waited, chosen) => {
    const release = new Map<string, ReturnType<typeof vi.fn>>();
    const { stage, frames } = setup((view, style) => {
      release.set(style, (view.release = vi.fn()));
    });
    stage.requestStyle('realistic');
    stage.step(createWorld(), createHerd(1), createCamera(createWorld().whale), 14, 1 / 60);
    await frames(waited);
    stage.requestStyle(chosen);
    await frames(20);
    expect(release.get('realistic')).toHaveBeenCalled();
    expect(release.get('pictureBook')).not.toHaveBeenCalled();
  });
});

describe('warming', () => {
  it('is true only while something is being prepared', async () => {
    const { stage, frames } = setup();
    expect(stage.warming).toBe(false);
    stage.requestStyle('realistic');
    stage.step(createWorld(), createHerd(1), createCamera(createWorld().whale), 14, 1 / 60);
    expect(stage.warming).toBe(true);
    await frames(120);
    expect(stage.warming).toBe(false);
  });
});
