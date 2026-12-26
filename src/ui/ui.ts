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
import { previewFraming } from './framing';
import type { Framing } from '../render/renderer';
import type { StyleId } from '../render/style';
import type { StartPlace } from '../sim/startPlace';
import type { Screen } from './screen';
import { createSelectView, type LoadState } from './selectView';
import { createStyleMenu } from './styleMenu';
import { fillSettings } from './settingsView';
import type { createSettings } from '../settings/settings';
import type { Choice } from '../whale/choice';

type KeyName = 'W / S' | 'A / D' | 'Space / C' | 'Shift' | 'F' | 'E' | 'P' | 'O' | 'N' | '1 – 4' | 'Esc';

const CONTROLS: [MessageKey | KeyName, MessageKey][] = [
  ['W / S', 'speed'],
  ['A / D', 'turn'],
  ['mouseKey', 'look'],
  ['Space / C', 'lift'],
  ['Shift', 'dash'],
  ['F', 'call'],
  ['E', 'abilityHelp'],
  ['wheelKey', 'zoom'],
  ['rightDragKey', 'freeLook'],
  ['P', 'photoMode'],
  ['O', 'autoCruise'],
  ['N', 'sleep'],
  ['1 – 4', 'styleKeys'],
  ['Esc', 'pause'],
];

const TOUCH_CONTROLS: [MessageKey, MessageKey][] = [
  ['dragKey', 'look'],
  ['leftButtonsKey', 'speed'],
  ['rightButtonsKey', 'lift'],
  ['dashButtonKey', 'dash'],
  ['twoFingerKey', 'freeLook'],
  ['pinchKey', 'zoom'],
  ['callButtonKey', 'call'],
  ['abilityButtonKey', 'abilityHelp'],
  ['styleButtonKey', 'styleKeys'],
  ['menuButtonKey', 'pause'],
  ['topButtonsKey', 'photoAndCruise'],
];

/** 泳ぎ始めに出す操作。残りはメニューの一覧で見せる */
const BASICS: MessageKey[] = ['speed', 'turn', 'look', 'lift', 'dash', 'abilityHelp', 'styleKeys', 'pause'];

const HELP_SECONDS = 7;

export interface UiActions {
  requestPlay(): void;
  /** パネルの外側か、泳いでいる画面などの canvas が押された */
  pressOutside(): void;
  playUnlocked(): void;
  openMenu(): void;
  call(): void;
  ability: { down(): void; up(): void; cancel(): void };
  isPointerLocked(): boolean;
  toTitle(): void;
  chooseLanguage(language: Language): void;
  bindHold: BindHold;
  openSelect(): void;
  openSettings(): void;
  openPhoto(): void;
  toggleAuto(): void;
  openSleep(): void;
  back(): void;
  chooseWhale(choice: Choice): void;
  chooseStyle(style: StyleId): void;
  /** 泳いでいる画面のまま切り替える */
  switchStyle(style: StyleId): void;
  /** 画風の一覧やボタンに触れた。次に選ばれそうな画風 */
  considerStyle(style: StyleId): void;
  chooseStartPlace(place: StartPlace): void;
  settings: ReturnType<typeof createSettings>;
}

