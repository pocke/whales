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
  type RiftEvent,
} from '../sim/rift';
import type { World } from '../sim/world';
import { createRiftPortal, type RiftSide, type ScreenShape } from './rift';
import { setRiftClip, type RiftClip } from './riftClip';
import type { createRenderer, RiftPass, View } from './renderer';
import { STYLES, type StyleId } from './style';

export interface StyleView extends RiftSide, View {
  clip: RiftClip;
  settleFrames: number;
  /** しばらく描いていなかった場面の、前のフレームから持ち越す状態を捨てる */
  restart?(): void;
  warmUp?(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): Promise<void>;
  warmUpTargets(): THREE.Object3D;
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
  /** false の間は、ほかの画風を先に用意しない */
  mayPrewarm?(): boolean;
}

/** 輪が出ていないときに窓が開き始める場所。輪が出る位置 (画面の幅の 50%、高さの 38%) と、出た直後の大きさ */
const RING_PLACE = { x: 0, y: 0.24, halfHeight: 0.1 };

/** 今の画風の場面を持ち、切り替えの裂け目を進める */
export function createStyleStage(options: StageOptions) {
  const { renderer, createView, load, floor, onEvent, onChange, mayPrewarm = () => true } = options;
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
  let preparing: StyleId | null = null;
  let ready: StyleId | null = null;
  let seed = 1;
  /** 裂け目が開き始める、画面の上の形 */
  let opensFrom: ScreenShape | null = null;
  /** preparing の用意が済んだ割合 */
  let progress = 0;
  /** 一度用意し終えた画風。次に選ばれたときは、ほとんど待たない */
  const warmed = new Set<StyleId>([rift.style]);
  const wanted = (style: StyleId) => rift.phase === 'preparing' && rift.next === style;

  /** 途中で要らなくなったら打ち切って false を返す */
  async function warm(style: StyleId, world: World, herd: Herd) {
    const loading = load(style);
    // 合図を画面に出してから、止まる処理を始める
    await new Promise(requestAnimationFrame);
    await loading;
    if (!wanted(style)) return false;
    progress = 0.05;
    const view = viewOf(style);
    view.update(world, herd, renderer.camera);
    portal.shape(seed);
    await view.warmUp?.(renderer.webgl, renderer.camera);
    if (!wanted(style)) return false;
    progress = 0.2;
    await portal.warmUp(renderer.webgl, renderer.camera, current, view, () => wanted(style), (done) => (progress = 0.2 + 0.75 * done));
    // 用意の描画は窓の外が無いので、雲の履歴に残さない
    view.restart?.();
    return wanted(style);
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
    warm(style, world, herd).then(
      (completed) => {
        preparing = null;
        if (completed && rift.next === style) {
          ready = style;
          progress = 1;
          warmed.add(style);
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

  /** ほかの画風の用意に使ってよいフレームまで待つ。切り替えの間は待たせて、選ばれた画風を先に用意する */
  async function spare() {
    do await new Promise(requestAnimationFrame);
    while (preparing !== null || rift.phase !== 'idle' || !mayPrewarm());
  }

  async function prewarmStyle(style: StyleId, world: World, herd: Herd) {
    await load(style);
    await spare();
    const unused = () => style !== rift.style;
    if (!unused()) return;
    const view = viewOf(style);
    view.update(world, herd, renderer.camera);
    // update は波の高さのような画風をまたぐ値も書き換えるので、今の画風の値に戻す
    current.update(world, herd, renderer.camera);
    await portal.prewarm(renderer.webgl, renderer.camera, view, async () => {
      await spare();
      return unused();
    });
    await spare();
    if (!unused()) return;
    await view.warmUp?.(renderer.webgl, renderer.camera);
    view.restart?.();
    warmed.add(style);
    if (unused() && rift.next !== style) view.release?.();
  }

  let prewarming: 'waiting' | 'running' | 'done' = 'waiting';
  async function prewarmAll(world: World, herd: Herd) {
    prewarming = 'running';
    for (const style of STYLES) {
      if (warmed.has(style)) continue;
      // 失敗しても、選ばれたときにもう一度用意する
      await prewarmStyle(style, world, herd).catch((error: unknown) => console.error(error));
    }
    prewarming = 'done';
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
    /** ほかの画風のシェーダーを、1 フレームに 1 つずつ先に用意し始める。2 回目からは何もしない */
    prewarm(world: World, herd: Herd) {
      if (prewarming === 'waiting') void prewarmAll(world, herd);
    },
    /** 先回りの用意が残っている */
    get prewarming() {
      return prewarming === 'running';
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
    /** 次に開く裂け目の縁の形を決める値 */
    get seed() {
      return seed;
    },
    /** 次に開く裂け目が広がり始める形。null なら、輪が出る位置の小さな形から */
    openFrom(shape: ScreenShape | null) {
      opensFrom = shape;
    },
    requestStyle(style: StyleId) {
      requestStyle(rift, style);
      if (ready !== null && ready !== rift.next) drop(ready);
      // 取りやめたら、奥の画風を持ち越さない。用意の途中なら、終わりに解放する
      if (rift.phase === 'idle') {
        ready = null;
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
      const { origin, whale } = world;
      const absolute = ({ x, y, z }: Vec3) => ({ x: x + origin.x, y, z: z + origin.z });
      const events = stepRift(
        rift,
        {
          whale: { ...whale, position: absolute(whale.position) },
          camera: { ...camera, position: absolute(camera.position), target: absolute(camera.target) },
          length,
          ready: next !== null && ready === next,
          floor,
        },
        dt,
      );
      for (const event of events) {
        if (event === 'open') opensFrom = null;
        if (event === 'switch') {
          seed++;
          current.release?.();
          current = viewOf(rift.style);
          for (const view of views.values()) setRiftClip(view.clip, 0);
          portal.release();
          ready = null;
        }
        onEvent(event);
      }
    },
    /** 描く場面を今の世界に合わせて返す。裂け目が開いていれば pass も返す */
    update(world: World, herd: Herd, camera: THREE.Camera): { view: View; pass?: RiftPass } {
      current.update(world, herd, camera);
      const { pose } = rift;
      if (!active() || !pose) return { view: current };
      const next = viewOf(rift.next!);
      next.update(world, herd, camera);
      setRiftClip(current.clip, -1, pose, world.origin);
      setRiftClip(next.clip, 1, pose, world.origin);
      const passed = rift.phase === 'diving' ? rift.time : 0;
      // 画面の上で、横が縦の 1.4 倍の輪
      const projection = (camera as THREE.PerspectiveCamera).projectionMatrix.elements;
      const from = opensFrom ?? { ...RING_PLACE, halfWidth: (RING_PLACE.halfHeight * 1.4 * projection[0]) / projection[5] };
      camera.updateMatrixWorld();
      portal.place(pose, world.origin, riftOpenness(rift), rift.phase === 'opening' ? rift.time : passed + OPEN_SECONDS, camera, from);
      return { view: current, pass: portal.pass(current, next) };
    },
  };
}
