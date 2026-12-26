import type { CameraState } from '../sim/camera';
import { stepCamera } from '../sim/camera';
import type { FloorHeight } from '../sim/flight';
import { approach, wrapAngle } from '../sim/math';
import { COMPANIONS, createSleep, restWorld, sleepWeight, startSleep, stepSleep, wake } from '../sim/sleep';
import type { World } from '../sim/world';
import type { Individual } from '../whale/individual';
import type { Screen, ScreenEvent } from './screen';
import { createSleepView } from './sleepView';

export interface BedtimeActions {
  screen(): Screen['name'];
  dispatch(event: ScreenEvent): void;
  /** ポインタの固定を解除する */
  release(): void;
}

/** 眠る画面を開いてから、起きるまでを受け持つ */
export function createBedtime(
  world: World,
  camera: CameraState,
  floor: FloorHeight,
  cameraFloor: FloorHeight,
  actions: BedtimeActions,
) {
  const sleep = createSleep();
  /** 選んだが、まだ眠り始めていない長さと、選んだ時刻。眠り始める前に押されたら hurried */
  let chosen: { hours: number; at: number; hurried: boolean } | null = null;
  let startedAt = 0;
  const notice = document.getElementById('sleep-notice')!;
  let distance = 0;

  const view = createSleepView({
    start(hours) {
      chosen = { hours, at: world.clock.hour, hurried: false };
      startedAt = performance.now();
      notice.hidden = false;
      actions.dispatch('sleep');
    },
    cancel: () => actions.dispatch('back'),
  });

  function open() {
    const name = actions.screen();
    if (name !== 'playing' && name !== 'menu') return;
    actions.release();
    actions.dispatch('openSleep');
    view.show(world.clock.hour);
  }

  const interrupt = () => {
    if (actions.screen() !== 'sleeping') return;
    notice.hidden = true;
    if (chosen) chosen.hurried = true;
    else wake(sleep, world.clock);
  };

  // 「おやすみ」を 2 回押したり、ホイールの余韻が届いたりしても、すぐには起こさない
  const touched = () => {
    if (performance.now() - startedAt > 500) interrupt();
  };

  addEventListener('keydown', (event) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (actions.screen() === 'sleeping') interrupt();
    else if (event.code === 'KeyN') open();
  });
  addEventListener('pointerdown', touched, true);
  addEventListener('wheel', touched, { passive: true });

  return {
    sleep,
    open,
    interrupt,
    /**
     * 眠っている画面のフレームで呼ぶ。世界を進めたら true。
     * ready でない間 (裂け目が開いている間) は眠り始めないので、呼ぶ側がいつも通りに進める
     */
    rest(elapsed: number, ready: boolean, player: Individual): boolean {
      // コマ落ちする端末でも十数秒で起きるように、MAX_DT では切らない。裏に回っていた時間は飛ばさない
      const dt = Math.min(elapsed, 1);
      if (chosen !== null) {
        if (!ready) return false;
        // 裂け目を待つ間に進んだ分を引いて、選んだときに見せた時刻に起きる
        const waited = (world.clock.hour - chosen.at + 24) % 24;
        startSleep(sleep, world.clock, chosen.hours - waited);
        if (chosen.hurried) wake(sleep, world.clock);
        chosen = null;
        distance = camera.targetDistance;
      }
      restWorld(world, player.species, player.length, floor, dt, sleep.phase === 'waking');
      stepSleep(sleep, world.clock, dt);
      const weight = sleepWeight(sleep);
      if (sleep.phase === 'sleeping') {
        camera.lookYaw = wrapAngle(camera.lookYaw + dt * 0.12 * weight);
        camera.lookPitch = approach(camera.lookPitch, 0.35, dt, 1.5);
        const wanted = COMPANIONS[player.species] > 0 ? 40 : 28;
        camera.targetDistance = approach(camera.targetDistance, Math.max(distance, wanted), dt, 1.5);
      } else {
        camera.lookYaw = approach(wrapAngle(camera.lookYaw), 0, dt, 0.5);
        camera.lookPitch = approach(camera.lookPitch, 0, dt, 0.5);
        camera.targetDistance = approach(camera.targetDistance, distance, dt, 0.6);
      }
      stepCamera(camera, world.whale, { freeLook: true, title: false }, dt, cameraFloor);
      if (sleep.phase === 'awake') {
        camera.targetDistance = distance;
        actions.dispatch('woke');
      }
      return true;
    },
  };
}
