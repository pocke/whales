import { STYLES, type StyleId } from '../render/style';
import { bindPress } from './buttons';

const GAP = 8;

export function placeBelow(anchor: { right: number; bottom: number }, width: number, viewportWidth: number) {
  const right = Math.max(GAP, Math.min(viewportWidth - anchor.right, viewportWidth - width - GAP));
  return { top: anchor.bottom + GAP, right };
}

/** 泳ぎながら画風を選ぶ一覧。開いていても世界は止めない */
export function createStyleMenu(
  list: HTMLElement,
  toggle: HTMLElement,
  choose: (style: StyleId) => void,
  consider: (style: StyleId) => void,
) {
  const items = STYLES.map((style) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.dataset.quickStyle = style;
    item.dataset.i18n = style;
    return item;
  });
  list.append(...items);
  let current: StyleId = STYLES[0];
  let preparing = false;

  const mark = () => {
    for (const item of items) {
      const chosen = item.dataset.quickStyle === current;
      item.setAttribute('aria-pressed', String(chosen));
      item.toggleAttribute('data-preparing', chosen && preparing);
    }
    toggle.toggleAttribute('data-preparing', preparing);
    toggle.setAttribute('aria-busy', String(preparing));
  };

  const close = (keyboard = false) => {
    if (list.hidden) return;
    const focused = list.contains(document.activeElement);
    list.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    if (!focused) return;
    if (keyboard) toggle.focus();
    else (document.activeElement as HTMLElement).blur();
  };

  const open = () => {
    list.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    const { top, right } = placeBelow(toggle.getBoundingClientRect(), list.offsetWidth, innerWidth);
    list.style.top = `${top}px`;
    list.style.right = `${right}px`;
  };

  items.forEach((item, i) => {
    bindPress(item, (keyboard) => {
      choose(STYLES[i]!);
      close(keyboard);
    });
    for (const type of ['pointerenter', 'pointerdown', 'focus']) item.addEventListener(type, () => consider(STYLES[i]!));
  });
  addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target as Node;
      if (!list.contains(target) && !toggle.contains(target)) close();
    },
    true,
  );
  // 捕まえないと、一覧を閉じる Esc でメニューも開く
  addEventListener(
    'keydown',
    (event) => {
      if (event.code !== 'Escape' || list.hidden) return;
      event.stopPropagation();
      event.preventDefault();
      close(true);
    },
    true,
  );
  addEventListener('resize', () => close());
  for (const part of [list, toggle]) {
    part.addEventListener('focusout', ({ relatedTarget }) => {
      // Safari はクリックしたボタンにフォーカスを移さないので、行き先が無いときは閉じない
      const next = relatedTarget as Node | null;
      if (next && !list.contains(next) && next !== toggle) close();
    });
  }
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', list.id);
  mark();

  return {
    /** keyboard はキーボードで押したとき。今の画風へフォーカスを移す */
    toggle(keyboard: boolean) {
      if (!list.hidden) close(keyboard);
      else {
        open();
        // まだ触れていないうちは、一覧で次に並ぶ画風が選ばれるとみなす
        consider(STYLES[(STYLES.indexOf(current) + 1) % STYLES.length]!);
        if (keyboard) items.find((item) => item.dataset.quickStyle === current)?.focus();
      }
      // マウスで押したボタンにフォーカスが残ると、泳ぎながら押した Enter で開き直す
      if (!keyboard) toggle.blur();
    },
    close,
    isOpen: () => !list.hidden,
    show(style: StyleId) {
      current = style;
      mark();
    },
    setPreparing(next: boolean) {
      if (next === preparing) return;
      preparing = next;
      mark();
    },
  };
}
