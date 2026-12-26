import type { Controls } from '../sim/flight';
import type { PlayerInput } from '../sim/input';

/** [正の向きのキー, 負の向きのキー] */
const BINDINGS: Record<keyof Controls, readonly [readonly string[], readonly string[]]> = {
  turn: [['KeyD'], ['KeyA']],
  climb: [['Space'], ['KeyC']],
  throttle: [['KeyW'], ['KeyS']],
  // Windows は右の Shift を 8 秒押し続けると「フィルターキー」の確認を出すので、左だけにする
  dash: [['ShiftLeft'], []],
};

export class KeyState {
  private readonly pressed = new Set<string>();

  press(code: string): void {
    this.pressed.add(code);
  }

  release(code: string): void {
    this.pressed.delete(code);
  }

  clear(): void {
    this.pressed.clear();
  }

  controls(): Controls {
    const axis = (name: keyof Controls) => {
      const [positive, negative] = BINDINGS[name].map((codes) => codes.some((code) => this.pressed.has(code)));
      return Number(positive) - Number(negative);
    };
    return { turn: axis('turn'), climb: axis('climb'), throttle: axis('throttle'), dash: axis('dash') };
  }
}

const LOOK_SENSITIVITY = 0.0022;
const ZOOM_SENSITIVITY = 0.001;

export interface InputActions {
  isPlaying(): boolean;
  openMenu(): void;
  /** released は、exitLock による解除のとき true */
  lockChanged(locked: boolean, released: boolean): void;
  lockFailed(): void;
}

/** キーボードとマウスを PlayerInput に変換する */
export function createDesktopInput(canvas: HTMLCanvasElement, actions: InputActions) {
  const keys = new KeyState();
  let lookingAround = false;
  // 前回の read() からの累積
  let steerYaw = 0;
  let steerPitch = 0;
  let lookYaw = 0;
  let lookPitch = 0;
  let zoom = 0;
  let spaceHeldInPlay = false;

  const releaseAll = () => {
    keys.clear();
    lookingAround = false;
    steerYaw = steerPitch = lookYaw = lookPitch = zoom = 0;
  };

  addEventListener('keydown', (event) => {
    if (!actions.isPlaying()) {
      // 押しっぱなしのキーの自動リピートで、開いたメニューのボタンが押されないようにする
      if (event.repeat && (event.code === 'Space' || event.code === 'Enter')) event.preventDefault();
      return;
    }
    if (event.code === 'Escape') {
      // メニューを閉じた Esc を押し続けても、開き直さない
      if (!event.repeat) actions.openMenu();
      return;
    }
    if (event.code === 'Space') {
      event.preventDefault();
      spaceHeldInPlay = true;
      // ボタンにフォーカスがあるときの Space は、そのボタンへの操作のつもりかもしれないので上昇しない
      if ((event.target as Element | null)?.closest?.('button')) return;
    }
    keys.press(event.code);
  });
  addEventListener('keyup', (event) => {
    // プレイ中に押した Space をメニューで離したとき、フォーカスのあるボタンが押されないようにする
    if (event.code === 'Space' && spaceHeldInPlay) {
      event.preventDefault();
      spaceHeldInPlay = false;
    }
    keys.release(event.code);
    // Windows では、両方の Shift を押すと、先に離した方の keyup が届かない
    if (event.code.startsWith('Shift') && !event.shiftKey) keys.release('ShiftLeft');
  });
  addEventListener('blur', () => {
    releaseAll();
    // releaseAll はメニューを開くときにも呼ぶので、ここでだけ忘れる
    spaceHeldInPlay = false;
  });

  // ペンやタッチでもブラウザは mousemove を合成するので、直前のポインタがマウスでなければ読まない
  let otherPointer = false;
  const trackPointer = (event: Event) => (otherPointer = (event as PointerEvent).pointerType !== 'mouse');
  addEventListener('pointerdown', trackPointer, true);
  addEventListener('pointermove', trackPointer, true);

  addEventListener('mousemove', (event) => {
    if (!actions.isPlaying() || otherPointer) return;
    // iOS 16 以前の Safari には movementX が無い
    const yaw = (event.movementX || 0) * LOOK_SENSITIVITY;
    const pitch = -(event.movementY || 0) * LOOK_SENSITIVITY;
    if (lookingAround) {
      lookYaw += yaw;
      lookPitch += pitch;
    } else {
      steerYaw += yaw;
      steerPitch += pitch;
    }
  });
  addEventListener('mousedown', (event) => {
    if (event.button === 2 && actions.isPlaying()) lookingAround = true;
  });
  addEventListener('mouseup', (event) => {
    if (event.button === 2) lookingAround = false;
  });
  addEventListener('contextmenu', (event) => {
    if (actions.isPlaying()) event.preventDefault();
  });
  addEventListener(
    'wheel',
    (event) => {
      if (!actions.isPlaying()) return;
      event.preventDefault();
      // Shift を押している間のホイールを、横のスクロールとして送るブラウザがある
      const delta = event.deltaY || (event.shiftKey ? event.deltaX : 0);
      // deltaMode 1 は行単位 (Firefox)
      zoom += delta * (event.deltaMode === 1 ? 33 : 1) * ZOOM_SENSITIVITY;
    },
    { passive: false },
  );

  const canLockPointer = typeof canvas.requestPointerLock === 'function';
  let releasing = false;
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    if (!locked) releaseAll();
    actions.lockChanged(locked, !locked && releasing);
    releasing = false;
  });
  document.addEventListener('pointerlockerror', () => actions.lockFailed());

  return {
    canLockPointer,
    releaseAll,
    read(): PlayerInput {
      const input: PlayerInput = { ...keys.controls(), steerYaw, steerPitch, lookingAround, lookYaw, lookPitch, zoom };
      steerYaw = steerPitch = lookYaw = lookPitch = zoom = 0;
      return input;
    },
    async requestLock() {
      // ロック解除の直後は、ブラウザが再ロックを拒否することがある
      try {
        await canvas.requestPointerLock();
      } catch {
        actions.lockFailed();
      }
    },
    exitLock() {
      if (!document.pointerLockElement) return;
      releasing = true;
      document.exitPointerLock();
    },
  };
}
