import type { GetStorage } from './i18n/language';
import { STYLES, type StyleId } from './render/style';

const KEY = 'whales.style';

/** URL の ?style= は画風の番号で、保存した画風より優先する */
export function loadStyle(storage: GetStorage, query: string | null): StyleId {
  const fromQuery = query ? STYLES[Number(query)] : undefined;
  if (fromQuery) return fromQuery;
  try {
    const saved = storage().getItem(KEY);
    return STYLES.find((style) => style === saved) ?? STYLES[0];
  } catch {
    return STYLES[0];
  }
}

export function saveStyle(storage: GetStorage, style: StyleId): void {
  try {
    storage().setItem(KEY, style);
  } catch {}
}

export function styleOfKey(code: string): StyleId | null {
  const digit = /^(?:Digit|Numpad)([1-4])$/.exec(code)?.[1];
  return digit ? STYLES[Number(digit) - 1] : null;
}
