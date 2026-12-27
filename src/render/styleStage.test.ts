import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCamera } from '../sim/camera';
import { createHerd } from '../sim/herd';
import { createWorld } from '../sim/world';
import { createRiftClip } from './riftClip';
import { createStyleStage, type StyleView } from './styleStage';
import type { StyleId } from './style';
import type { SpeciesId } from '../whale/species';

const MESHES = 20;

function setup(
  configure: (view: StyleView, style: StyleId) => void = () => {},
  pacing: () => 'free' | 'paced' = () => 'free',
  /** コンパイルでフレームが延びる長さ (ミリ秒) */
  stall = 0,
  /** KHR_parallel_shader_compile があるか */
  parallel = false,
  /** ドライバーが名乗る描画の方式 */
  driver = 'OpenGL',
) {
  const canvas = new EventTarget();
  const screen = { still: true };
  /** 名前を入れた物は、open を呼ぶまでコンパイルが終わらない */
  const gate = { held: new Set<string>(), waiting: [] as (() => void)[], broken: new Set<string>() };
  /** 温めるためにコンパイルした物の画風を、順に並べる */
  const compiled: string[] = [];
  /** 描画先にした物 */
  const targets: unknown[] = [];
  /** コンパイルを頼んだ順と描いた順 */
  const log: string[] = [];
  const webgl = {
    autoClear: true,
    extensions: { has: () => parallel },
    domElement: canvas,
    getContext: () => ({ RENDERER: 1, getExtension: () => null, getParameter: () => `ANGLE (GPU ${driver})` }),
    setRenderTarget: (target: unknown) => void targets.push(target),
    setClearAlpha() {},
    render(object: THREE.Object3D) {
      if (gate.broken.has(object.name)) throw new Error('broken');
      log.push(`draw ${object.name}`);
    },
    compile() {},
    getDrawingBufferSize: (size: THREE.Vector2) => size.set(8, 8),
    compileAsync: async (object: THREE.Object3D) => {
      if (stall) vi.setSystemTime(Date.now() + stall);
      compiled.push(object.name);
      log.push(`compile ${object.name}`);
      if (gate.held.has(object.name)) await new Promise<void>((resolve) => gate.waiting.push(resolve));
    },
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
    pacing,
    draws: () => screen.still && pacing() === 'free',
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
  const open = () => {
    gate.held.clear();
    for (const resolve of gate.waiting.splice(0)) resolve();
  };
  const view3 = new THREE.PerspectiveCamera();
  /** main.ts の 1 フレームと同じく、待っている間の輪を進めて、描く場面を合わせる */
  const show = (visible = true) => {
    const changed = stage.wait(world, camera, 14, 1 / 60, { visible, calm: false });
    const { view } = stage.update(world, herd, view3);
    const ring = (view as StyleView).scene.children.find((child) => child.type === 'Group');
    return { changed, ring };
  };
  return { show, stage, world, herd, step, frames, compiled, count, targets, log, canvas, screen, gate, open };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => setTimeout(() => callback(Date.now()), 1));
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

describe('preparing the other styles ahead', () => {
  const OTHERS = ['lowPoly', 'watercolor', 'realistic'] as const;

  it('compiles every style but the current one', async () => {
    const { stage, world, herd, frames, count } = setup();
    stage.prewarm(world, herd);
    await frames(600);
    for (const style of OTHERS) expect(count(style)).toBe(MESHES);
    expect(count('pictureBook')).toBe(0);
  });

  it('goes on compiling while swimming, two a second at first, when it does not stretch the frames', async () => {
    const { stage, world, herd, frames, count, compiled } = setup(undefined, () => 'paced');
    stage.prewarm(world, herd);
    await frames(900);
    expect(compiled.length).toBeLessThanOrEqual(2);
    await vi.advanceTimersByTimeAsync(60_000);
    for (const style of OTHERS) expect(count(style)).toBe(MESHES);
  });

  it('stops while swimming when compiling stretches the frames, and goes on when the screen stands still', async () => {
    let pacing: 'free' | 'paced' = 'paced';
    const { stage, world, herd, frames, compiled, log } = setup(undefined, () => pacing, 120);
    stage.prewarm(world, herd);
    await frames(3000);
    // 小さなシェーダー 1 つで分かる
    expect(compiled).toHaveLength(1);
    expect(stage.prewarming).toBe(true);
    pacing = 'free';
    await frames(3000);
    for (const style of OTHERS) expect(log).toContain(`draw ${style}`);
  });

  it('only compiles while swimming, and draws when the screen stands still', async () => {
    let pacing: 'free' | 'paced' = 'paced';
    const warmUps: string[] = [];
    const { stage, world, herd, frames, log } = setup(
      (view, style) => {
        view.warmUp = async () => void warmUps.push(style);
      },
      () => pacing,
    );
    stage.prewarm(world, herd);
    await vi.advanceTimersByTimeAsync(60_000);
    for (const style of OTHERS) expect(log).toContain(`compile ${style}`);
    for (const style of OTHERS) expect(log).not.toContain(`draw ${style}`);
    expect(warmUps).toEqual([]);
    expect(stage.prewarming).toBe(true);
    pacing = 'free';
    await frames(3000);
    for (const style of OTHERS) expect(log).toContain(`draw ${style}`);
    expect(warmUps).toEqual([...OTHERS]);
    expect(stage.prewarming).toBe(false);
  });

  it('starts nothing for another style once a style has been chosen', async () => {
    const { stage, world, herd, frames, log } = setup(undefined, () => 'paced');
    stage.prewarm(world, herd);
    await frames(900);
    stage.requestStyle('realistic');
    const before = log.length;
    await frames(700);
    expect(log.slice(before).filter((line) => line.endsWith('lowPoly'))).toEqual([]);
  });

  // 隠れた物は何も描かれないので、同じ材質の見本を描くまで、描いたことにしない
  it('draws the sample of a material which only a hidden mesh has used', async () => {
    const material = new THREE.MeshBasicMaterial();
    const named = (name: string) => {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
      mesh.name = name;
      return mesh;
    };
    const { stage, world, herd, frames, log } = setup((view, style) => {
      if (style !== 'lowPoly') return;
      const hidden = named('hidden');
      hidden.visible = false;
      view.scene.add(hidden);
      view.warmUpTargets = () => new THREE.Group().add(named('sample'));
    });
    stage.prewarm(world, herd);
    await frames(600);
    expect(log).toContain('draw sample');
  });

  it('forgets what it has prepared when the context is restored', async () => {
    const { stage, world, herd, frames, canvas } = setup();
    stage.prewarm(world, herd);
    await frames(600);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    stage.requestStyle('lowPoly');
    expect(stage.quick).toBe(false);
  });

  it('gives back the buffers of the styles it prepared', async () => {
    const release = new Map<string, ReturnType<typeof vi.fn>>();
    const { stage, world, herd, frames } = setup((view, style) => {
      release.set(style, (view.release = vi.fn()));
    });
    stage.prewarm(world, herd);
    await frames(600);
    for (const style of OTHERS) expect(release.get(style)).toHaveBeenCalled();
    expect(release.get('pictureBook')).not.toHaveBeenCalled();
  });

  it('opens soon after a style prepared ahead is chosen', async () => {
    const { stage, world, herd, frames, step } = setup();
    stage.prewarm(world, herd);
    await frames(600);
    stage.requestStyle('realistic');
    await step(6);
    expect(stage.rift.phase).toBe('opening');
  });

  it('prepares the chosen style first', async () => {
    const { stage, world, herd, frames, step, count } = setup();
    stage.prewarm(world, herd);
    await frames(10);
    const before = count('lowPoly');
    expect(before).toBeGreaterThan(0);
    stage.requestStyle('realistic');
    await step(60);
    expect(stage.rift.phase).toBe('opening');
    // 打ち切られる直前に始めた 1 つは終わる
    expect(count('lowPoly')).toBeLessThanOrEqual(before + 1);
  });

  it('prepares the style which is about to be chosen first', async () => {
    const { stage, world, herd, frames, compiled } = setup();
    stage.prefer('realistic');
    stage.prewarm(world, herd);
    await frames(20);
    expect(compiled[0]).toBe('realistic');
  });

  it('leaves a style halfway for the one about to be chosen, and comes back to it', async () => {
    const { stage, world, herd, frames, compiled, count } = setup();
    stage.prewarm(world, herd);
    await frames(10);
    const before = count('lowPoly');
    expect(before).toBeGreaterThan(0);
    stage.prefer('realistic');
    await frames(600);
    expect(compiled.indexOf('realistic')).toBeLessThanOrEqual(before + 1);
    expect(compiled.lastIndexOf('lowPoly')).toBeGreaterThan(compiled.lastIndexOf('realistic'));
  });

  it('goes on with the others when the one about to be chosen cannot be prepared', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { stage, world, herd, frames, count } = setup((view, style) => {
      if (style === 'realistic') view.update = () => { throw new Error('broken'); };
    });
    stage.prefer('realistic');
    stage.prewarm(world, herd);
    await frames(600);
    expect(count('lowPoly')).toBe(MESHES);
    expect(stage.prewarming).toBe(false);
  });

  it('has less left to do when a style was prepared halfway', async () => {
    const opening = async (prewarmed: number) => {
      const { stage, world, herd, frames, step, count } = setup();
      stage.prewarm(world, herd);
      while (count('lowPoly') < prewarmed) await frames(1);
      stage.requestStyle('lowPoly');
      let steps = 0;
      while (stage.rift.phase === 'preparing' && steps < 200) {
        await step();
        steps++;
      }
      return steps;
    };
    expect(await opening(MESHES / 2)).toBeLessThan((await opening(0)) - MESHES / 3);
  });

  it('draws a pass into a copy of its target, so that the target stays small', async () => {
    const target = new THREE.WebGLRenderTarget(192, 96);
    const pass = new THREE.Scene().add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()));
    pass.name = 'pass';
    const { stage, world, herd, frames, compiled, targets } = setup((view, style) => {
      if (style === 'lowPoly') view.passes = () => [{ object: pass, target }];
    });
    stage.prewarm(world, herd);
    await frames(600);
    expect(compiled).toContain('pass');
    expect(targets).not.toContain(target);
  });
});

