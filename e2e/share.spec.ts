import { expect, test as base, type Page } from '@playwright/test';
import type { World } from '../src/sim/world';

const test = base.extend<{ errors: string[] }>({
  errors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await use(errors);
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

test.use({ viewport: { width: 480, height: 270 }, permissions: ['clipboard-read', 'clipboard-write'] });
test.setTimeout(300_000);

async function open(page: Page, url: string) {
  await page.addInitScript(() => Object.assign(Element.prototype, { requestPointerLock: undefined }));
  await page.goto(url);
  await expect(page.locator('#start')).toBeEnabled({ timeout: 120_000 });
}

const state = (page: Page) =>
  page.evaluate(() => {
    const { whale, origin, clock } = (window as unknown as { whales: { world: World } }).whales.world;
    return { x: origin.x + whale.position.x, y: whale.position.y, z: origin.z + whale.position.z, hour: clock.hour };
  });

test('shares a link which starts at the same view and leaves the saved settings alone', async ({ page }) => {
  await open(page, './?debug&world=5&seed=7&species=orca&style=1&time=17.5&speed=0&at=3000,200,-2000&yaw=1');
  await page.locator('#start').click();
  await page.keyboard.press('Escape');
  await page.locator('#menu-share').click();
  await expect(page.locator('#share-status')).toHaveText('Link copied');
  const link = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect([...link.searchParams.keys()]).toEqual(['s']);
  const before = await state(page);

  await page.evaluate(() => localStorage.clear());
  await open(page, `${link.href}&debug&speed=0`);
  const after = await state(page);
  expect(after.hour).toBeCloseTo(17.5, 1);
  // タイトル画面でも泳ぎ続けるので、読み込みにかかった分だけ先へ進む
  expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeLessThan(200);
  await expect(page.locator('body')).toHaveAttribute('data-whale', /^orca /);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key !== 'whales.language'))).toEqual([]);
});

test('starts as usual from a broken link', async ({ page }) => {
  await open(page, './?s=1.5.nowhere');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'title');
});

test('moves to another world and stays there', async ({ page }) => {
  await open(page, './');
  await page.locator('#start').click();
  await page.keyboard.press('Escape');
  await Promise.all([page.waitForEvent('load'), page.locator('#menu-new-world').click()]);
  await expect(page.locator('#start')).toBeEnabled({ timeout: 120_000 });
  const chosen = await page.evaluate(() => localStorage.getItem('whales.world'));
  expect(Number(chosen)).not.toBe(1);
  await page.reload();
  await expect(page.locator('#start')).toBeEnabled({ timeout: 120_000 });
  expect(await page.evaluate(() => localStorage.getItem('whales.world'))).toBe(chosen);
});
