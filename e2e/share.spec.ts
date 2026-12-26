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
    return {
      x: origin.x + whale.position.x,
      y: whale.position.y,
      z: origin.z + whale.position.z,
      yaw: whale.yaw,
      hour: clock.hour,
    };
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

  const saved = { 'whales.style': 'realistic', 'whales.world': '9', 'whales.whale': '{"species":"blue","seed":2}' };
  await page.evaluate((entries) => Object.entries(entries).forEach(([key, value]) => localStorage.setItem(key, value)), saved);
  await open(page, `${link.href}&debug`);
  // タイトル画面で待っても、景色は共有されたまま
  await page.waitForTimeout(5000);
  const after = await state(page);
  expect(after.hour).toBeCloseTo(17.5, 1);
  expect(Math.hypot(after.x - before.x, after.y - before.y, after.z - before.z)).toBeLessThan(2);
  expect(after.yaw).toBeCloseTo(before.yaw, 1);
  await expect(page.locator('body')).toHaveAttribute('data-whale', /^orca /);
  const kept = await page.evaluate((keys) => Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)])), Object.keys(saved));
  expect(kept).toEqual(saved);
});

test('keeps what was changed in a shared view over a reload', async ({ page }) => {
  await open(page, './?s=1.5.0.420.0.0.720.0.orca.7');
  await page.locator('#title-select').click();
  await page.locator('[data-species="blue"]').click();
  await expect(page.locator('body')).toHaveAttribute('data-whale', /^blue /);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('whales.whale')!));
  expect(saved).toEqual({ species: 'blue', seed: 1 });
  expect(new URL(page.url()).searchParams.toString()).toBe('world=5');
  await page.reload();
  await expect(page.locator('#start')).toBeEnabled({ timeout: 120_000 });
  await expect(page.locator('body')).toHaveAttribute('data-whale', /^blue /);
});

test('flies through a rift opened on the title of a shared view', async ({ page }) => {
  await open(page, './?debug&s=1.1.0.420.0.0.720.0.humpback.1');
  const along = () =>
    page.evaluate(() => {
      const { whale, origin } = (window as unknown as { whales: { world: World } }).whales.world;
      return whale.position.x + origin.x;
    });
  const before = await along();
  await page.keyboard.press('2');
  await expect(page.locator('body')).toHaveAttribute('data-rift', 'idle lowPoly', { timeout: 120_000 });
  // クジラが止まったままでも、裂け目は時間切れで切り替わる
  expect((await along()) - before).toBeGreaterThan(30);
});

test('starts as usual from a broken link', async ({ page }) => {
  await open(page, './?s=1.5.nowhere');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'title');
});

test('moves to another world and stays there', async ({ page }) => {
  await open(page, './');
  await page.locator('#start').click();
  await page.keyboard.press('Escape');
  const button = page.locator('#menu-new-world');
  const status = page.locator('#share-status');
  await button.scrollIntoViewIfNeeded();
  const place = await button.boundingBox();
  // ダブルクリックの 2 回目は、確認の答えにしない
  await button.dblclick();
  await expect(status).toHaveText('Press again to leave this world');
  expect(await button.boundingBox()).toEqual(place);
  // メニューを開き直したら、もう 1 回の確認から
  await page.locator('#resume').click();
  await page.keyboard.press('Escape');
  await expect(status).toHaveText('');
  await button.click();
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => localStorage.getItem('whales.world'))).toBeNull();
  await Promise.all([page.waitForEvent('load'), button.click()]);
  await expect(page.locator('#start')).toBeEnabled({ timeout: 120_000 });
  const chosen = await page.evaluate(() => localStorage.getItem('whales.world'));
  expect(chosen).toMatch(/^\d+$/);
  expect(chosen).not.toBe('1');
  await page.reload();
  await expect(page.locator('#start')).toBeEnabled({ timeout: 120_000 });
  expect(await page.evaluate(() => localStorage.getItem('whales.world'))).toBe(chosen);
});