describe('how far the preparation has come', () => {
  it('rises from none to all while the chosen style is prepared', async () => {
    const { stage, step } = setup();
    stage.requestStyle('realistic');
    expect(stage.progress).toBe(0);
    const seen: number[] = [];
    for (let i = 0; i < 80 && stage.rift.phase === 'preparing'; i++) {
      await step();
      seen.push(stage.progress);
    }
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.filter((value) => value > 0.2 && value < 0.8).length).toBeGreaterThan(2);
    expect(seen.at(-1)).toBe(1);
  });

  it('starts over for another style', async () => {
    const { stage, step } = setup();
    stage.requestStyle('realistic');
    await step(12);
    stage.requestStyle('watercolor');
    expect(stage.progress).toBe(0);
  });

  it('expects no wait only for a style which has been prepared', async () => {
    const { stage, world, herd, frames } = setup();
    stage.requestStyle('realistic');
    expect(stage.quick).toBe(false);
    stage.requestStyle('pictureBook');
    await frames(10);
    stage.prewarm(world, herd);
    await frames(600);
    stage.requestStyle('lowPoly');
    expect(stage.quick).toBe(true);
  });
});

describe('compiling in the background', () => {
  /** 最初に画風の物を描くまでに、コンパイルを頼んだ数 */
  const askedBeforeFirstDraw = (log: string[], style: string) =>
    new Set(log.slice(0, log.indexOf(`draw ${style}`)).flatMap((line, i) => (line === `compile ${style}` ? [i] : []))).size;

  it('asks for all the shaders of the chosen style before the first one is drawn', async () => {
    const { stage, step, log } = setup(undefined, undefined, 0, true);
    stage.requestStyle('lowPoly');
    await step(60);
    expect(stage.rift.phase).toBe('opening');
    expect(askedBeforeFirstDraw(log, 'lowPoly')).toBeGreaterThanOrEqual(MESHES);
  });

  it('asks for them one at a time without the parallel compile', async () => {
    const { stage, step, log } = setup();
    stage.requestStyle('lowPoly');
    await step(60);
    expect(askedBeforeFirstDraw(log, 'lowPoly')).toBe(1);
  });

  it('keeps only a few ahead once asking has stopped the frames', async () => {
    const { stage, step, log } = setup(undefined, undefined, 120, true);
    stage.requestStyle('lowPoly');
    await step(60);
    expect(stage.rift.phase).toBe('opening');
    expect(askedBeforeFirstDraw(log, 'lowPoly')).toBeLessThan(MESHES / 2);
  });

  it('asks Direct3D for all of them even when a frame is long', async () => {
    const { stage, step, log } = setup(undefined, undefined, 120, true, 'Direct3D11');
    stage.requestStyle('lowPoly');
    await step(60);
    expect(askedBeforeFirstDraw(log, 'lowPoly')).toBeGreaterThanOrEqual(MESHES);
  });

  it('asks for no more after the chosen style is given up', async () => {
    const { stage, step, frames, count } = setup(undefined, undefined, 0, true);
    stage.requestStyle('lowPoly');
    await step(1);
    await frames(1);
    stage.requestStyle('pictureBook');
    await step(60);
    expect(count('lowPoly')).toBeLessThan(MESHES);
  });

  it.each([
    [true, 8],
    [false, 1],
  ])('keeps a few shaders in flight while preparing ahead (%s)', async (parallel, asked) => {
    const { stage, world, herd, frames, log } = setup(undefined, undefined, 0, parallel);
    stage.prewarm(world, herd);
    await frames(20);
    expect(askedBeforeFirstDraw(log, 'lowPoly')).toBe(asked);
  });
});

