import {
  applyTakeover,
  createPilot,
  createTakeover,
  directCamera,
  releaseCamera,
  stepDivePilot,
  stepPilot,
  type Pilot,
} from '../sim/autopilot';
import type { CameraState } from '../sim/camera';
import type { FloorHeight } from '../sim/flight';
import type { PlayerInput } from '../sim/input';
import type { World } from '../sim/world';
import type { Screen } from './screen';

/** 始めてから、操作説明とボタンを消すまでの秒数 */
const QUIET_AFTER = 4;

export interface CruiseActions {
  isPlaying(): boolean;
  /** まだ読んでいない操作を捨てる */
  discardInput(): void;
}

/** fixedTitle は、URL で場所や向きを指定して景色を固定しているとき */
export function createAutoCruise(
  world: World,
  camera: CameraState,
  floor: FloorHeight,
  seabed: FloorHeight,
  fixedTitle: boolean,
  actions: CruiseActions,
) {
  let pilot: Pilot | null = null;
  let titlePilot: Pilot | null = null;
  let takeover = createTakeover();
  let distance = camera.targetDistance;
  let returning = false;
  let quiet: ReturnType<typeof setTimeout> | undefined;

  const reveal = () => {
    document.body.classList.remove('auto-quiet');
    clearTimeout(quiet);
    // フレームの経過時間で数えると、描画の遅い端末でいつまでも消えない
    if (pilot) quiet = setTimeout(() => document.body.classList.add('auto-quiet'), QUIET_AFTER * 1000);
  };

  const stop = () => {
    if (!pilot) return;
    pilot = null;
    returning = true;
    camera.targetDistance = distance;
    delete document.body.dataset.auto;
    document.getElementById('auto')?.setAttribute('aria-pressed', 'false');
    reveal();
  };

  const toggle = () => {
    if (!actions.isPlaying()) return;
    if (pilot) return stop();
    // ボタンまでマウスを動かした分が次のフレームに残っていると、始めた直後に手動へ戻る
    actions.discardInput();
    pilot = createPilot(world.whale);
    takeover = createTakeover();
    distance = camera.targetDistance;
    document.body.dataset.auto = 'on';
    document.getElementById('auto')?.setAttribute('aria-pressed', 'true');
    reveal();
  };

  addEventListener('keydown', (event) => {
    if (event.code === 'KeyO' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) toggle();
  });
  // ボタンが消えていても、画面に触れれば出てくる。マウスを動かすだけでは出さない
  addEventListener('pointerdown', () => pilot && reveal());

  return {
    toggle,
    /** 別の場所へ移ったら、前の場所の針路を忘れる */
    relocated() {
      titlePilot = null;
      if (pilot) pilot = createPilot(world.whale);
    },
    /** 追いかけるカメラが、自分で後ろへ戻らないようにする間は true */
    get holdsCamera() {
      return pilot !== null || returning;
    },
    /** 世界を進めるフレームで呼ぶ。自動で泳いでいる間は、手の入力の代わりの入力を返す */
    drive(screen: Screen['name'], manual: PlayerInput, dt: number): PlayerInput {
      if (screen === 'title' || screen === 'settings') {
        stop();
        returning = false;
        if (fixedTitle) return manual;
        titlePilot ??= createPilot(world.whale);
        // 海の中の画面では、空へ上がらない
        return world.whale.position.y < 0
          ? stepDivePilot(titlePilot, world, seabed, dt)
          : stepPilot(titlePilot, world, floor, dt);
      }
      titlePilot = null;
      if (!pilot) {
        // 右ドラッグの見回しが始まったら、そちらに任せる
        returning &&= !manual.lookingAround && releaseCamera(camera, dt);
        return manual;
      }
      if (applyTakeover(takeover, manual, dt)) {
        stop();
        return manual;
      }
      const input = stepPilot(pilot, world, floor, dt);
      directCamera(camera, pilot.seconds, dt);
      return input;
    },
  };
}
