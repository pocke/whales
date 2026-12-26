import { expect, test, type Page } from '@playwright/test';
import { DICTIONARY } from '../src/i18n/dictionary';
import type { Language } from '../src/i18n/language';

/** 本体のプログラムが届く前のページを開く */
async function openWithoutProgram(page: Page) {
  await page.route('**/assets/*.js', () => {});
  await page.goto('./', { waitUntil: 'commit' });
  await expect(page.locator('#status')).not.toBeEmpty();
}

async function expectTexts(page: Page, language: Language) {
  const text = DICTIONARY[language];
  const shown = await page.locator('#title [data-i18n]').evaluateAll((nodes) =>
    nodes.map((node) => [(node as HTMLElement).dataset.i18n, node.textContent]),
  );
  expect(shown.length).toBeGreaterThan(5);
  expect(shown).toEqual(shown.map(([key]) => [key, text[key as keyof typeof text]]));
  await expect(page.locator('html')).toHaveAttribute('lang', language);
  await expect(page).toHaveTitle(text.pageTitle);
}

for (const [locale, language] of [
  ['ja-JP', 'ja'],
  ['en-US', 'en'],
] as const) {
  test.describe(locale, () => {
    test.use({ locale });

    test('shows the texts of the title before the program arrives', async ({ page }) => {
      await openWithoutProgram(page);
      await expectTexts(page, language);
      await expect(page.locator('#title')).toBeVisible();
    });
  });
}

// CSS が届くまでブラウザは文言を入れるスクリプトを待たせ、届くと、スクリプトより先に描くことがある
test('hides the title while it has no texts', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/assets/*.js', () => {});
  await page.route('**/assets/*.css', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('./', { waitUntil: 'commit' });
  const title = page.locator('#title');
  await expect(title).toBeAttached();
  await expect(page.locator('#start')).toBeEmpty();
  await expect(title).toHaveJSProperty('hidden', true);
  release();
  await expect(title).toBeVisible();
  await expect(page.locator('#start')).not.toBeEmpty();
});

test.describe('with a chosen language', () => {
  test.use({ locale: 'ja-JP' });

  test('shows the title in it before the program arrives', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('whales.language', 'en'));
    await openWithoutProgram(page);
    await expectTexts(page, 'en');
  });
});

for (const [saved, chosen] of [
  [null, 'sky'],
  ['sea', 'sea'],
] as const) {
  test(`marks the ${chosen} as the place to start in before the program arrives`, async ({ page }) => {
    if (saved) await page.addInitScript((place) => localStorage.setItem('whales.startPlace', place), saved);
    await openWithoutProgram(page);
    await expect(page.locator('#title [data-start-place][aria-pressed="true"]')).toHaveAttribute('data-start-place', chosen);
    await expect(page.locator('#title [data-start-place][aria-pressed="false"]')).toHaveCount(1);
  });
}

// 共有された景色の場所は地形を読まないと分からないので、本体が示すまで色を付けない
test('marks no place to start in for a shared view until the program shows where it is', async ({ page }) => {
  await page.route('**/assets/*.js', () => {});
  await page.goto('./?s=1.1.-3371.-28.-13322.0.780.0.humpback.1', { waitUntil: 'commit' });
  await expect(page.locator('#status')).not.toBeEmpty();
  await expect(page.locator('#title [data-start-place][aria-pressed="true"]')).toHaveCount(0);
});