describe('the preparation ahead while the style list comes and goes', () => {
  it('goes on with the others while swimming after the guessed style is compiled', async () => {
    const { stage, world, herd, count } = setup(undefined, () => 'paced');
    stage.prefer('realistic');
    stage.prewarm(world, herd);
    await vi.advanceTimersByTimeAsync(120_000);
    for (const style of ['lowPoly', 'watercolor', 'realistic']) expect(count(style as StyleId)).toBe(MESHES);
  });

  it('does not draw when swimming starts again while a shader compiles', async () => {
    let pacing: 'free' | 'paced' = 'free';
    const { stage, world, herd, frames, log } = setup(undefined, () => pacing);
    stage.prewarm(world, herd);
    while (!log.includes('compile lowPoly')) await frames(1);
    pacing = 'paced';
    await vi.advanceTimersByTimeAsync(5_000);
    expect(log).not.toContain('draw lowPoly');
  });

  it.each([false, true])('compiles a material shared by several meshes once while swimming (parallel %s)', async (parallel) => {
    const { stage, world, herd, compiled } = setup(
      (view, style) => {
        if (style !== 'lowPoly') return;
        const material = new THREE.MeshBasicMaterial();
        for (const mesh of view.scene.children as THREE.Mesh[]) mesh.material = material;
      },
      () => 'paced',
      0,
      parallel,
    );
    stage.prewarm(world, herd);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(compiled.filter((name) => name === 'lowPoly')).toHaveLength(1);
  });

  it('draws the sample of a material which only an empty instanced mesh has used', async () => {
    const material = new THREE.MeshBasicMaterial();
    const { stage, world, herd, frames, log } = setup((view, style) => {
      if (style !== 'lowPoly') return;
      const empty = new THREE.InstancedMesh(new THREE.BufferGeometry(), material, 4);
      empty.count = 0;
      view.scene.add(empty);
      const sample = new THREE.Mesh(new THREE.BufferGeometry(), material);
      sample.name = 'sample';
      view.warmUpTargets = () => new THREE.Group().add(sample);
    });
    stage.prewarm(world, herd);
    await frames(600);
    expect(log).toContain('draw sample');
  });

  it('is not moved to the current style, which the opened list focuses', async () => {
    const { stage, world, herd, frames, compiled } = setup();
    stage.prefer('realistic');
    stage.prefer('pictureBook');
    stage.prewarm(world, herd);
    await frames(20);
    expect(compiled[0]).toBe('realistic');
  });

  it('gives back the buffers of a style whose last step fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const release = vi.fn();
    const { stage, world, herd, frames } = setup((view, style) => {
      if (style !== 'lowPoly') return;
      view.release = release;
      view.warmUp = async () => {
        throw new Error('broken');
      };
    });
    stage.prewarm(world, herd);
    await frames(600);
    expect(release).toHaveBeenCalled();
  });

  it('runs again after the context is restored', async () => {
    const { stage, world, herd, frames, canvas, count } = setup();
    stage.prewarm(world, herd);
    await frames(600);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    stage.prewarm(world, herd);
    await frames(600);
    expect(count('lowPoly')).toBe(2 * MESHES);
  });
});

