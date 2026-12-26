import type { GetStorage } from '../i18n/language';

export const START_PLACES = ['sky', 'sea'] as const;
export type StartPlace = (typeof START_PLACES)[number];

export const START_PLACE_KEY = 'whales.startPlace';

export function loadStartPlace(storage: GetStorage): StartPlace {
  try {
    const saved = storage().getItem(START_PLACE_KEY);
    return START_PLACES.find((place) => place === saved) ?? 'sky';
  } catch {
    return 'sky';
  }
}
