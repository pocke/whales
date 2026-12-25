import { DICTIONARY, type MessageKey } from '../i18n/dictionary';
import type { InputMode } from '../input/mode';
import type { Language } from '../i18n/language';
import {
  fillButtons,
  fullscreenButton,
  ICONS,
  LIFT_BUTTONS,
  SPEED_BUTTONS,
  type BindHold,
  type ButtonSpec,
} from './buttons';
import type { Screen } from './screen';

type KeyName = 'W / S' | 'A / D' | 'Space / Shift' | 'Esc';

const CONTROLS: [MessageKey | KeyName, MessageKey][] = [
  ['W / S', 'speed'],
  ['A / D', 'turn'],
  ['mouseKey', 'look'],
  ['Space / Shift', 'lift'],
  ['wheelKey', 'zoom'],
  ['rightDragKey', 'freeLook'],
  ['Esc', 'pause'],
];

const TOUCH_CONTROLS: [MessageKey, MessageKey][] = [
  ['dragKey', 'look'],
  ['leftButtonsKey', 'speed'],
  ['rightButtonsKey', 'lift'],
  ['twoFingerKey', 'freeLook'],
  ['pinchKey', 'zoom'],
  ['menuButtonKey', 'pause'],
];

const HELP_SECONDS = 7;

export interface UiActions {
  requestPlay(): void;
  playUnlocked(): void;
  openMenu(): void;
  isPointerLocked(): boolean;
  toTitle(): void;
  chooseLanguage(language: Language): void;
  bindHold: BindHold;
}

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function createUi(actions: UiActions) {
  const title = element('title');
  const menu = element('menu');
  const hud = element('hud');
  const start = element<HTMLButtonElement>('start');
  const resume = element<HTMLButtonElement>('resume');
  const status = element('status');
  const lockNotice = element('lock-notice');
  const playButtons = element('play-buttons');
  // 上の列は右端から左へ並ぶので、先頭のメニューがいつも右上の角に来る。画風などの項目はここへ足す
  const toolbar: (ButtonSpec | undefined)[] = [
    { id: 'open-menu', label: 'pause', icon: ICONS.menu, press: () => actions.openMenu() },
    fullscreenButton(),
  ];
  fillButtons(element('toolbar'), toolbar.filter((spec) => spec !== undefined), actions.bindHold);
  fillButtons(element('pad-left'), SPEED_BUTTONS, actions.bindHold);
  fillButtons(element('pad-right'), LIFT_BUTTONS, actions.bindHold);
  const menuButton = element('open-menu');
  const unlockedButton = element('play-unlocked');
  let mode: InputMode = 'desktop';
  const languageButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-language]')];
  let language: Language = 'en';
  let statusKey: MessageKey | null = 'loading';
  let helpRemaining = HELP_SECONDS;
  let screenName: Screen['name'] = 'title';

  // タッチではロックできていても Esc キーが無いので、ボタンを出す
  const showMenuButton = () => {
    menuButton.hidden = !(screenName === 'playing' && (mode === 'touch' || !actions.isPointerLocked()));
  };

  start.addEventListener('click', actions.requestPlay);
  resume.addEventListener('click', actions.requestPlay);
  unlockedButton.addEventListener('click', actions.playUnlocked);
  element('to-title').addEventListener('click', actions.toTitle);
  for (const button of languageButtons) {
    button.addEventListener('click', () => actions.chooseLanguage(button.dataset.language as Language));
  }

  function setStatus(key: MessageKey | null) {
    statusKey = key;
    status.textContent = key ? DICTIONARY[language][key] : '';
  }

  function listControls() {
    const text = DICTIONARY[language];
    for (const list of document.querySelectorAll('.controls')) {
      list.replaceChildren(
        ...(mode === 'touch' ? TOUCH_CONTROLS : CONTROLS).flatMap(([key, description]) => {
          const term = document.createElement('dt');
          term.textContent = key in text ? text[key as MessageKey] : key;
          const detail = document.createElement('dd');
          detail.textContent = text[description];
          return [term, detail];
        }),
      );
    }
  }

  return {
    setLanguage(next: Language) {
      language = next;
      const text = DICTIONARY[language];
      document.documentElement.lang = language;
      document.title = text.pageTitle;
      for (const node of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
        node.textContent = text[node.dataset.i18n as MessageKey];
      }
      for (const node of document.querySelectorAll<HTMLElement>('[data-i18n-label]')) {
        node.setAttribute('aria-label', text[node.dataset.i18nLabel as MessageKey]);
      }
      setStatus(statusKey);
      listControls();
      for (const button of languageButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.language === language));
      }
    },
    show(screen: Screen) {
      screenName = screen.name;
      document.body.dataset.screen = screen.name;
      title.hidden = screen.name !== 'title';
      menu.hidden = screen.name !== 'menu';
      hud.hidden = screen.name !== 'playing';
      lockNotice.hidden = !screen.lockFailed;
      unlockedButton.hidden = !screen.lockFailed;
      playButtons.hidden = screen.name !== 'playing';
      showMenuButton();
      if (screen.name === 'title') helpRemaining = HELP_SECONDS;
      if (screen.name === 'playing') {
        (document.activeElement as HTMLElement | null)?.blur();
        hud.classList.toggle('faded', helpRemaining <= 0);
      } else if (screen.name === 'menu') {
        resume.focus();
      } else if (!start.disabled) {
        start.focus();
      }
    },
    setInputMode(next: InputMode) {
      mode = next;
      document.body.dataset.input = mode;
      showMenuButton();
      listControls();
    },
    ready() {
      start.disabled = false;
      setStatus(null);
      if (screenName === 'title') start.focus();
    },
    fail(key: 'meshError' | 'terrainError' | 'webglError') {
      start.disabled = true;
      setStatus(key);
    },
    tick(dt: number) {
      if (screenName !== 'playing' || helpRemaining <= 0) return;
      helpRemaining -= dt;
      if (helpRemaining <= 0) hud.classList.add('faded');
    },
  };
}