describe('asking in batches on a machine with long frames', () => {
  it('goes on asking while the frames are no longer than usual', async () => {
    vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => setTimeout(() => callback(Date.now()), 66));
    const { stage, step, log } = setup(undefined, undefined, 0, true);
    stage.requestStyle('lowPoly');
    for (let i = 0; i < 100 && !log.includes('draw lowPoly'); i++) {
      await step();
      await vi.advanceTimersByTimeAsync(66);
    }
    const asked = log.slice(0, log.indexOf('draw lowPoly')).filter((line) => line === 'compile lowPoly');
    expect(asked.length).toBeGreaterThanOrEqual(MESHES);
  });
});

describe('a preparation which fails while drawing', () => {
  it('leaves no target selected', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { stage, world, herd, frames, targets, log } = setup((view, style) => {
      if (style === 'lowPoly') (view.scene.children[0] as THREE.Mesh).name = 'broken';
    });
    const push = log.push.bind(log);
    log.push = (line) => {
      if (line === 'draw broken') throw new Error('broken');
      return push(line);
    };
    stage.requestStyle('lowPoly');
    stage.step(world, herd, createCamera(world.whale), 14, 1 / 60);
    await frames(600);
    expect(console.error).toHaveBeenCalled();
    expect(targets.at(-1)).toBeNull();
  });
});

