import './riftHint.css';

/**
 * 次の画風を用意する間はメインスレッドが止まるので、止まっていても動く
 * transform と opacity のアニメーションだけで描く
 */
export function createRiftHint(after: Element) {
  const element = document.createElement('div');
  element.className = 'rift-hint';
  element.hidden = true;
  element.append(document.createElement('i'), document.createElement('b'));
  after.after(element);
  return (shown: boolean) => {
    if (element.hidden === shown) element.hidden = !shown;
  };
}
