import { expect, test, type Page } from '@playwright/test';
import type { Abilities } from '../src/sim/ability';
import type { Chorus } from '../src/sim/chorus';

type Debug = { whales: { abilities: Abilities; chorus: Chorus } };

/** 特技を最後に出した時刻。出していなければ -Infinity */
const used = (page: Page) => page.evaluate(() => (window as unknown as Debug).whales.abilities.start > -Infinity);
/** プレイヤーが鳴くか歌うかした輪の数 */
const sung = (page: Page) =>
  page.evaluate(
    () => (window as unknown as Debug).whales.chorus.rings.filter((r) => r.kind === 'call' && r.start > -Infinity).length,
  );

async function swim(page: Page, species: string) {
  await page.goto(`./?debug&species=${species}&herd=3`);
  await expect(page.locator('#start')).toBeEnabled();
}

test('sings as a humpback while the E key is held, and spirals on a tap', async ({ page }) => {
  await swim(page, 'humpback');
  await page.locator('#start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing');
  await page.keyboard.down('e');
  await expect.poll(() => sung(page)).toBe(1);
  await page.keyboard.up('e');
  expect(await used(page)).toBe(false);
  await page.keyboard.press('e');
  await expect.poll(() => used(page)).toBe(true);
});

test.describe('by touch', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('uses the special move with the button', async ({ page }) => {
    await swim(page, 'sperm');
    await page.locator('#start').tap();
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing');
    await page.locator('#ability').tap();
    await expect.poll(() => used(page)).toBe(true);
  });
});
