import type { GetStorage } from '../i18n/language';
import { DEFAULT_SPECIES, isSpeciesId, type SpeciesId } from './species';

/** 選んだ種と、individualOf に渡すシード */
export interface Choice {
  species: SpeciesId;
  seed: number;
}

export const MAX_SEED = 999_999;
const KEY = 'whales.whale';

const isSeed = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_SEED;

/** `?species=` と `?seed=` は確認用。指定があれば保存値より優先する */
export function loadChoice(storage: GetStorage, query: URLSearchParams): Choice {
  let saved: Partial<Record<keyof Choice, unknown>> = {};
  try {
    saved = JSON.parse(storage().getItem(KEY) ?? '{}') ?? {};
  } catch {}
  const species = [query.get('species'), saved.species].find(isSpeciesId) ?? DEFAULT_SPECIES;
  const requested = query.get('seed') ? Number(query.get('seed')) : undefined;
  const seed = [requested, saved.seed].find(isSeed) ?? 1;
  return { species, seed };
}

export function saveChoice(storage: GetStorage, choice: Choice): void {
  try {
    storage().setItem(KEY, JSON.stringify(choice));
  } catch {}
}

/** 読み込みが終わった順によらず、最後に選んだものだけを表示に反映する */
export function createSelector<T>(actions: {
  load(value: T): Promise<unknown>;
  shown(value: T): void;
  state(state: 'loading' | 'ready' | 'failed'): void;
}) {
  let latest = 0;
  return {
    choose(value: T) {
      const id = ++latest;
      actions.state('loading');
      actions.load(value).then(
        () => {
          if (id !== latest) return;
          actions.shown(value);
          actions.state('ready');
        },
        (error: unknown) => {
          console.error(error);
          if (id === latest) actions.state('failed');
        },
      );
    },
  };
}
