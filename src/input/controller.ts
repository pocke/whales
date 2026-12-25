import { KeyState } from './keys';

const LOOK_SENSITIVITY = 0.0022;

export interface InputActions {
  isPlaying(): boolean;
  /** 角度はラジアン。yaw は右が正、pitch は上が正 */
  look(dYaw: number, dPitch: number, freeLook: boolean): void;
  zoom(wheelDelta: number): void;
  openMenu(): void;
  lockChanged(locked: boolean): void;
  lockFailed(): void;
}

export function createInput(canvas: HTMLCanvasElement, actions: InputActions) {
  const keys = new KeyState();
  let freeLook = false;

  const releaseAll = () => {
    keys.clear();
    freeLook = false;
  };

  addEventListener('keydown', (event) => {
    if (!actions.isPlaying()) {
      // 押しっぱなしのキーの自動リピートで、開いたメニューのボタンが押されないようにする
      if (event.repeat && (event.code === 'Space' || event.code === 'Enter')) event.preventDefault();
      return;
    }
    if (event.code === 'Escape') {
      actions.openMenu();
      return;
    }
    if (event.code === 'Space') event.preventDefault();
    keys.press(event.code);
  });
  addEventListener('keyup', (event) => keys.release(event.code));
  addEventListener('blur', releaseAll);

  addEventListener('mousemove', (event) => {
    if (!actions.isPlaying()) return;
    actions.look(event.movementX * LOOK_SENSITIVITY, -event.movementY * LOOK_SENSITIVITY, freeLook);
  });
  addEventListener('mousedown', (event) => {
    if (event.button === 2 && actions.isPlaying()) freeLook = true;
  });
  addEventListener('mouseup', (event) => {
    if (event.button === 2) freeLook = false;
  });
  addEventListener('contextmenu', (event) => event.preventDefault());
  addEventListener(
    'wheel',
    (event) => {
      if (!actions.isPlaying()) return;
      event.preventDefault();
      // deltaMode 1 は行単位 (Firefox)
      actions.zoom(event.deltaY * (event.deltaMode === 1 ? 33 : 1));
    },
    { passive: false },
  );

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    if (!locked) releaseAll();
    actions.lockChanged(locked);
  });
  document.addEventListener('pointerlockerror', () => actions.lockFailed());

  return {
    controls: () => keys.controls(),
    isFreeLook: () => freeLook,
    releaseAll,
    async requestLock() {
      // ロック解除の直後は、ブラウザが再ロックを拒否することがある
      try {
        await canvas.requestPointerLock();
      } catch {
        actions.lockFailed();
      }
    },
    exitLock() {
      if (document.pointerLockElement) document.exitPointerLock();
    },
  };
}