describe('while the style list is open over a moving world', () => {
  it('compiles without waiting between the shaders, and draws after the screen stands still', async () => {
    const { stage, world, herd, frames, log, screen } = setup();
    screen.still = false;
    stage.prewarm(world, herd);
    await frames(900);
    for (const style of ['lowPoly', 'watercolor', 'realistic']) {
      expect(log).toContain(`compile ${style}`);
      expect(log).not.toContain(`draw ${style}`);
    }
    screen.still = true;
    await frames(3000);
    expect(log).toContain('draw realistic');
    expect(stage.prewarming).toBe(false);
  });
});

describe('leaving the menu and coming back while a style is drawn', () => {
  it('draws what was skipped before the style counts as prepared', async () => {
    let pacing: 'free' | 'paced' = 'free';
    const { stage, world, herd, frames, log } = setup(
      (view, style) => {
        if (style !== 'lowPoly') return;
        // 小さい順に作るので、これが最後になる
        const last = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({ vertexShader: 'x'.repeat(100_000) }));
        last.name = 'last';
        view.scene.add(last);
      },
      () => pacing,
    );
    const push = log.push.bind(log);
    let leave = true;
    log.push = (line) => {
      if (line === 'compile last' && leave) {
        leave = false;
        // コンパイルを待つ間だけ泳いで、次の作業の前にメニューへ戻る
        pacing = 'paced';
        setTimeout(() => (pacing = 'free'), 2);
      }
      return push(line);
    };
    stage.prewarm(world, herd);
    await frames(3000);
    expect(stage.prewarming).toBe(false);
    expect(log).toContain('draw last');
  });
});

describe('a context restored halfway through the preparation ahead', () => {
  it('prepares again what was done before', async () => {
    const { stage, world, herd, frames, canvas, count } = setup();
    stage.prewarm(world, herd);
    while (count('lowPoly') < MESHES / 2) await frames(1);
    const before = count('lowPoly');
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    await frames(600);
    // 復帰の時点で作りかけだった 1 つは、戻った後のコンテキストに描かれる
    expect(count('lowPoly') - before).toBeGreaterThanOrEqual(MESHES - 1);
  });

  it('tries again a style which had failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let broken = true;
    const { stage, world, herd, frames, canvas, count } = setup((view, style) => {
      if (style === 'lowPoly') view.update = () => { if (broken) throw new Error('broken'); };
    });
    stage.prewarm(world, herd);
    await frames(600);
    broken = false;
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    stage.prewarm(world, herd);
    await frames(600);
    expect(count('lowPoly')).toBe(MESHES);
  });
});

