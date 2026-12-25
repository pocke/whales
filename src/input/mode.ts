export type InputMode = 'touch' | 'desktop';

/** 最後に使われた機器を追う。coarse は主なポインタが指かどうか */
export function watchInputMode(coarse: boolean, changed: (mode: InputMode) => void) {
  let current: InputMode = coarse ? 'touch' : 'desktop';
  const use = (mode: InputMode) => {
    if (mode === current) return;
    current = mode;
    changed(mode);
  };
  const usePointer = (event: Event) => use((event as PointerEvent).pointerType === 'mouse' ? 'desktop' : 'touch');
  // ボタンの click より先に切り替わるように capture で受ける
  addEventListener('pointerdown', usePointer, true);
  addEventListener('pointermove', usePointer, true);
  addEventListener('keydown', () => use('desktop'), true);
  return {
    get current() {
      return current;
    },
  };
}
