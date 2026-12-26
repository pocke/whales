import type { MessageKey } from '../i18n/dictionary';
import type { Controls } from '../sim/flight';
import { isAppleTouchDevice } from './platform';

export type ButtonSpec = {
  id: string;
  label: MessageKey;
  /** 24x24 の SVG の path。線で描く */
  icon: string;
} & (
  /** keyboard はキーボードで押したとき */
  | { press(keyboard: boolean): void }
  /** 押し始めと離したときを別に受ける。長押しに使う */
  | { down(): void; up(): void; cancel(): void }
  /** 押している間だけ control を direction の向きに入れる */
  | { control: keyof Controls; direction: 1 | -1 }
);

export type BindHold = (button: HTMLElement, control: keyof Controls, direction: 1 | -1) => void;

export const ICONS = {
  menu: 'M5 7h14M5 12h14M5 17h14',
  style: 'M12 3a9 9 0 1 0 0 18c1.5 0 2-.8 2-1.8 0-1.6 1-2.2 2.5-2.2H19c1.2 0 2-1 2-2.5A9 9 0 0 0 12 3zM7.5 11h.01M10 7.5h.01M14.5 7.5h.01',
  sleep: 'M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z',
  fullscreen: 'M9 4H4v5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  photo: 'M4 8h4l2-3h4l2 3h4v11H4zM12 10.5a3 3 0 1 0 .01 0z',
  auto: 'M3 13q3-6 9-6t9 6M3 18q3-2 4.5 0t4.5 0t4.5 0t4.5 0',
  call: 'M6 12h.01M10 8a6 6 0 0 1 0 8M14 5a10 10 0 0 1 0 14',
  ability: 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z',
};

export const SPEED_BUTTONS: ButtonSpec[] = [
  { id: 'faster', label: 'faster', icon: 'M5 6l6 6-6 6M13 6l6 6-6 6', control: 'throttle', direction: 1 },
  { id: 'slower', label: 'slower', icon: 'M9 6l6 6-6 6', control: 'throttle', direction: -1 },
];

export const LIFT_BUTTONS: ButtonSpec[] = [
  { id: 'rise', label: 'rise', icon: 'M12 19V5M6 11l6-6 6 6', control: 'climb', direction: 1 },
  { id: 'sink', label: 'sink', icon: 'M12 5v14M6 13l6 6 6-6', control: 'climb', direction: -1 },
  { id: 'dash', label: 'dash', icon: 'M13 3L5 13h6l-1 8 8-10h-6z', control: 'dash', direction: 1 },
];

const SVG = 'http://www.w3.org/2000/svg';

function createButton(spec: ButtonSpec, bindHold: BindHold) {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = spec.id;
  button.dataset.i18nLabel = spec.label;
  const icon = document.createElementNS(SVG, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', spec.icon);
  icon.append(path);
  const text = document.createElement('span');
  text.dataset.i18n = spec.label;
  button.append(icon, text);

  if ('control' in spec) {
    bindHold(button, spec.control, spec.direction);
    return button;
  }
  if ('down' in spec) {
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      // 指が外へ出ても、離したことがこのボタンに届くようにする。合成したイベントでは例外になる
      try {
        button.setPointerCapture(event.pointerId);
      } catch {}
      spec.down();
    });
    button.addEventListener('pointerup', ({ clientX, clientY }) => {
      // ほかのボタンと同じく、外で離したら押さなかったことにする
      if (button.contains(document.elementFromPoint(clientX, clientY))) spec.up();
      else spec.cancel();
    });
    button.addEventListener('pointercancel', () => spec.cancel());
    button.addEventListener('lostpointercapture', () => spec.cancel());
    // キーボードで押したときは pointer のイベントが出ない
    button.addEventListener('click', (event) => {
      if (event.detail !== 0) return;
      spec.down();
      spec.up();
    });
    return button;
  }
  bindPress(button, spec.press);
  return button;
}

export function bindPress(button: HTMLElement, press: (keyboard: boolean) => void) {
  button.addEventListener('click', (event) => press(event.detail === 0));
  // 2 本以上の指が触れると click が出ないことがあるので、タッチは touchend で受ける。
  // preventDefault で click を止めて 2 回押されないようにする。
  // pointerType では分けない。Apple Pencil は pen でも TouchEvent を出す
  button.addEventListener('touchend', (event) => {
    event.preventDefault();
    // changedTouches には、同時に離れた他の要素の指も入る
    const lifted = [...event.changedTouches].some(
      ({ target, clientX, clientY }) =>
        button.contains(target as Node) && button.contains(document.elementFromPoint(clientX, clientY)),
    );
    if (lifted) press(false);
  });
}

export function fillButtons(container: HTMLElement, specs: ButtonSpec[], bindHold: BindHold) {
  container.append(...specs.map((spec) => createButton(spec, bindHold)));
}

/** 全画面にできないか、iPadOS のように下へのスワイプで全画面を抜けてしまう端末では undefined */
export function fullscreenButton(): ButtonSpec | undefined {
  if (!document.fullscreenEnabled || isAppleTouchDevice(navigator)) return undefined;
  return {
    id: 'fullscreen',
    label: 'fullscreen',
    icon: ICONS.fullscreen,
    press() {
      const done = document.fullscreenElement
        ? document.exitFullscreen()
        : document.documentElement.requestFullscreen();
      done.catch((error: unknown) => console.warn(error));
    },
  };
}
