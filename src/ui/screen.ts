export interface Screen {
  name: 'title' | 'playing' | 'menu';
  lockFailed: boolean;
}

export type ScreenEvent = 'locked' | 'unlocked' | 'lockFailed' | 'toTitle';

export const INITIAL_SCREEN: Screen = { name: 'title', lockFailed: false };

export function nextScreen(screen: Screen, event: ScreenEvent): Screen {
  switch (event) {
    case 'locked':
      return { name: 'playing', lockFailed: false };
    case 'unlocked':
      return screen.name === 'playing' ? { name: 'menu', lockFailed: false } : screen;
    case 'lockFailed':
      return { name: 'menu', lockFailed: true };
    case 'toTitle':
      return INITIAL_SCREEN;
  }
}
