export interface Screen {
  name: 'title' | 'playing' | 'menu' | 'select' | 'settings' | 'photo' | 'bed' | 'sleeping';
  /** 選択画面、設定画面、眠る長さを決める画面から戻る先 */
  from: 'title' | 'menu' | 'playing';
  lockFailed: boolean;
  /** 開始か再開を要求して、結果を待っている */
  pending: boolean;
}

export type ScreenEvent =
  | 'request'
  | 'granted'
  | 'refused'
  | 'paused'
  | 'toTitle'
  | 'openSelect'
  | 'openSettings'
  | 'openPhoto'
  | 'openSleep'
  | 'sleep'
  | 'woke'
  | 'back';

export const INITIAL_SCREEN: Screen = { name: 'title', from: 'title', lockFailed: false, pending: false };

export function nextScreen(screen: Screen, event: ScreenEvent): Screen {
  const at = (name: Screen['name'], from = screen.from): Screen => ({ name, from, lockFailed: false, pending: false });
  // 選択画面や設定画面を開いて戻っても、ロックの失敗の案内は残す
  const visit = (name: Screen['name'], from = screen.from): Screen => ({ ...at(name, from), lockFailed: screen.lockFailed });
  switch (event) {
    case 'request':
      return { ...screen, pending: true };
    case 'granted':
      return screen.pending ? at('playing') : screen;
    case 'refused':
      return screen.pending ? { ...at('menu'), lockFailed: true } : screen;
    case 'paused':
      return screen.name === 'playing' ? at('menu') : screen;
    case 'toTitle':
      return INITIAL_SCREEN;
    case 'openSelect':
    case 'openSettings':
      if (screen.name !== 'title' && screen.name !== 'menu') return screen;
      return visit(event === 'openSelect' ? 'select' : 'settings', screen.name);
    case 'openPhoto':
      return screen.name === 'playing' ? at('photo') : screen;
    case 'openSleep':
      if (screen.name !== 'playing' && screen.name !== 'menu') return screen;
      return visit('bed', screen.name);
    case 'sleep':
      return screen.name === 'bed' ? at('sleeping') : screen;
    case 'woke':
      return screen.name === 'sleeping' ? at('playing') : screen;
    case 'back':
      if (screen.name === 'select' || screen.name === 'settings' || screen.name === 'bed') return visit(screen.from);
      return screen.name === 'menu' || screen.name === 'photo' ? at('playing') : screen;
  }
}

/** メニューと、そこから開いた画面では音をこもらせる */
export const isMuffled = ({ name, from }: Screen): boolean =>
  name === 'menu' || name === 'sleeping' || ((name === 'select' || name === 'settings' || name === 'bed') && from === 'menu');
