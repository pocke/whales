import { expect, test, type Page } from '@playwright/test';
import type { Chorus } from '../src/sim/chorus';

/** プレイヤーが鳴いた輪の数。鳴くたびに枠が 1 つ埋まる */
const calls = (page: Page) =>
  page.evaluate(() => {
    const { chorus } = (window as unknown as { whales: { chorus: Chorus } }).whales;
    return chorus.rings.filter((ring) => ring.kind === 'call' && ring.start > -Infinity).length;
  });
const shown = (page: Page, name: string) => expect(page.locator('body')).toHaveAttribute('data-screen', name);

async function open(page: Page) {
  await page.goto('./?debug');
  await expect(page.locator('#start')).toBeEnabled();
}

test('calls with the F key only while swimming', async ({ page }) => {
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  await page.keyboard.press('Control+f');
  expect(await calls(page)).toBe(0);
  await page.keyboard.press('f');
  await expect.poll(() => calls(page)).toBe(1);
  await page.keyboard.press('Escape');
  await shown(page, 'menu');
  // 次の声を出せるまで待っても、メニューでは鳴かない
  await page.waitForTimeout(3000);
  await page.keyboard.press('f');
  expect(await calls(page)).toBe(1);
});

test.describe('by touch', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('calls with the button', async ({ page }) => {
    await open(page);
    await page.locator('#start').tap();
    await shown(page, 'playing');
    await page.locator('#call').tap();
    await expect.poll(() => calls(page)).toBe(1);
  });
});