/** 押した所からこれより離れて離したら、押したのでなく引いたとみなす (CSS px) */
const TAP_SLOP = 12;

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
  const select = element('select');
  const settings = element('settings');
  const titleSelect = element<HTMLButtonElement>('title-select');
  const titleSettings = element('title-settings');
  const menuSelect = element<HTMLButtonElement>('menu-select');
  const menuSettings = element('menu-settings');
  const menuSleep = element('menu-sleep');
  const bed = element('bed');
  const selectView = createSelectView(actions.chooseWhale);
  const settingsView = fillSettings(element('settings-list'), actions.settings);
  // 上の列は右端から左へ並ぶので、先頭のメニューがいつも右上の角に来る
  const toolbar: (ButtonSpec | undefined)[] = [
    { id: 'open-menu', label: 'pause', icon: ICONS.menu, press: () => actions.openMenu() },
    fullscreenButton(),
    { id: 'open-photo', label: 'photoMode', icon: ICONS.photo, press: () => actions.openPhoto() },
    {
      id: 'auto',
      label: 'autoCruise',
      icon: ICONS.auto,
      press: () => {
        actions.toggleAuto();
        // フォーカスが残ると、手動に戻った後の Enter で始まり直す
        (document.activeElement as HTMLElement | null)?.blur();
      },
    },
    { id: 'open-style', label: 'artStyle', icon: ICONS.style, press: (keyboard) => styleMenu.toggle(keyboard) },
    { id: 'call', label: 'call', icon: ICONS.call, press: () => actions.call() },
    { id: 'ability', label: 'ability', icon: ICONS.ability, ...actions.ability },
    { id: 'open-sleep', label: 'sleep', icon: ICONS.sleep, press: () => actions.openSleep() },
  ];
  fillButtons(element('toolbar'), toolbar.filter((spec) => spec !== undefined), actions.bindHold);
  fillButtons(element('pad-left'), SPEED_BUTTONS, actions.bindHold);
  fillButtons(element('pad-right'), LIFT_BUTTONS, actions.bindHold);
  const styleMenu = createStyleMenu(element('style-menu'), element('open-style'), actions.switchStyle, actions.considerStyle);
  // クリックしたボタンにフォーカスが残ると、Space で上昇しない
  element('toolbar').addEventListener('click', (event) => {
    if (event.detail > 0) (document.activeElement as HTMLElement | null)?.blur();
  });
  const playOnlyButtons = ['open-menu', 'open-photo', 'auto', 'open-sleep', 'open-style'].map((id) => element(id));
  element('auto').setAttribute('aria-pressed', 'false');
  const unlockedButton = element('play-unlocked');
  let mode: InputMode = 'desktop';
  const languageButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-language]')];
  const styleButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-style]')];
  const placeButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-start-place]')];
  let language: Language = 'en';
  let statusKey: MessageKey | null = 'loading';
  let helpRemaining = HELP_SECONDS;
  let screenName: Screen['name'] = 'title';

  // タッチではロックできていても Esc キーが無いので、ボタンを出す
  const showMenuButton = () => {
    const hidden = !(screenName === 'playing' && (mode === 'touch' || !actions.isPointerLocked()));
    for (const button of playOnlyButtons) button.hidden = hidden;
    if (hidden) styleMenu.close();
  };

  start.addEventListener('click', actions.requestPlay);
  resume.addEventListener('click', actions.requestPlay);
  // select の一覧を閉じるために押した分は、一覧が閉じた後のページにも届く。その時の :open はもう外れている
  let listOpen = false;
  for (const list of document.querySelectorAll('select')) {
    const look = () => setTimeout(() => (listOpen = CSS.supports('selector(:open)') && list.matches(':open')), 100);
    for (const type of ['pointerdown', 'click', 'keydown', 'keyup', 'change', 'blur']) list.addEventListener(type, look);
  }
  // クジラを選ぶ画面は背景を覆わないので、外側は canvas になる
  for (const outside of [menu, settings, bed, element('view')]) {
    let pressedAt: { x: number; y: number } | null = null;
    outside.addEventListener('pointerdown', ({ target, clientX: x, clientY: y }) => {
      pressedAt = target === outside && !listOpen ? { x, y } : null;
      listOpen = false;
    });
    // パネルの中から外へドラッグして離しても、click は両方を含む要素に届く
    outside.addEventListener('click', ({ target, clientX, clientY }) => {
      if (target !== outside || !pressedAt) return;
      if (Math.hypot(clientX - pressedAt.x, clientY - pressedAt.y) < TAP_SLOP) actions.pressOutside();
    });
  }
  unlockedButton.addEventListener('click', actions.playUnlocked);
  element('to-title').addEventListener('click', actions.toTitle);
  for (const button of [titleSelect, menuSelect]) button.addEventListener('click', actions.openSelect);
  for (const button of [titleSettings, menuSettings]) button.addEventListener('click', actions.openSettings);
  menuSleep.addEventListener('click', actions.openSleep);
  for (const id of ['select-back', 'settings-back']) element(id).addEventListener('click', actions.back);
  for (const button of languageButtons) {
    button.addEventListener('click', () => actions.chooseLanguage(button.dataset.language as Language));
  }

  for (const button of styleButtons) {
    button.addEventListener('click', () => actions.chooseStyle(button.dataset.style as StyleId));
    for (const type of ['pointerenter', 'pointerdown', 'focus']) {
      button.addEventListener(type, () => actions.considerStyle(button.dataset.style as StyleId));
    }
  }

  for (const button of placeButtons) {
    button.addEventListener('click', () => actions.chooseStartPlace(button.dataset.startPlace as StartPlace));
  }

  function setStatus(key: MessageKey | null) {
    statusKey = key;
    status.textContent = key ? DICTIONARY[language][key] : '';
  }

  function listControls() {
    const text = DICTIONARY[language];
    const controls: [string, MessageKey][] = mode === 'touch' ? TOUCH_CONTROLS : CONTROLS;
    const list = (container: Element, shown: [string, MessageKey][], isHud: boolean) =>
      container.replaceChildren(
        ...shown.flatMap(([key, description]) => {
          const term = document.createElement('dt');
          term.textContent = key in text ? text[key as MessageKey] : key;
          const detail = document.createElement('dd');
          detail.textContent = text[isHud && description === 'pause' ? 'moreControls' : description];
          return [term, detail];
        }),
      );
    list(document.querySelector('#hud .controls')!, controls.filter(
      // タッチでは、ボタンに書いてある名前で分かるので、クジラに重なる行を増やさない
      ([, description]) => BASICS.includes(description) && !(mode === 'touch' && description === 'dash'),
    ), true);
    list(document.querySelector('#menu .controls')!, controls, false);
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
      selectView.setLanguage(language);
      for (const button of languageButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.language === language));
      }
    },
    show(screen: Screen) {
      const previous = screenName;
      screenName = screen.name;
      document.body.dataset.screen = screen.name;
      title.hidden = screen.name !== 'title';
      menu.hidden = screen.name !== 'menu';
      select.hidden = screen.name !== 'select';
      settings.hidden = screen.name !== 'settings';
      bed.hidden = screen.name !== 'bed';
      hud.hidden = screen.name !== 'playing';
      lockNotice.hidden = !screen.lockFailed;
      unlockedButton.hidden = !screen.lockFailed;
      playButtons.hidden = screen.name !== 'playing';
      showMenuButton();
      if (screen.name === 'title') helpRemaining = HELP_SECONDS;
      // 戻ったときは、その画面を開いたボタンにフォーカスを返す
      const opener = (fromSelect: HTMLElement, fromSettings: HTMLElement, otherwise: HTMLElement) =>
        previous === 'select' ? fromSelect : previous === 'settings' ? fromSettings : otherwise;
      if (screen.name === 'playing') {
        (document.activeElement as HTMLElement | null)?.blur();
        hud.classList.toggle('faded', helpRemaining <= 0);
      } else if (screen.name === 'select') {
        selectView.focus();
      } else if (screen.name === 'settings') {
        settings.querySelector('input')?.focus();
      } else if (screen.name === 'photo' || screen.name === 'bed' || screen.name === 'sleeping') {
        // フォーカスは撮影のパネルと眠る画面が受け持つ
      } else if (screen.name === 'menu') {
        opener(menuSelect, menuSettings, previous === 'bed' ? element('menu-sleep') : resume).focus();
      } else {
        opener(titleSelect, titleSettings, start).focus();
      }
    },
    showChoice: selectView.show,
    showSetting: settingsView.show,
    showPreparing: styleMenu.setPreparing,
    styleMenuOpen: styleMenu.isOpen,
    showStartPlace(place: StartPlace) {
      for (const button of placeButtons) button.setAttribute('aria-pressed', String(button.dataset.startPlace === place));
    },
    showStyle(style: StyleId) {
      styleMenu.show(style);
      for (const button of styleButtons) button.setAttribute('aria-pressed', String(button.dataset.style === style));
    },
    /** ロックできていないときだけ出すボタンを、状態に合わせる */
    lockChanged: showMenuButton,
    setSelectionState: (state: LoadState) => selectView.setState(state),
    /** パネルがクジラに重なる画面では、映す範囲のずらし方 */
    framing(): Framing | null {
      if (screenName !== 'select') return null;
      return previewFraming(innerWidth, innerHeight, select.getBoundingClientRect());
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
      // 読み込み中に別のボタンへ移っていたら、フォーカスを奪わない
      if (screenName === 'title' && document.activeElement === document.body) start.focus();
    },
    fail(key: 'meshError' | 'terrainError' | 'webglError') {
      start.disabled = true;
      // メッシュの失敗は、別のクジラを選べば直ることがある
      if (key === 'webglError') titleSelect.disabled = menuSelect.disabled = true;
      setStatus(key);
    },
    tick(dt: number) {
      if (screenName !== 'playing' || helpRemaining <= 0) return;
      helpRemaining -= dt;
      if (helpRemaining <= 0) hud.classList.add('faded');
    },
  };
}
