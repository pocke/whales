import { PARAM } from '../share/param';
import { loadStartPlace } from '../sim/startPlaceChoice';
import { loadLanguage, type Language } from './language';

/** vite.config.ts が、index.html のこのスクリプトより上で使う文言だけを埋め込む */
declare const TITLE_TEXTS: Record<Language, Record<string, string>>;

const language = loadLanguage(() => localStorage, navigator.language);
const text = TITLE_TEXTS[language];
document.documentElement.lang = language;
document.title = text.pageTitle;
for (const node of document.querySelectorAll<HTMLElement>('[data-i18n]')) node.textContent = text[node.dataset.i18n!];
const place = new URLSearchParams(location.search).has(PARAM) ? null : loadStartPlace(() => localStorage);
for (const button of document.querySelectorAll<HTMLElement>('[data-start-place]')) {
  button.setAttribute('aria-pressed', String(button.dataset.startPlace === place));
}
document.getElementById('title')!.hidden = false;
