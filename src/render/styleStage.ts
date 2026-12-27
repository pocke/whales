import type * as THREE from 'three';
import type { CameraState } from '../sim/camera';
import type { Herd } from '../sim/herd';
import type { Controls, FloorHeight, Vec3 } from '../sim/flight';
import {
  cancelRift,
  createRift,
  driveWhale,
  holdsControls,
  OPEN_SECONDS,
  requestStyle,
  riftOpenness,
  stepRift,
  waitRift,
  type RiftEvent,
  type RiftPose,
} from '../sim/rift';
import type { World } from '../sim/world';
import { createRiftPortal, type RiftSide } from './rift';
import { setRiftClip, type RiftClip } from './riftClip';
import type { SpeciesId } from '../whale/species';
import { createPrewarmPace } from './prewarmPace';
import type { createRenderer, RiftPass, View } from './renderer';
import { STYLES, type StyleId } from './style';

export interface StyleView extends RiftSide, View {
  clip: RiftClip;
  settleFrames: number;
  /** しばらく描いていなかった場面の、前のフレームから持ち越す状態を捨てる */
  restart?(): void;
  warmUp?(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): Promise<void>;
  warmUpTargets(): THREE.Object3D;
  /** クジラのシェーダーは大きいので、画面にいない種の分は、切り替えの後に用意する */
  whales?: {
    drawnSpecies(): ReadonlySet<SpeciesId>;
    speciesOf(material: THREE.Material): SpeciesId | undefined;
    samples(): { species: SpeciesId; mesh: THREE.Mesh }[];
    /** 種の個体を描かない */
    hold(species: ReadonlySet<SpeciesId>): void;
  };
  preload(): void;
  /** 別の画風へ替わったときに、描画先を手放す */
  release?(): void;
  update(world: World, herd: Herd, camera: THREE.Camera): void;
}

export interface StageOptions {
  renderer: ReturnType<typeof createRenderer>;
  createView(style: StyleId): StyleView;
  /** その画風で使うメッシュが揃ったら解決する */
  load(style: StyleId): Promise<unknown>;
  initial: StyleId;
  floor: FloorHeight;
  onEvent(event: RiftEvent): void;
  /** 描き直しが必要になったときに呼ぶ */
  onChange(): void;
  /** ほかの画風を先に用意するときの進め方。'paced' の間は、フレームが延びる環境なら進めない */
  pacing?(): 'free' | 'paced';
  /** 先回りで最初の描画と焼き込みまでしてよい。false の間はコンパイルだけする */
  draws(): boolean;
}

