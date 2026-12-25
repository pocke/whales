export type InputMode = 'touch' | 'desktop';

/** 最後に使われた機器を追う。coarse は主なポインタが指かどうか */
export function watchInputMode(coarse: boolean, changed: (mode: InputMode) => void) {
  let current: InputMode = coarse ? 'touch' : 'desktop';
  const use = (mode: InputMode) => {
    if (mode === current) return;
    current = mode;
    changed(mode);
  };
  const fingers = new Set<number>();
  const usePointer = (event: Event) => {
    const { type, pointerType, pointerId } = event as PointerEvent;
    if (pointerType !== 'mouse') {
      if (type === 'pointerdown') fingers.add(pointerId);
      use('touch');
    } else if (type === 'pointerdown' || fingers.size === 0) {
      // 指でボタンを押している最中にマウスが揺れても、ボタンを消さない
      use('desktop');
    }
  };
  const lift = (event: Event) => fingers.delete((event as PointerEvent).pointerId);
  // 後から登録される click や pointerdown の処理は、切り替え後の値を読む。そのため capture で受ける
  addEventListener('pointerdown', usePointer, true);
  addEventListener('pointermove', usePointer, true);
  addEventListener('pointerup', lift, true);
  addEventListener('pointercancel', lift, true);
  addEventListener('blur', () => fingers.clear());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) fingers.clear();
  });
  addEventListener('keydown', (event) => {
    if (!(event as KeyboardEvent).repeat) use('desktop');
  }, true);
  return {
    get current() {
      return current;
    },
  };
}
