export type Language = 'ja' | 'en';

/** window.localStorage は参照するだけで例外を投げることがあるので、値ではなく関数で受け取る */
export type GetStorage = () => Pick<Storage, 'getItem' | 'setItem'>;

const KEY = 'whales.language';

export function loadLanguage(storage: GetStorage, navigatorLanguage: string): Language {
  try {
    const saved = storage().getItem(KEY);
    if (saved === 'ja' || saved === 'en') return saved;
  } catch {
    // 保存を読めないブラウザ設定では既定値を使う
  }
  return /^ja\b/i.test(navigatorLanguage) ? 'ja' : 'en';
}

export function saveLanguage(storage: GetStorage, language: Language): void {
  try {
    storage().setItem(KEY, language);
  } catch {
    // 保存できなくても、開いている間は選んだ言語を使う
  }
}
