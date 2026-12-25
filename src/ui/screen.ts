export interface Screen {
  name: 'title' | 'playing' | 'menu';
  lockFailed: boolean;
  /** 開始か再開を要求して、結果を待っている */
  pending: boolean;
}

export type ScreenEvent = 'request' | 'granted' | 'refused' | 'paused' | 'toTitle';

export const INITIAL_SCREEN: Screen = { name: 'title', lockFailed: false, pending: false };

export function nextScreen(screen: Screen, event: ScreenEvent): Screen {
  switch (event) {
    case 'request':
      return { ...screen, pending: true };
    case 'granted':
      return screen.pending ? { name: 'playing', lockFailed: false, pending: false } : screen;
    case 'refused':
      return screen.pending ? { name: 'menu', lockFailed: true, pending: false } : screen;
    case 'paused':
      return screen.name === 'playing' ? { name: 'menu', lockFailed: false, pending: false } : screen;
    case 'toTitle':
      return INITIAL_SCREEN;
  }
}
