import './riftHint.css';
import type { RiftPhase } from '../sim/rift';

/**
 * 次の画風を用意する間はメインスレッドが止まるので、止まっていても動く
 * transform と scale と opacity のアニメーションだけで描く
 */
export function createRiftHint(after: Element) {
  const element = document.createElement('div');
  element.className = 'rift-hint';
  element.hidden = true;
  element.append(document.createElement('i'), document.createElement('b'));
  after.after(element);
  element.addEventListener('animationend', (event) => {
    if (event.target !== element) return;
    element.hidden = true;
    element.classList.remove('leaving');
  });
  /** visible が false の画面では、用意の途中でも出さない */
  return (phase: RiftPhase, visible = true) => {
    if (phase === 'preparing' && visible) {
      element.hidden = false;
      element.classList.remove('leaving');
    } else if (phase === 'opening' && !element.hidden) element.classList.add('leaving');
    else if (phase === 'idle' || !visible) {
      element.hidden = true;
      element.classList.remove('leaving');
    }
  };
}
