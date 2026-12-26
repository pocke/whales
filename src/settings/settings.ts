import type { MessageKey } from '../i18n/dictionary';
import { DEFAULT_VOLUMES } from '../audio/audio';
import type { GetStorage } from '../i18n/language';
import { clamp } from '../sim/math';

export type SettingDefinition = { key: string; label: MessageKey; group: MessageKey } & (
  | { type: 'range'; initial: number; min: number; max: number; step: number; unit: 'percent' | 'times' }
  | { type: 'toggle'; initial: boolean }
  | { type: 'choice'; initial: string; options: readonly { value: string; label: MessageKey }[] }
);

const volume = { type: 'range', min: 0, max: 1, step: 0.05, unit: 'percent', group: 'soundGroup' } as const;
const sensitivity = { type: 'range', min: 0.25, max: 3, step: 0.25, unit: 'times', group: 'controls' } as const;

/** 項目を足すと、設定画面に現れて保存される。値を使う側は subscribe で受け取る */
export const SETTINGS = [
  { key: 'master', label: 'masterVolume', initial: DEFAULT_VOLUMES.master, ...volume },
  { key: 'music', label: 'musicVolume', initial: DEFAULT_VOLUMES.music, ...volume },
  { key: 'ambience', label: 'ambienceVolume', initial: DEFAULT_VOLUMES.ambience, ...volume },
  { key: 'voices', label: 'voiceVolume', initial: DEFAULT_VOLUMES.voices, ...volume },
  { key: 'muted', label: 'muted', type: 'toggle', initial: false, group: 'soundGroup' },
  { key: 'mouseSensitivity', label: 'mouseSensitivity', initial: 1, ...sensitivity },
  { key: 'touchSensitivity', label: 'touchSensitivity', initial: 1, ...sensitivity },
  { key: 'invertY', label: 'invertY', type: 'toggle', initial: false, group: 'controls' },
  {
    key: 'quality',
    label: 'quality',
    group: 'displayGroup',
    type: 'choice',
    initial: 'high',
    options: [
      { value: 'auto', label: 'qualityAuto' },
      { value: 'high', label: 'qualityHigh' },
      { value: 'medium', label: 'qualityMedium' },
      { value: 'low', label: 'qualityLow' },
    ],
  },
  {
    key: 'weather',
    label: 'weather',
    type: 'choice',
    initial: 'auto',
    group: 'worldGroup',
    options: [
      { value: 'auto', label: 'weatherAuto' },
      { value: 'clear', label: 'weatherClear' },
      { value: 'cloudy', label: 'weatherCloudy' },
      { value: 'rain', label: 'weatherRain' },
      { value: 'fog', label: 'weatherFog' },
    ],
  },
  {
    key: 'timeSpeed',
    label: 'timeSpeed',
    group: 'timeGroup',
    type: 'choice',
    initial: '1',
    options: [
      { value: '0', label: 'timeStop' },
      { value: '0.25', label: 'timeSlow' },
      { value: '1', label: 'timeNormal' },
      { value: '5', label: 'timeFast' },
      { value: '20', label: 'timeVeryFast' },
    ],
  },
] as const satisfies readonly SettingDefinition[];

type ValueOf<D> = D extends { type: 'range' }
  ? number
  : D extends { type: 'toggle' }
    ? boolean
    : D extends { options: readonly { value: infer V }[] }
      ? V
      : never;
export type Values<D extends readonly SettingDefinition[]> = { [I in D[number] as I['key']]: ValueOf<I> };
export type SettingsValues = Values<typeof SETTINGS>;

type Value = number | boolean | string;

/** 範囲の外の数は端へ寄せ、型や選択肢に合わない値は undefined にする */
function accept(definition: SettingDefinition, value: unknown): Value | undefined {
  switch (definition.type) {
    case 'range':
      return typeof value === 'number' && Number.isFinite(value)
        ? clamp(value, definition.min, definition.max)
        : undefined;
    case 'toggle':
      return typeof value === 'boolean' ? value : undefined;
    case 'choice':
      return definition.options.find((option) => option.value === value)?.value;
  }
}

const KEY = 'whales.settings';

function load(storage: GetStorage, definitions: readonly SettingDefinition[]) {
  let saved: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(storage().getItem(KEY) ?? '{}');
    if (typeof parsed === 'object' && parsed) saved = parsed as Record<string, unknown>;
  } catch {}
  // 保存値が範囲の外なら壊れているとみなし、端へは寄せずに既定値に戻す
  const restore = (d: SettingDefinition) => {
    const value = accept(d, saved[d.key]);
    return value !== undefined && value === saved[d.key] ? value : d.initial;
  };
  return Object.fromEntries(definitions.map((d) => [d.key, restore(d)]));
}

export function createSettings<const D extends readonly SettingDefinition[] = typeof SETTINGS>(
  storage: GetStorage,
  definitions: D = SETTINGS as readonly SettingDefinition[] as D,
) {
  let values = load(storage, definitions) as Values<D>;
  const listeners = new Set<(values: Values<D>, changed?: string) => void>();
  return {
    definitions,
    get values() {
      return values;
    },
    set(key: string, value: unknown) {
      const definition = definitions.find((d) => d.key === key);
      const accepted = definition && accept(definition, value);
      if (accepted === undefined) return;
      values = { ...values, [key]: accepted };
      try {
        storage().setItem(KEY, JSON.stringify(values));
      } catch {}
      for (const listener of listeners) listener(values, key);
    },
    /** 登録した時点の値でも 1 回呼ぶ。そのときは changed が無い */
    subscribe(listener: (values: Values<D>, changed?: string) => void) {
      listeners.add(listener);
      listener(values);
    },
  };
}
