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
}

/** quick の輪が現れるまでの時間 (ミリ秒)。riftHint.css の animation-delay と揃える */
const QUICK_DELAY = 300;
const SEED = 7;
/** 輪郭の座標の -VIEW〜VIEW を要素の幅と高さに当てる */
const VIEW = 1.6;

const outline = riftOutline(SEED);

function ringImage() {
  const path = (points: readonly RiftPoint[]) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(3)} ${(-y).toFixed(3)}`).join('');
  const lines = `${path(outline)}Z`;
  const cracks = riftCracks(SEED, outline).map(path).join('');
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

const insideClip = `polygon(${outline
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
  element.querySelector('b')!.style.backgroundImage = ringImage();
  element.querySelector('i')!.style.clipPath = insideClip;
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
  /**
   * visible が false の画面では、用意の途中でも出さない。
   * exit は本物の裂け目が開く画面上の位置で、輪をそこへ寄せながら消す
   */
  return (state: RiftHintState, visible = true, exit?: () => { x: number; y: number } | null) => {
    const { phase, next } = state;
    if (phase === 'preparing' && visible && next) {
      if (element.hidden || element.classList.contains('leaving')) {
        hide();
        element.classList.toggle('quick', state.quick);
        element.style.translate = '';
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
      element.hidden = false;
    } else if (phase === 'opening' && visible) {
      if (element.hidden || element.classList.contains('leaving')) return;
      // まだ現れていない輪に消えるアニメーションを当てると、一瞬だけ光る
      if (element.classList.contains('quick') && performance.now() - shown < QUICK_DELAY) return hide();
      const to = exit?.();
      if (to) element.style.translate = `${to.x - innerWidth * 0.5}px ${to.y - innerHeight * 0.38}px`;
      element.classList.add('leaving');
    } else if (phase === 'idle' || !visible) hide();
  };
}