describe('a context restored while the last step of the preparation ahead waits', () => {
  it.each([
    ['succeeds', false],
    ['fails', true],
  ])('does not count the style when the step %s', async (_, fails) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let finish = () => {};
    let first = true;
    const { stage, world, herd, frames, canvas, count } = setup((view, style) => {
      if (style !== 'lowPoly') return;
      view.warmUp = () => {
        if (!first) return Promise.resolve();
        first = false;
        return new Promise((resolve, reject) => (finish = () => (fails ? reject(new Error('lost')) : resolve())));
      };
    });
    stage.prewarm(world, herd);
    while (first) await frames(1);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    finish();
    await frames(600);
    expect(count('lowPoly')).toBe(2 * MESHES);
  });
});

describe('the shaders of whales which are not on the screen', () => {
  /** humpback と orca の材質を持つ場面。今の画面にいる種は seen */
  function withWhales(seen: Set<SpeciesId>, parallel = true, driver = 'Direct3D11', variants: [SpeciesId, string][] = [['humpback', 'humpback'], ['orca', 'orca']]) {
    const held = new Map<string, ReadonlySet<SpeciesId>>();
    /** lowPoly の場面を合わせた時点で止めていた種 */
    const updates: SpeciesId[][] = [];
    const set = setup((view, style) => {
      const whales = variants.map(([species, name]) => {
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
        mesh.name = `${style} ${name}`;
        return { species, mesh };
      });
      view.warmUpTargets = () => new THREE.Group().add(...whales.map(({ mesh }) => Object.assign(new THREE.Mesh(mesh.geometry, mesh.material), { name: mesh.name })));
      view.whales = {
        drawnSpecies: () => seen,
        speciesOf: (material) => whales.find(({ mesh }) => mesh.material === material)?.species,
        samples: () => whales,
        hold: (species) => void held.set(style, new Set(species)),
      };
      if (style === 'lowPoly') view.update = () => void updates.push([...(held.get(style) ?? [])]);
    }, undefined, 0, parallel, driver);
    const holds = (style: StyleId) => {
      set.stage.update(set.world, set.herd, new THREE.PerspectiveCamera());
      return [...(held.get(style) ?? [])];
    };
    const until = async (phase: string) => {
      for (let i = 0; i < 600 && set.stage.rift.phase !== phase; i++) await set.step();
      expect(set.stage.rift.phase).toBe(phase);
    };
    return { ...set, holds, updates, until };
  }

  it('are not waited for, and their whales are held back until they are done', async () => {
    const { stage, frames, log, gate, open, holds, until } = withWhales(new Set(['humpback']));
    gate.held.add('lowPoly orca');
    stage.requestStyle('lowPoly');
    await until('opening');
    expect(holds('pictureBook')).toEqual(['orca']);
    await until('idle');
    expect(log).toContain('draw lowPoly humpback');
    expect(log).not.toContain('draw lowPoly orca');
    expect(holds('lowPoly')).toEqual(['orca']);
    expect(stage.prewarmWorking).toBe(true);
    open();
    await frames(60);
    expect(log).toContain('draw lowPoly orca');
    expect(holds('lowPoly')).toEqual([]);
    expect(stage.prewarmWorking).toBe(false);
  });

  it('are drawn for the first time after the rift has closed', async () => {
    const { stage, step, log, until } = withWhales(new Set(['humpback']));
    stage.requestStyle('lowPoly');
    await until('diving');
    expect(log).not.toContain('draw lowPoly orca');
    await until('idle');
    await step(10);
    expect(log).toContain('draw lowPoly orca');
  });

  it.each([
    ['without the parallel compile', false, 'Direct3D11'],
    ['outside Direct3D', true, 'OpenGL'],
  ])('are waited for %s', async (_, parallel, driver) => {
    const { stage, step, log, gate, open, until } = withWhales(new Set(['humpback']), parallel, driver);
    gate.held.add('lowPoly orca');
    stage.requestStyle('lowPoly');
    await step(60);
    expect(stage.rift.phase).toBe('preparing');
    open();
    await until('opening');
    expect(log).toContain('draw lowPoly orca');
  });

  it('are let go when their shader cannot be drawn', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { stage, step, gate, holds, until } = withWhales(new Set(['humpback']));
    gate.broken.add('lowPoly orca');
    stage.requestStyle('lowPoly');
    await until('idle');
    await step(10);
    expect(console.error).toHaveBeenCalled();
    expect(holds('lowPoly')).toEqual([]);
  });

  it('keep the other styles from being prepared while they are drawn', async () => {
    const { stage, world, herd, step, log, gate, until } = withWhales(new Set(['humpback']));
    gate.held.add('lowPoly orca');
    // 先回りが別の画風を作っている途中で切り替える
    stage.prefer('realistic');
    stage.prewarm(world, herd);
    await step(8);
    stage.requestStyle('lowPoly');
    // 切り替えが終わる瞬間に動き出す先回りも調べるので、終わる前から記録する
    await until('diving');
    const before = log.length;
    await until('idle');
    await step(40);
    expect(log.slice(before).filter((entry) => /realistic|watercolor/.test(entry))).toEqual([]);
  });

  it('draws the rest of a species after one of its shaders fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { stage, step, log, gate, until } = withWhales(new Set(['humpback']), true, 'Direct3D11', [['humpback', 'humpback'], ['orca', 'orca'], ['orca', 'orca calf']]);
    gate.broken.add('lowPoly orca');
    stage.requestStyle('lowPoly');
    await until('idle');
    await step(10);
    expect(log).toContain('draw lowPoly orca calf');
  });

  it('are not held back on the screen after the switch is given up', async () => {
    const { stage, step, frames, holds } = withWhales(new Set(['humpback']));
    stage.requestStyle('lowPoly');
    await step();
    await frames(120);
    stage.requestStyle('pictureBook');
    stage.requestStyle('lowPoly');
    expect(holds('pictureBook')).toEqual([]);
  });

  it('leaves only them out of the last drawing before the rift opens', async () => {
    const { stage, updates, until } = withWhales(new Set(['humpback']));
    stage.requestStyle('lowPoly');
    await until('opening');
    expect(updates).toContainEqual(['orca']);
  });

  it('waits again for the whales on the screen when the context is restored', async () => {
    const { stage, step, log, gate, open, canvas, until } = withWhales(new Set(['humpback', 'orca']));
    gate.held.add('lowPoly orca');
    stage.requestStyle('lowPoly');
    await step(30);
    expect(log).toContain('draw lowPoly humpback');
    const before = log.length;
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    open();
    await until('opening');
    expect(log.slice(before)).toContain('draw lowPoly humpback');
    expect(log.slice(before)).toContain('draw lowPoly orca');
  });

  it('are waited for when a whale of them comes onto the screen during the preparation', async () => {
    const seen = new Set<SpeciesId>(['humpback']);
    const { stage, step, gate, open, log } = withWhales(seen);
    gate.held.add('lowPoly orca');
    gate.held.add('lowPoly humpback');
    stage.requestStyle('lowPoly');
    await step(30);
    seen.add('orca');
    gate.held.delete('lowPoly humpback');
    for (const resolve of gate.waiting.splice(1)) resolve();
    await step(30);
    expect(stage.rift.phase).toBe('preparing');
    open();
    await step(60);
    expect(stage.rift.phase).not.toBe('preparing');
    expect(log).toContain('draw lowPoly orca');
  });
});

