import { DICTIONARY, type MessageKey } from '../i18n/dictionary';
import type { GetStorage, Language } from '../i18n/language';
import { sharedUrl, worldUrl, type Scene } from '../share/scene';
import { pickWorld, saveWorld } from '../share/worldSeed';

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** ダブルクリックの 2 回目を確認の答えにしないための間 (ミリ秒) */
const CONFIRM_DELAY = 500;

export function createSharing(storage: GetStorage, scene: () => Scene) {
  const status = element('share-status');
  const address = element<HTMLInputElement>('share-url');

  function report(key: MessageKey | null) {
    if (key) status.dataset.i18n = key;
    else delete status.dataset.i18n;
    status.textContent = key ? DICTIONARY[document.documentElement.lang as Language][key] : '';
  }

  const leave = element('menu-new-world');
  /** 別の世界への確認を出した時刻 */
  let asked: number | null = null;

  async function share() {
    asked = null;
    const url = sharedUrl(location.href, scene());
    report(null);
    address.hidden = true;
    // PC の共有シートは送り先が少ないので、指で操作する端末だけで開く
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try {
        await navigator.share({ title: document.title, url });
        return;
      } catch (error) {
        if ((error as Error).name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      report('linkCopied');
    } catch {
      report('copyThisLink');
      address.value = url;
      address.hidden = false;
      address.select();
    }
  }

  element('menu-share').addEventListener('click', () => void share());
  leave.addEventListener('click', () => {
    // 前の世界には戻れないので、押し間違いで移らないように 2 回押してもらう
    // 確認の文言はボタンの下に出す。ボタンの文言を変えると幅が変わり、押した場所から逃げる
    if (asked === null) {
      asked = performance.now();
      return report('newWorldConfirm');
    }
    if (performance.now() - asked < CONFIRM_DELAY) return;
    const world = pickWorld(scene().world);
    const url = new URL(worldUrl(location.href));
    // 保存できない端末では、URL で次の世界を指定する
    if (!saveWorld(storage, world)) url.searchParams.set('world', String(world));
    location.assign(url);
  });
  // 開き直したメニューに、前の知らせを残さない
  new MutationObserver(() => {
    asked = null;
    report(null);
    address.hidden = true;
  }).observe(element('menu'), { attributeFilter: ['hidden'] });
}
