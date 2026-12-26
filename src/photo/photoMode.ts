import { photoFraming } from '../ui/framing';
import { DICTIONARY, type MessageKey } from '../i18n/dictionary';
import type { Language } from '../i18n/language';
import type { FloorHeight } from '../sim/flight';
import { adjustPhotoView, PHOTO_LIMITS, photoCamera, photoViewFrom, type PhotoView } from '../sim/photoCamera';
import type { CameraState } from '../sim/camera';
import { formatHour, setHour, type Clock } from '../sim/time';
import type { WhaleState } from '../sim/flight';
import { photoFileName } from './capture';

export interface PhotoActions {
  open(): void;
  close(): void;
  changed(): void;
  /** UI を含まない画面を、画面の画素の scale 倍で撮る */
  capture(scale: number): Promise<{ blob: Blob; width: number; height: number }>;
}

const DRAG_YAW = 0.006;
const DRAG_PITCH = 0.005;
const WHEEL_DISTANCE = 0.001;

/** [増やすキー, 減らすキー, 1 秒あたりの量] */
const KEYS = {
  yaw: ['KeyD', 'KeyA', 1],
  distance: ['KeyS', 'KeyW', 30],
  height: ['Space', 'Shift', 10],
  roll: ['KeyE', 'KeyQ', 0.6],
  zoom: ['KeyX', 'KeyZ', 0.8],
} as const;

