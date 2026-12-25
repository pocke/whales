import { DICTIONARY, type MessageKey } from '../i18n/dictionary';
import type { Language } from '../i18n/language';
import { MAX_SEED, type Choice } from '../whale/choice';
import type { Individual } from '../whale/individual';
import { shapeOf, SPECIES_IDS, type SpeciesId } from '../whale/species';
import { whaleOutline } from './silhouette';

export type LoadState = 'loading' | 'ready' | 'failed';

const element = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;

/** 体長の比較に使う人影 (メートル、y が下)。身長 1.7m */
const HUMAN = 'M.6 7.3a.16.16 0 1 0 .001 0zM.38 7.65h.44l.12.7h-.13l-.08-.45.01.55.08.55H.68L.6 8.55l-.08.45H.38l.08-.55.01-.55-.08.45H.26z';
const WHALE_LEFT = 2;
const BASELINE = 5.5;

const svgPath = (d: string) => {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  return path;
};

function chartOf(individual: Individual) {
  const shape = shapeOf(individual.species, individual.variant);
  const outlines = whaleOutline(shape, individual.tusk);
  const scale = individual.length / shape.length;
  const back = Math.min(...outlines.flat().map(([x]) => x));
  const whale = outlines.map(
    (points) =>
      'M' +
      points
        .map(([x, y]) => `${(WHALE_LEFT + (x - back) * scale).toFixed(2)} ${(BASELINE - y * scale).toFixed(2)}`)
        .join('L') +
      'Z',
  );
  return [HUMAN, ...whale].map(svgPath);
}

export function createSelectView(choose: (choice: Choice) => void) {
  const list = element('species-list');
  const status = element('select-status');
  let language: Language = 'en';
  let choice: Choice = { species: 'humpback', seed: 1 };
  let individual: Individual | undefined;
  let state: LoadState = 'loading';

  const buttons = SPECIES_IDS.map((species) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.species = species;
    button.dataset.i18n = `${species}Name`;
    button.addEventListener('click', () => choose({ species, seed: choice.seed }));
    return button;
  });
  list.append(...buttons);
  element('next-individual').addEventListener('click', () =>
    choose({ species: choice.species, seed: (choice.seed + 1) % (MAX_SEED + 1) }),
  );

  const nameKey = (species: SpeciesId): MessageKey => `${species}Name`;

  function render() {
    const text = DICTIONARY[language];
    status.textContent = state === 'loading' ? text.loadingWhale : state === 'failed' ? text.whaleFailed : '';
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.species === choice.species));
    }
    if (!individual) return;
    const sex = individual.variant === 'male' || individual.variant === 'female' ? text[individual.variant] : null;
    element('whale-name').textContent = text[nameKey(choice.species)];
    element('whale-individual').textContent = [
      `${text.individual} No.${choice.seed}`,
      sex,
      `${text.bodyLength} ${individual.length.toFixed(1)}${text.metres}`,
    ]
      .filter(Boolean)
      .join(text.separator);
    element('whale-about').textContent = text[`${choice.species}About`];
    element('whale-species-length').textContent = text[`${choice.species}Length`];
    element<SVGSVGElement>('size-chart').replaceChildren(...chartOf(individual));
  }

  return {
    setLanguage(next: Language) {
      language = next;
      render();
    },
    show(next: Choice, shown: Individual) {
      choice = next;
      individual = shown;
      render();
    },
    setState(next: LoadState) {
      state = next;
      render();
    },
    focus() {
      buttons.find((button) => button.dataset.species === choice.species)?.focus();
    },
  };
}
