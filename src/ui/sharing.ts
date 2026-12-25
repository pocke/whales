import { DICTIONARY, type MessageKey } from '../i18n/dictionary';
import type { GetStorage, Language } from '../i18n/language';
import { sharedUrl, worldUrl, type Scene } from '../share/scene';
import { pickWorld, saveWorld } from '../share/worldSeed';

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function createSharing(storage: GetStorage, scene: () => Scene) {
  const status = element('share-status');
  const address = element<HTMLInputElement>('share-url');

  function report(key: MessageKey | null) {
    if (key) status.dataset.i18n = key;
    else delete status.dataset.i18n;
    status.textContent = key ? DICTIONARY[document.documentElement.lang as Language][key] : '';
  }

  async function share() {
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
  element('menu-new-world').addEventListener('click', () => {
    const world = pickWorld(scene().world);
    const url = new URL(worldUrl(location.href));
    // 保存できない端末では、URL で次の世界を指定する
    if (!saveWorld(storage, world)) url.searchParams.set('world', String(world));
    location.assign(url);
  });
  // 開き直したメニューに、前の知らせを残さない
  new MutationObserver(() => {
    report(null);
    address.hidden = true;
  }).observe(element('menu'), { attributeFilter: ['hidden'] });
}
