import { NO_CONTROLS, type Controls } from '../sim/flight';
import type { PlayerInput } from '../sim/input';
import { clamp } from '../sim/math';

// どれも CSS ピクセルあたりの値なので、端末の画素密度で感覚が変わらない
const STEER_YAW = 0.005;
const STEER_PITCH = 0.004;
const LOOK_SENSITIVITY = 0.008;
/** 指が重なる近さでは、距離の比が暴れないようにする */
const MIN_PINCH = 24;

interface Point {
  x: number;
  y: number;
}

/** 指全体の中心と、最初の 2 本の指の間隔 */
function measure(points: Iterable<Point>) {
  const all = [...points];
  const [a, b] = all;
  return {
    x: all.reduce((sum, p) => sum + p.x, 0) / all.length,
    y: all.reduce((sum, p) => sum + p.y, 0) / all.length,
    spread: b ? Math.max(MIN_PINCH, Math.hypot(a.x - b.x, a.y - b.y)) : MIN_PINCH,
  };
}

/** タッチとペンを PlayerInput に変換する。1 本指で向き、2 本指で見回しとカメラ距離 */
export function createTouchInput(surface: HTMLElement, actions: { isPlaying(): boolean }) {
  const fingers = new Map<number, Point>();
  const holds = new Map<number, { button: HTMLElement; control: keyof Controls; direction: number }>();
  // 2 本指にした後は、全部の指が離れるまで見回しのままにする。残った指で急に進路が変わらないように
  let lookingAround = false;
  // 前回の read() からの累積
  let steerYaw = 0;
  let steerPitch = 0;
  let lookYaw = 0;
  let lookPitch = 0;
  let zoom = 0;

  const liftFinger = (id: number) => {
    fingers.delete(id);
    if (fingers.size === 0) lookingAround = false;
  };
  const liftAllFingers = () => {
    fingers.clear();
    lookingAround = false;
  };
  const releaseButton = (id: number) => {
    const hold = holds.get(id);
    if (!hold) return;
    holds.delete(id);
    const stillHeld = [...holds.values()].some((other) => other.button === hold.button);
    hold.button.classList.toggle('held', stillHeld);
  };
  const releaseAll = () => {
    for (const id of [...holds.keys()]) releaseButton(id);
    liftAllFingers();
    steerYaw = steerPitch = lookYaw = lookPitch = zoom = 0;
  };

  // capture しないと、要素の外へ出た指の pointerup が別の要素に届いて押しっぱなしになる
  const capture = (element: HTMLElement, event: PointerEvent) => {
    // 合成したイベントのように、ブラウザが知らないポインタでは例外になる
    try {
      element.setPointerCapture(event.pointerId);
    } catch {}
  };
  const listen = (element: HTMLElement, type: string, handler: (event: PointerEvent) => void) =>
    element.addEventListener(type, handler as EventListener);
  const releaseOn = (element: HTMLElement, release: (id: number) => void) => {
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      listen(element, type, (event) => release(event.pointerId));
    }
  };

  listen(surface, 'pointerdown', (event) => {
    if (event.pointerType === 'mouse' || !actions.isPlaying()) return;
    // preventDefault しないと、タッチの後に合成されたマウスのイベントが desktop.ts に届く
    event.preventDefault();
    capture(surface, event);
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.size > 1) lookingAround = true;
  });
  listen(surface, 'pointermove', (event) => {
    const finger = fingers.get(event.pointerId);
    if (!finger) return;
    const before = measure(fingers.values());
    finger.x = event.clientX;
    finger.y = event.clientY;
    const after = measure(fingers.values());
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    if (lookingAround) {
      lookYaw += dx * LOOK_SENSITIVITY;
      lookPitch -= dy * LOOK_SENSITIVITY;
      zoom += Math.log(before.spread / after.spread);
    } else {
      steerYaw += dx * STEER_YAW;
      steerPitch -= dy * STEER_PITCH;
    }
  });
  releaseOn(surface, liftFinger);

  // Pointer Lock 中は指の clientX が固定されていて、解除の直後に座標が飛ぶ
  document.addEventListener('pointerlockchange', liftAllFingers);
  addEventListener('blur', releaseAll);
  addEventListener('orientationchange', releaseAll);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseAll();
  });

  return {
    releaseAll,
    /** button を押している間、control を direction の向きに入れる */
    hold(button: HTMLElement, control: keyof Controls, direction: 1 | -1) {
      listen(button, 'pointerdown', (event) => {
        if (event.button !== 0 || !actions.isPlaying()) return;
        event.preventDefault();
        capture(button, event);
        holds.set(event.pointerId, { button, control, direction });
        button.classList.toggle('held', true);
      });
      releaseOn(button, releaseButton);
    },
    read(): PlayerInput {
      const controls = { ...NO_CONTROLS };
      // 同じボタンに指が 2 本あっても、1 本分にする
      for (const { control, direction } of new Map([...holds.values()].map((h) => [h.button, h])).values()) {
        controls[control] = (controls[control] ?? 0) + direction;
      }
      const input: PlayerInput = { ...controls, steerYaw, steerPitch, lookingAround, lookYaw, lookPitch, zoom };
      steerYaw = steerPitch = lookYaw = lookPitch = zoom = 0;
      return input;
    },
  };
}

export function mergeInputs(a: PlayerInput, b: PlayerInput): PlayerInput {
  const axis = (name: keyof Controls) => clamp((a[name] ?? 0) + (b[name] ?? 0), -1, 1);
  return {
    turn: axis('turn'),
    climb: axis('climb'),
    throttle: axis('throttle'),
    dash: axis('dash'),
    steerYaw: a.steerYaw + b.steerYaw,
    steerPitch: a.steerPitch + b.steerPitch,
    lookingAround: a.lookingAround || b.lookingAround,
    lookYaw: a.lookYaw + b.lookYaw,
    lookPitch: a.lookPitch + b.lookPitch,
    zoom: a.zoom + b.zoom,
  };
}
