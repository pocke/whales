import './riftHint.css';
import { DICTIONARY } from '../i18n/dictionary';
import type { Language } from '../i18n/language';
import type { StyleId } from '../render/style';
import type { RiftPhase } from '../sim/rift';
import { riftCracks, riftOutline, type RiftPoint } from '../sim/riftShape';

export interface RiftHintState {
  phase: RiftPhase;
  next: StyleId | null;
  /** 用意の済んだ割合 (0〜1) */
  progress: number;
  /** すぐに開く見込み */
  quick: boolean;
  /** 次に開く裂け目の縁の形を決める値 */
  seed: number;
}

/** quick の輪が現れるまでの時間 (ミリ秒)。riftHint.css の animation-delay と揃える */
const QUICK_DELAY = 300;
/** 輪郭の座標の -VIEW〜VIEW を要素の幅と高さに当てる */
const VIEW = 1.6;

function ringImage(seed: number, outline: readonly RiftPoint[]) {
  const path = (points: readonly RiftPoint[]) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(3)} ${(-y).toFixed(3)}`).join('');
  const lines = `${path(outline)}Z`;
  const cracks = riftCracks(seed, [...outline]).map(path).join('');
  const stroke = (d: string, color: string, width: number, opacity: number) =>
    `<path d='${d}' fill='none' stroke='${color}' stroke-width='${width}' stroke-opacity='${opacity}' stroke-linejoin='round'/>`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='${-VIEW} ${-VIEW} ${2 * VIEW} ${2 * VIEW}' preserveAspectRatio='none'>${[
    stroke(lines, '#5833f2', 0.3, 0.3),
    stroke(lines, '#1fb8ff', 0.14, 0.7),
    stroke(cracks, '#8ad4ff', 0.04, 0.8),
    stroke(lines, '#fff', 0.05, 1),
  ].join('')}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

const insideClip = (outline: readonly RiftPoint[]) =>
  `polygon(${outline
    .map(([x, y]) => `${(((x + VIEW) / (2 * VIEW)) * 100).toFixed(1)}% ${(((VIEW - y) / (2 * VIEW)) * 100).toFixed(1)}%`)
    .join(',')})`;

/**
 * 次の画風を用意する間はメインスレッドが止まるので、止まっていても動く
 * transform と scale と opacity のアニメーションと transition だけで描く
 */
export function createRiftHint(after: Element) {
  const element = document.createElement('div');
  element.className = 'rift-hint';
  element.hidden = true;
  element.innerHTML = '<div class="spot"><div class="ring"><div class="creep"><i><s></s></i><b></b></div></div><span></span></div>';
  const edge = element.querySelector('b')!;
  const inside = element.querySelector('i')!;
  let seed: number | null = null;
  const tear = (next: number) => {
    if (next === seed) return;
    seed = next;
    const outline = riftOutline(seed);
    edge.style.backgroundImage = ringImage(seed, outline);
    inside.style.clipPath = insideClip(outline);
  };
  const label = element.querySelector('span')!;
  after.after(element);
  element.addEventListener('animationend', (event) => {
    if (event.animationName !== 'rift-leave') return;
    element.hidden = true;
    element.classList.remove('leaving');
  });
  let shown = 0;
  const hide = () => {
    element.hidden = true;
    element.classList.remove('leaving');
  };
  /** quick の輪は、現れる前に隠すことがある */
  const appeared = () => !element.classList.contains('quick') || performance.now() - shown >= QUICK_DELAY;

  /** visible が false の画面では、用意の途中でも出さない */
  const show = (state: RiftHintState, visible = true) => {
    const { phase, next } = state;
    if (phase === 'preparing' && visible && next) {
      if (element.hidden || element.classList.contains('leaving')) {
        hide();
        element.classList.toggle('quick', state.quick);
        shown = performance.now();
      }
      if (element.dataset.style !== next) {
        element.dataset.style = next;
        label.dataset.i18n = next;
        label.textContent = DICTIONARY[document.documentElement.lang as Language][next];
      }
      const progress = String(Number(state.progress.toFixed(2)));
      if (element.dataset.progress !== progress) {
        element.dataset.progress = progress;
        element.style.setProperty('--progress', progress);
      }
      tear(state.seed);
      element.hidden = false;
    } else if (phase === 'opening' && visible) {
      if (element.hidden || element.classList.contains('leaving')) return;
      // まだ現れていない輪に消えるアニメーションを当てると、一瞬だけ光る
      if (!appeared()) return hide();
      element.classList.add('leaving');
    } else if (phase === 'idle' || !visible) hide();
  };

  return {
    show,
    /** 見えている輪の位置と大きさ。画面の端から端を -1〜1 とする (上が正)。見えていなければ null */
    shape() {
      if (element.hidden || element.classList.contains('leaving') || !appeared()) return null;
      const { left, top, width, height } = edge.getBoundingClientRect();
      // 輪郭の半径 1 は、要素の幅と高さの 1 / (2 * VIEW)
      return {
        x: ((left + width / 2) / innerWidth) * 2 - 1,
        y: 1 - ((top + height / 2) / innerHeight) * 2,
        halfWidth: width / VIEW / innerWidth,
        halfHeight: height / VIEW / innerHeight,
      };
    },
  };
}
