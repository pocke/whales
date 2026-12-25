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
  /** 選んだが、まだ眠り始めていない長さ */
  let chosen: number | null = null;
  let distance = 0;
  /** 起き始めたときの視点。起きながら、ここから後ろへ戻る */
  let turned: { yaw: number; pitch: number; weight: number } | null = null;

  const view = createSleepView({
    start(hours) {
      chosen = hours;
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
    if (chosen === null) return wake(sleep, world.clock);
    chosen = null;
    actions.dispatch('woke');
  };

  addEventListener('keydown', (event) => {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (actions.screen() === 'sleeping') interrupt();
    else if (event.code === 'KeyN') open();
  });
  addEventListener('pointerdown', interrupt, true);
  addEventListener('wheel', interrupt, { passive: true });

  return {
    sleep,
    open,
    /**
     * 眠っている画面のフレームで呼ぶ。世界を進めたら true。
     * ready でない間 (裂け目が開いている間) は眠り始めないので、呼ぶ側がいつも通りに進める
     */
    rest(elapsed: number, ready: boolean, player: Individual): boolean {
      // コマ落ちする端末でも十数秒で起きるように、MAX_DT では切らない。裏に回っていた時間は飛ばさない
      const dt = Math.min(elapsed, 1);
      if (chosen !== null) {
        if (!ready) return false;
        startSleep(sleep, world.clock, chosen);
        chosen = null;
        distance = camera.targetDistance;
        turned = null;
      }
      restWorld(world, player.species, player.length, floor, dt);
      stepSleep(sleep, world.clock, dt);
      const weight = sleepWeight(sleep);
      if (sleep.phase === 'sleeping') {
        camera.lookYaw = wrapAngle(camera.lookYaw + dt * 0.12 * weight);
        camera.lookPitch = approach(camera.lookPitch, 0.35, dt, 1.5);
        const wanted = COMPANIONS[player.species] > 0 ? 40 : 28;
        camera.targetDistance = approach(camera.targetDistance, Math.max(distance, wanted), dt, 1.5);
      } else {
        turned ??= { yaw: wrapAngle(camera.lookYaw), pitch: camera.lookPitch, weight: weight || 1 };
        camera.lookYaw = (turned.yaw * weight) / turned.weight;
        camera.lookPitch = (turned.pitch * weight) / turned.weight;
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
