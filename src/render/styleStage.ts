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
import { createRiftPortal, type RiftSide } from './rift';
import { setRiftClip, type RiftClip } from './riftClip';
import type { createRenderer, RiftPass, View } from './renderer';
import type { StyleId } from './style';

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
}

/** 今の画風の場面を持ち、切り替えの裂け目を進める */
export function createStyleStage(options: StageOptions) {
  const { renderer, createView, load, floor, onEvent, onChange } = options;
  const rift = createRift(options.initial);
  const portal = createRiftPortal(renderer.depthMode === 'reversed');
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

  async function prepare(style: StyleId, world: World, herd: Herd) {
    // 合図を画面に出してから、止まる処理を始める
    const loading = load(style);
    await new Promise(requestAnimationFrame);
    await loading;
    const view = viewOf(style);
    view.update(world, herd, renderer.camera);
    portal.shape(seed++);
    await view.warmUp?.(renderer.webgl, renderer.camera);
    await portal.warmUp(renderer.webgl, renderer.camera, current, view);
    // 用意の描画は窓の外が無いので、雲の履歴に残さない
    view.restart?.();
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
    requestStyle(style: StyleId) {
      requestStyle(rift, style);
      onChange();
    },
    /** 切り替えの間のクジラの操作。null ならプレイヤーの操作を使う */
    drive(world: World, dt: number): Controls | null {
      return driveWhale(rift, world.whale, world.origin, dt);
    },
    /** 静止画でも、画がまとまるまでに描く回数 */
    get settleFrames() {
      return Math.max(current.settleFrames, active() ? viewOf(rift.next!).settleFrames : 0);
    },
    step(world: World, herd: Herd, camera: CameraState, length: number, dt: number) {
      const next = rift.next;
      if (rift.phase === 'preparing' && next && preparing !== next && ready !== next) {
        preparing = next;
        prepare(next, world, herd).then(
          () => {
            ready = next;
            preparing = null;
          },
          (error: unknown) => {
            console.error(error);
            preparing = null;
            cancelRift(rift);
            portal.release();
          },
        );
      }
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
        if (event === 'switch') {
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
      portal.place(pose, world.origin, riftOpenness(rift), rift.phase === 'opening' ? rift.time : passed + OPEN_SECONDS);
      return { view: current, pass: portal.pass(current, next) };
    },
  };
}