/** 今の画風の場面を持ち、切り替えの裂け目を進める */
export function createStyleStage(options: StageOptions) {
  const { renderer, createView, load, floor, onEvent, onChange, pacing = () => 'free', draws } = options;
  const rift = createRift(options.initial);
  const portal = createRiftPortal(renderer.depthMode === 'reversed', () => renderer.samples);
  // 一度使った画風の場面は残す。作り直すと、切り替えのたびにシェーダーのコンパイルが要る
  const views = new Map<StyleId, StyleView>();
  const viewOf = (style: StyleId) => {
    let view = views.get(style);
    if (!view) views.set(style, (view = createView(style)));
    return view;
  };
  let current = viewOf(rift.style);
  const initial = current;
  let preparing: StyleId | null = null;
  let ready: StyleId | null = null;
  let seed = 1;
  portal.shape(seed);
  /** いま出している、待っている間の輪 */
  let ring: RiftPose | null = null;
  let calm = false;
  /** 前に wait を呼んだときの輪の見え方 */
  let look: string | null = null;
  /** preparing の用意が済んだ割合 */
  let progress = 0;
  /** 一度用意し終えた画風。次に選ばれたときは、ほとんど待たない */
  const warmed = new Set<StyleId>([rift.style]);
  /** WebGL のコンテキストが戻った回数。戻る前に始めた用意は、済んだことにしない */
  let generation = 0;
  const wanted = (style: StyleId) => rift.phase === 'preparing' && rift.next === style;

  /** 画風ごとの、クジラのシェーダーがまだ描ける状態でない種。起動時の画風は全部用意してある */
  const unready = new Map<StyleView, Set<SpeciesId>>();
  const unreadyOf = (view: StyleView) => unready.get(view) ?? new Set<SpeciesId>();

  /** view の種ごとの、まだ描いていない材質を持つ見本 */
  function pending(view: StyleView) {
    const samples = view.whales?.samples() ?? [];
    const rest = samples.filter(({ mesh }) => !portal.ready(mesh.material as THREE.Material));
    return { samples: rest, species: new Set(rest.map((sample) => sample.species)), dispose: () => samples[0]?.mesh.geometry.dispose() };
  }

  /** 残りの種がある finish の数。先回りは、これが残る間は待つ */
  let finishing = 0;
  /** finish が描いている最中の数 */
  let drawing = 0;

  /** 残りの種を 1 つずつ描けるようにする。最初の描画は画面を止めることがあるので、切り替えが終わってから進める */
  async function finish(view: StyleView) {
    const born = generation;
    const { samples, dispose } = pending(view);
    // 描き始めてから数えると、切り替えの終わりを待っていた先回りが先に動き出す
    const counted = samples.length > 0;
    if (counted) finishing++;
    try {
      for (const species of new Set(samples.map((sample) => sample.species))) {
        for (const sample of samples) {
          if (sample.species !== species) continue;
          while (switching()) await new Promise(requestAnimationFrame);
          if (born !== generation) return;
          drawing++;
          try {
            await portal.draw(renderer.webgl, renderer.camera, sample.mesh);
          } catch (error) {
            // 描かないままにすると、その種がいつまでも現れない
            console.error(error);
          } finally {
            drawing--;
          }
        }
        if (born !== generation) return;
        unready.get(view)?.delete(species);
        hold();
        onChange();
      }
    } finally {
      if (counted) finishing--;
      dispose();
    }
  }

  /** 開く前の待ちが済んだ画風 */
  let settled: StyleId | null = null;

  /** 裂け目の両側では、どちらかで描けない種を新しく出さない。開き始める前に現れると開いた途端に消えるので、待ちが済んだら止める */
  function hold() {
    const open = rift.next && settled === rift.next ? viewOf(rift.next) : null;
    current.whales?.hold(new Set([...unreadyOf(current), ...(open ? unreadyOf(open) : [])]));
    open?.whales?.hold(unreadyOf(open));
  }

  const shownRing = () =>
    ring && rift.next && rift.waiting
      ? { pose: ring, style: rift.next, progress: rift.waiting.progress, seconds: rift.waiting.time }
      : null;

  /** 途中で要らなくなったら打ち切って false を返す */
  async function warm(style: StyleId, world: World, herd: Herd) {
    settled = null;
    const born = generation;
    const loading = load(style);
    // 合図を画面に出してから、止まる処理を始める
    await new Promise(requestAnimationFrame);
    await loading;
    if (!wanted(style)) return false;
    progress = 0.05;
    const view = viewOf(style);
    /** 今の画面にいたことのある種。用意の途中で現れた種も待つ */
    const needed = new Set<SpeciesId>();
    const note = () => {
      for (const species of current.whales?.drawnSpecies() ?? []) needed.add(species);
    };
    note();
    const first = pending(view);
    // 起動時の画風は全部の種を用意してあるので、残りは無い。裏でコンパイルできないと、後で描くときに画面が止まるので、全部待つ
    if (view !== initial && portal.aside(renderer.webgl)) unready.set(view, first.species);
    else unready.delete(view);
    first.dispose();
    view.whales?.hold(unreadyOf(view));
    view.update(world, herd, renderer.camera);
    await portal.requestAll(renderer.webgl, renderer.camera, view, () => wanted(style));
    if (!wanted(style)) return false;
    await view.warmUp?.(renderer.webgl, renderer.camera);
    if (!wanted(style)) return false;
    progress = 0.2;
    await portal.warmUp(
      renderer.webgl,
      renderer.camera,
      current,
      view,
      () => wanted(style),
      (done) => (progress = 0.2 + 0.75 * done),
      (object) => {
        note();
        const species = view.whales?.speciesOf((object as THREE.Mesh).material as THREE.Material);
        return species !== undefined && unreadyOf(view).has(species) && !needed.has(species);
      },
      () => {
        // 描ける種のクジラは通し描画に入れて、頂点とインスタンスの転送を開く前に済ませる
        const { species, dispose } = pending(view);
        dispose();
        view.whales?.hold(new Set([...unreadyOf(view)].filter((one) => species.has(one))));
        view.update(world, herd, renderer.camera);
      },
    );
    for (;;) {
      // 復帰で用意したシェーダーが失われたら、用意をやり直す
      if (!wanted(style) || born !== generation) return false;
      note();
      const { samples, dispose } = pending(view);
      // 描き終えた種は、描けない種から外す
      const left = new Set(samples.map((sample) => sample.species));
      for (const species of unreadyOf(view)) if (!left.has(species)) unreadyOf(view).delete(species);
      const missing = samples.find((sample) => needed.has(sample.species) && unreadyOf(view).has(sample.species));
      try {
        if (missing) await portal.draw(renderer.webgl, renderer.camera, missing.mesh);
      } finally {
        dispose();
      }
      if (!missing) break;
    }
    settled = style;
    // 用意の描画は窓の外が無いので、雲の履歴に残さない
    view.restart?.();
    return wanted(style) && born === generation;
  }

  /** 切り替えないことになった画風の描画先は持ち続けない */
  function drop(style: StyleId) {
    const view = views.get(style);
    if (view !== current) view?.release?.();
  }

  /** 温めるのは 1 度に 1 つ。描画の状態を取り合わないようにする */
  function prepare(style: StyleId, world: World, herd: Herd) {
    preparing = style;
    ready = null;
    progress = 0;
    const born = generation;
    warm(style, world, herd).then(
      (completed) => {
        preparing = null;
        if (completed && rift.next === style) {
          ready = style;
          progress = 1;
          if (born === generation) warmed.add(style);
          void finish(viewOf(style));
        }
        if (rift.next !== style) drop(style);
        if (!rift.next) portal.release();
      },
      (error: unknown) => {
        console.error(error);
        preparing = null;
        if (rift.next === style) cancelRift(rift);
        drop(style);
        if (!rift.next) portal.release();
      },
    );
  }

  const pace = createPrewarmPace();
  let working = false;
  /** 次に選ばれそうな画風 */
  let preferred: StyleId | null = null;
  /** 先回りの用意に失敗した画風 */
  const failed = new Set<StyleId>();

  const switching = () => preparing !== null || rift.phase !== 'idle';

  /** ほかの画風の用意に使ってよいフレームまで待つ。切り替えの間は待たせて、選ばれた画風を先に用意する */
  async function spare() {
    do await new Promise(requestAnimationFrame);
    while (switching() || finishing > 0 || (pacing() === 'paced' && pace.halted));
  }

  /** 先回りの 1 回分の作業。泳いでいる間は、フレームの延びを調べながら進める */
  async function slot(work: () => Promise<unknown>) {
    for (;;) {
      await spare();
      try {
        if (pacing() !== 'paced') {
          working = true;
          await work();
          return;
        }
        const run = () => {
          working = true;
          return work();
        };
        const allowed = () => pacing() === 'paced' && !switching() && finishing === 0;
        if (await pace.measure(run, allowed, allowed)) return;
      } finally {
        // 作業の後に遅れて止まる分も、作業中に含める
        working = false;
      }
    }
  }

  /** コンパイルだけは済ませた画風 */
  const compiled = new Set<StyleId>();

  /** 先回りの仕事が残っている。描けない間は、コンパイルを済ませた画風に残りは無い */
  const remaining = (style: StyleId) =>
    style !== rift.style && !warmed.has(style) && !failed.has(style) && !(!draws() && compiled.has(style));

  /**
   * 使われ始めたか、先に用意したい画風が別にできたら打ち切る。世界が動いている間はコンパイルだけをして、
   * 画面を止めることがある描画と焼き込みは後に回す
   */
  async function prewarmStyle(style: StyleId, world: World, herd: Herd) {
    const draw = draws();
    const born = generation;
    const moved = () => draw !== draws() || born !== generation;
    const unused = () => style !== rift.style;
    const wantedFirst = () => preferred === null || preferred === style || !remaining(preferred);
    await load(style);
    // 場面を作る前に、泳いでいて止まる環境かを小さなシェーダーで確かめる
    while (pacing() === 'paced' && !pace.trusted) await slot(() => portal.probe(renderer.webgl, renderer.camera));
    await spare();
    if (!unused() || !wantedFirst() || moved()) return;
    const view = viewOf(style);
    view.update(world, herd, renderer.camera);
    // update は波の高さのような画風をまたぐ値も書き換えるので、今の画風の値に戻す
    current.update(world, herd, renderer.camera);
    const go = () => unused() && wantedFirst() && !moved();
    const finished = await portal.prewarm(
      renderer.webgl,
      renderer.camera,
      view,
      async (work) => {
        let ran = false;
        if (go()) await slot(async () => void (go() && ((ran = true), await work())));
        return ran;
      },
      () => (pacing() === 'free' ? 8 : pace.trusted ? Math.min(4, 2 << pace.level) : 1),
      // コンパイルを待つ間に泳ぎに戻ったら、描かない
      () => draw && draws(),
    );
    if (!finished || born !== generation) return;
    compiled.add(style);
    if (!draw) return;
    await slot(async () => {
      if (!go()) return;
      try {
        await view.warmUp?.(renderer.webgl, renderer.camera);
        view.restart?.();
        if (born === generation) warmed.add(style);
      } finally {
        if (unused() && rift.next !== style) view.release?.();
      }
    });
  }

  let prewarming: 'waiting' | 'running' | 'done' = 'waiting';
  async function prewarmAll(world: World, herd: Herd) {
    prewarming = 'running';
    // 場面を作るのは数十 ms 掛かるので、泳ぎ始める前に全部作っておく
    for (const style of STYLES) {
      if (warmed.has(style) || pacing() === 'paced') continue;
      const born = generation;
      try {
        await load(style);
        await spare();
        if (style === rift.style) continue;
        viewOf(style).update(world, herd, renderer.camera);
        current.update(world, herd, renderer.camera);
      } catch (error) {
        console.error(error);
        if (born === generation) failed.add(style);
      }
    }
    for (;;) {
      if (!STYLES.some((style) => style !== rift.style && !warmed.has(style) && !failed.has(style))) break;
      const open = STYLES.filter(remaining);
      if (open.length === 0) {
        await new Promise(requestAnimationFrame);
        continue;
      }
      const style = preferred !== null && open.includes(preferred) ? preferred : open[0];
      // 失敗しても、選ばれたときにもう一度用意する
      const born = generation;
      await prewarmStyle(style, world, herd).catch((error: unknown) => {
        console.error(error);
        if (born === generation) failed.add(style);
      });
    }
    prewarming = 'done';
  }

  // コンテキストが戻ると、作ったシェーダーは残っていない
  renderer.webgl.domElement.addEventListener('webglcontextrestored', () => {
    generation++;
    portal.forget();
    compiled.clear();
    failed.clear();
    unready.clear();
    warmed.clear();
    warmed.add(rift.style);
    if (prewarming === 'done') prewarming = 'waiting';
  });

  /** クジラとカメラを、原点の移動と無関係な座標にする */
  function absoluteInput({ origin, whale }: World, camera: CameraState, length: number) {
    const absolute = ({ x, y, z }: Vec3) => ({ x: x + origin.x, y, z: z + origin.z });
    return {
      whale: { ...whale, position: absolute(whale.position) },
      camera: { ...camera, position: absolute(camera.position), target: absolute(camera.target) },
      length,
      floor,
    };
  }

  const active = () => rift.phase === 'opening' || rift.phase === 'diving';

  return {
    rift,
    /** 今の画風の場面 */
    get view() {
      return current;
    },
    /** 切り替え中は操作を受け付けない */
    get busy() {
      return holdsControls(rift);
    },
    /** 次の画風を実際に用意している最中 */
    get warming() {
      return preparing !== null;
    },
    /** ほかの画風のシェーダーを先に用意し始める。2 回目からは何もしない */
    prewarm(world: World, herd: Herd) {
      if (prewarming === 'waiting') void prewarmAll(world, herd);
    },
    /** 先回りの用意が残っている */
    get prewarming() {
      return prewarming === 'running';
    },
    /** 先回りか、切り替えた画風の残りの種の用意をしている最中。フレームが延びるのは描画の重さのせいではない */
    get prewarmWorking() {
      return working || drawing > 0;
    },
    /** 次に選ばれそうな画風を、先回りの先頭に回す */
    prefer(style: StyleId) {
      // 一覧を開くと今の画風へフォーカスが移るので、直前の推測を上書きしない
      if (style !== rift.style) preferred = style;
    },
    /** 選ばれている画風の用意が済んだ割合 (0〜1) */
    get progress() {
      if (ready !== null && ready === rift.next) return 1;
      return preparing !== null && preparing === rift.next ? progress : 0;
    },
    /** 選ばれている画風は一度用意してあるので、すぐに開く */
    get quick() {
      return rift.next !== null && warmed.has(rift.next);
    },
    /** 待っている間の輪のメッシュ */
    get waitingMeshes(): readonly THREE.Object3D[] {
      return portal.waiting.children;
    },
    /**
     * 待っている間の輪を進める。世界が止まっている画面でも毎フレーム呼ぶ。
     * visible が false の画面では出さない。渦の回転を除く見え方が変われば true を返す
     */
    wait(world: World, camera: CameraState, length: number, dt: number, options: { visible: boolean; calm: boolean }) {
      calm = options.calm;
      const input = { ...absoluteInput(world, camera, length), progress: this.progress, quick: this.quick, calm };
      const pose = waitRift(rift, input, dt);
      ring = options.visible ? pose : null;
      const before = look;
      look = ring && [rift.next, ring.x, ring.y, ring.z, ring.halfHeight].map((v) => (typeof v === 'number' ? v.toFixed(2) : v)).join();
      return look !== before;
    },
    /** いま出している輪の、画風と用意の進み具合 */
    get waitingShown() {
      return shownRing();
    },
    requestStyle(style: StyleId) {
      preferred = style;
      requestStyle(rift, style);
      if (ready !== null && ready !== rift.next) drop(ready);
      // 取りやめたら、奥の画風を持ち越さない。用意の途中なら、終わりに解放する
      if (rift.phase === 'idle') {
        ready = null;
        settled = null;
        if (preparing === null) portal.release();
      }
      onChange();
    },
    /** 切り替えの間のクジラの操作。null ならプレイヤーの操作を使う */
    drive(world: World, dashHeld: number): Controls | null {
      return driveWhale(rift, world.whale, world.origin, dashHeld);
    },
    /** 静止画でも、画がまとまるまでに描く回数 */
    get settleFrames() {
      return Math.max(current.settleFrames, active() ? viewOf(rift.next!).settleFrames : 0);
    },
    step(world: World, herd: Herd, camera: CameraState, length: number, dt: number) {
      const next = rift.next;
      if (rift.phase === 'preparing' && next && preparing === null && ready !== next) prepare(next, world, herd);
      const events = stepRift(rift, { ...absoluteInput(world, camera, length), ready: next !== null && ready === next }, dt);
      for (const event of events) {
        if (event === 'switch') {
          portal.shape(++seed);
          current.release?.();
          current = viewOf(rift.style);
          hold();
          for (const view of views.values()) setRiftClip(view.clip, 0);
          portal.release();
          ready = null;
        }
        onEvent(event);
      }
    },
    /** 描く場面を今の世界に合わせて返す。裂け目が開いていれば pass も返す */
    update(world: World, herd: Herd, camera: THREE.Camera): { view: View; pass?: RiftPass } {
      hold();
      current.update(world, herd, camera);
      if (portal.waiting.parent !== current.scene) current.scene.add(portal.waiting);
      const shown = shownRing();
      portal.showWaiting(shown && { ...shown, origin: world.origin, calm, readsDepth: current.composite !== undefined });
      const { pose, from } = rift;
      if (!active() || !pose || !from) return { view: current };
      const next = viewOf(rift.next!);
      next.update(world, herd, camera);
      setRiftClip(current.clip, -1, pose, world.origin);
      setRiftClip(next.clip, 1, pose, world.origin);
      const passed = rift.phase === 'diving' ? rift.time : 0;
      portal.place(pose, world.origin, riftOpenness(rift), rift.phase === 'opening' ? rift.time : passed + OPEN_SECONDS, from);
      return { view: current, pass: portal.pass(current, next) };
    },
  };
}