describe('the waiting ring', () => {
  it('stands in the scene of the current style, and is gone from a screen which hides it', () => {
    const { stage, show } = setup();
    stage.requestStyle('realistic');
    expect(show().ring!.visible).toBe(true);
    const hidden = show(false);
    expect(hidden.ring!.visible).toBe(false);
    // 消えた画を 1 回描き直す
    expect(hidden.changed).toBe(true);
    expect(show(false).changed).toBe(false);
  });

  it('asks for a redraw only while its look changes', () => {
    const { stage, show } = setup();
    stage.requestStyle('realistic');
    expect(show().changed).toBe(true);
    for (let i = 0; i < 300; i++) show();
    expect(show().changed).toBe(false);
    stage.requestStyle('watercolor');
    expect(show().changed).toBe(true);
    expect(stage.waitingShown?.style).toBe('watercolor');
  });

  it('is hidden once the rift opens, and moves to the next style after the switch', async () => {
    const { stage, step, show } = setup();
    stage.requestStyle('realistic');
    const before = show().ring!;
    await step(60);
    expect(stage.rift.phase).toBe('opening');
    expect(show().ring!.visible).toBe(false);
    for (let i = 0; i < 2000 && stage.rift.phase !== 'idle'; i++) await step();
    stage.requestStyle('watercolor');
    const after = show();
    expect(after.ring).toBe(before);
    expect(after.ring!.visible).toBe(true);
  });
});
