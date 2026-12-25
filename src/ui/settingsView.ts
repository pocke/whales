import type { MessageKey } from '../i18n/dictionary';
import type { SettingDefinition } from '../settings/settings';

interface Store {
  definitions: readonly SettingDefinition[];
  values: object;
  set(key: string, value: unknown): void;
}

const node = <K extends keyof HTMLElementTagNameMap>(tag: K, i18n?: MessageKey) => {
  const created = document.createElement(tag);
  if (i18n) created.dataset.i18n = i18n;
  return created;
};

function control(definition: SettingDefinition, store: Store): HTMLElement {
  const value = (store.values as Record<string, unknown>)[definition.key];
  const row = node(definition.type === 'choice' ? 'fieldset' : 'label');
  row.className = `setting ${definition.type}`;
  const name = node(definition.type === 'choice' ? 'legend' : 'span', definition.label);
  if (definition.type === 'toggle') {
    const input = node('input');
    input.type = 'checkbox';
    input.id = `setting-${definition.key}`;
    input.checked = value as boolean;
    input.addEventListener('change', () => store.set(definition.key, input.checked));
    row.append(input, name);
  } else if (definition.type === 'range') {
    const input = node('input');
    const output = node('output');
    const format = (v: number) => (definition.unit === 'percent' ? `${Math.round(v * 100)}%` : `×${v.toFixed(2)}`);
    input.type = 'range';
    input.id = `setting-${definition.key}`;
    input.min = String(definition.min);
    input.max = String(definition.max);
    input.step = String(definition.step);
    input.value = String(value);
    output.textContent = format(value as number);
    input.addEventListener('input', () => {
      store.set(definition.key, Number(input.value));
      output.textContent = format(Number(input.value));
    });
    row.append(name, input, output);
  } else {
    const buttons = definition.options.map((option) => {
      const button = node('button', option.label);
      button.type = 'button';
      button.value = option.value;
      button.setAttribute('aria-pressed', String(option.value === value));
      button.addEventListener('click', () => {
        store.set(definition.key, option.value);
        for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
      });
      return button;
    });
    row.append(name, ...buttons);
  }
  return row;
}

/** 定義の並びから設定画面の中身を作る。同じ group は 1 つの見出しの下にまとめる */
export function fillSettings(container: HTMLElement, store: Store) {
  const rows = new Map<string, HTMLElement>();
  const row = (definition: SettingDefinition) => {
    const created = control(definition, store);
    rows.set(definition.key, created);
    return created;
  };
  const groups = new Set(store.definitions.map((definition) => definition.group));
  for (const group of groups) {
    const members = store.definitions.filter((definition) => definition.group === group);
    container.append(node('h3', group), ...members.map(row));
  }
  return {
    /** 保存値の外で値が変わる項目は、画面を開くときに実際の値を見せる */
    show(key: string, value: string) {
      for (const button of rows.get(key)!.querySelectorAll('button')) {
        button.setAttribute('aria-pressed', String(button.value === value));
      }
    },
  };
}