const keyOf = (code: string) => code.replace(/^Shift(Left|Right)$/, 'Shift');

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function createPhotoMode(canvas: HTMLElement, actions: PhotoActions) {
  const panel = element('photo');
  const sliders = ['height', 'distance', 'zoom', 'roll'] as const;
  const slider = (key: string) => element<HTMLInputElement>(`photo-${key}`);
  const hour = slider('hour');
  const hideWhale = element<HTMLInputElement>('photo-hide-whale');
  const double = element<HTMLInputElement>('photo-double');
  const save = element<HTMLButtonElement>('photo-save');
  const share = element<HTMLButtonElement>('photo-share');
  const toggle = element<HTMLButtonElement>('photo-toggle');
  const status = element('photo-status');
  const pointers = new Map<number, { x: number; y: number }>();
  const held = new Set<string>();
  let view: PhotoView | null = null;
  let restore: (() => void) | null = null;
  let clock: Clock;
  /** 共有が操作の直後ではないと断られたときに、次の操作で渡すファイル */
  let pending: File | null = null;
  /** 写り方が変わるたびに増やす。撮影や共有の間に変わると、撮った画像は古い */
  let edition = 0;
  const outdate = () => {
    pending = null;
    edition++;
  };

  const canShare = () =>
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [new File([], 'whales.png', { type: 'image/png' })] });

  const say = (key: MessageKey | null, text = '') => {
    // data-i18n は言語を切り替えたときに使われるだけなので、今の言語の文言も自分で入れる
    if (key) status.dataset.i18n = key;
    else delete status.dataset.i18n;
    status.textContent = key ? DICTIONARY[document.documentElement.lang as Language][key] : text;
  };

  function sync() {
    if (!view) return;
    for (const key of sliders) slider(key).value = String(view[key]);
    element('photo-hour-value').textContent = formatHour(clock.hour);
  }

  function move(change: Partial<PhotoView>) {
    if (!view) return;
    view = adjustPhotoView(view, change);
    outdate();
    sync();
    actions.changed();
  }

  for (const key of sliders) {
    const [min, max] = PHOTO_LIMITS[key];
    Object.assign(slider(key), { min: String(min), max: String(max), step: 'any' });
    slider(key).addEventListener('input', () => view && move({ [key]: Number(slider(key).value) - view[key] }));
  }
  hour.addEventListener('input', () => {
    setHour(clock, Number(hour.value));
    move({});
  });
  hideWhale.addEventListener('change', () => move({}));
  const unfold = (open: boolean) => {
    toggle.setAttribute('aria-expanded', String(open));
    element('photo-controls').hidden = !open;
    // 横長では写りが変わらないので、撮った画像を使い続ける
    if (innerWidth <= innerHeight) outdate();
    actions.changed();
  };
  toggle.addEventListener('click', () => unfold(toggle.getAttribute('aria-expanded') !== 'true'));
  element('photo-exit').addEventListener('click', () => actions.close());

  /** 共有の結果が出るまで、重ねて押せないようにする */
  async function exclusively(work: () => Promise<void> | void) {
    save.disabled = share.disabled = true;
    try {
      await work();
    } catch (error) {
      console.error(error);
      say('photoFailed');
    }
    save.disabled = share.disabled = false;
  }

  async function take() {
    const { blob, width, height } = await actions.capture(double.checked ? 2 : 1);
    const file = new File([blob], photoFileName(new Date()), { type: 'image/png' });
    return { file, label: `${file.name} (${width}×${height})` };
  }

  save.addEventListener('click', () =>
    exclusively(async () => {
      const { file, label } = await take();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = file.name;
      link.click();
      // 直後に解放すると、保存が始まる前に消えるブラウザがある
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      say(null, label);
    }),
  );

  /** made は、file を撮ったときの edition */
  async function send(file: File, made: number) {
    try {
      await navigator.share({ files: [file] });
      pending = null;
      say(null);
    } catch (error) {
      const { name } = error as DOMException;
      if (name === 'AbortError') return;
      if (name !== 'NotAllowedError') throw error;
      pending = made === edition ? file : null;
      say('photoShareAgain');
    }
  }

  share.addEventListener('click', () =>
    exclusively(async () => {
      const made = edition;
      await send(pending ?? (await take()).file, made);
    }),
  );
  double.addEventListener('change', outdate);
  addEventListener('resize', outdate);

  canvas.addEventListener('pointerdown', (event) => {
    if (!view) return;
    event.preventDefault();
    // キーでの操作が、直前に触ったつまみではなくカメラに効くようにする
    panel.focus();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {}
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  });
  canvas.addEventListener('pointermove', (event) => {
    const last = pointers.get(event.pointerId);
    if (!view || !last) return;
    const before = [...pointers.values()];
    const dx = event.clientX - last.x;
    const dy = event.clientY - last.y;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const after = [...pointers.values()];
    if (after.length >= 2) {
      // 2 本指は、開閉で距離、そろって上下に動かすと高さ
      const spread = ([a, b]: { x: number; y: number }[]) => Math.max(24, Math.hypot(a!.x - b!.x, a!.y - b!.y));
      move({ distance: view.distance * (spread(before) / spread(after) - 1), height: (dy / 2) * 0.1 });
    } else if (event.buttons & 2) {
      move({ height: dy * 0.1, roll: dx * 0.005 });
    } else {
      move({ yaw: dx * DRAG_YAW, pitch: -dy * DRAG_PITCH });
    }
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, (event) => pointers.delete((event as PointerEvent).pointerId));
  }
  canvas.addEventListener('contextmenu', (event) => view && event.preventDefault());
  canvas.addEventListener(
    'wheel',
    (event) => view && move({ distance: view.distance * Math.expm1(event.deltaY * WHEEL_DISTANCE) }),
    { passive: true },
  );

  addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'KeyP' && !event.repeat) {
      if (view) actions.close();
      else actions.open();
      return;
    }
    // Space はフォーカスのあるボタンやチェック欄を押すキーなので、そのときは使わない
    // Shift は Shift+Tab にも使うので、ボタンやつまみにフォーカスがあるときは Space と同じく使わない
    const code = keyOf(event.code);
    const onControl = event.target instanceof HTMLElement && event.target.matches('button, input');
    if (!view || ((code === 'Space' || code === 'Shift') && onControl)) return;
    if (Object.values(KEYS).some(([plus, minus]) => code === plus || code === minus)) {
      event.preventDefault();
      held.add(code);
    }
  });
  addEventListener('keyup', (event) => held.delete(keyOf(event.code)));
  addEventListener('blur', () => held.clear());

  return {
    get hidesWhale() {
      return view !== null && hideWhale.checked;
    },
    framing() {
      const open = !element('photo-controls').hidden;
      return photoFraming(innerWidth, innerHeight, open ? panel.getBoundingClientRect() : null, view?.zoom ?? 1);
    },
    enter(camera: CameraState, worldClock: Clock, whale: WhaleState, length: number) {
      clock = worldClock;
      const { hour: before, skip } = clock;
      restore = () => Object.assign(clock, { hour: before, skip });
      clock.skip = null;
      view = photoViewFrom(camera, whale, length);
      slider('distance').min = String(view.near);
      hour.value = String(clock.hour);
      hideWhale.checked = false;
      const coarse = matchMedia('(pointer: coarse)').matches;
      share.hidden = !(coarse && canShare());
      // スマホではつまみがクジラを隠すので、畳んだ状態で始める
      unfold(!coarse);
      say(null);
      outdate();
      panel.hidden = false;
      sync();
      panel.focus();
    },
    exit() {
      restore?.();
      view = null;
      held.clear();
      pointers.clear();
      panel.hidden = true;
    },
    step(dt: number) {
      if (!view || held.size === 0) return;
      const change: Partial<PhotoView> = {};
      for (const [key, [plus, minus, rate]] of Object.entries(KEYS)) {
        const direction = Number(held.has(plus)) - Number(held.has(minus));
        if (direction) change[key as keyof PhotoView] = direction * rate * dt;
      }
      move(change);
    },
    camera(whale: WhaleState, floor: FloorHeight) {
      return photoCamera(view!, whale, floor);
    },
  };
}
