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

test.use({ viewport: { width: 480, height: 270 } });
test.setTimeout(240_000);
const WAKE = { timeout: 90_000 };

const shown = (page: Page, name: string, options?: { timeout: number }) =>
  expect(page.locator('body')).toHaveAttribute('data-screen', name, options);
const hour = (page: Page) =>
  page.evaluate(() => (window as unknown as { whales: { world: World } }).whales.world.clock.hour);

/** 押さなくても十数秒で同じ時刻に起きるので、早送りが縮んだことを見る */
const hurried = (page: Page) =>
  page.waitForFunction(() => ((window as unknown as { whales: { world: World } }).whales.world.clock.skip?.duration ?? 14) < 14, null, WAKE);

async function swim(page: Page, url = './?debug&time=20&speed=0') {
  await page.addInitScript(() => Object.assign(Element.prototype, { requestPointerLock: undefined }));
  await page.goto(url);
  await expect(page.locator('#start')).toBeEnabled({ timeout: 90_000 });
  await page.locator('#start').click();
  await shown(page, 'playing');
}

test('sleeps until the morning, skipping the night even with the time stopped', async ({ page }) => {
  await swim(page);
  await page.keyboard.press('KeyN');
  await shown(page, 'bed');
  await page.locator('#sleep-morning').click();
  await expect(page.locator('#sleep-hours')).toHaveValue('10');
  await expect(page.locator('#sleep-wake')).toHaveText('06:00');
  await page.locator('#sleep-start').click();
  await shown(page, 'sleeping');
  await expect(page.locator('#play-buttons')).toBeHidden();
  await shown(page, 'playing', WAKE);
  expect(await hour(page)).toBeCloseTo(6, 2);
});

test('hurries to the hour chosen when woken by a key', async ({ page }) => {
  await swim(page);
  await page.keyboard.press('KeyN');
  await page.locator('#sleep-hours').selectOption('6');
  await page.locator('#sleep-start').click();
  await expect.poll(() => hour(page), WAKE).toBeGreaterThan(20.5);
  await Promise.all([hurried(page), page.keyboard.press('KeyW')]);
  await expect(page.locator('#sleep-notice')).toHaveAttribute('hidden', '');
  await shown(page, 'playing', WAKE);
  expect(await hour(page)).toBeCloseTo(2, 2);
});

test('opens from the button on the screen, leaves the digits to the length, and wakes on Escape', async ({ page }) => {
  await swim(page);
  await page.locator('#open-sleep').click();
  await shown(page, 'bed');
  await page.locator('#sleep-hours').focus();
  await page.keyboard.press('2');
  // 今の 8 より後ろで最初に 2 で始まる項目が選ばれる
  await expect(page.locator('#sleep-hours')).toHaveValue('20');
  expect(await page.evaluate(() => localStorage.getItem('whales.style'))).toBeNull();
  await page.locator('#sleep-start').click();
  await shown(page, 'sleeping');
  await page.waitForTimeout(700);
  await Promise.all([hurried(page), page.keyboard.press('Escape')]);
  await shown(page, 'playing', WAKE);
  expect(await hour(page)).toBeCloseTo(16, 2);
});

test('gives up going to sleep back to the menu it was opened from', async ({ page }) => {
  await swim(page);
  await page.keyboard.press('Escape');
  await page.locator('#menu-sleep').click();
  await shown(page, 'bed');
  await page.keyboard.press('Escape');
  await shown(page, 'menu');
});

test('falls asleep after the rift has closed, and wakes', async ({ page }) => {
  await swim(page);
  await page.keyboard.press('2');
  await page.keyboard.press('KeyN');
  await page.locator('#sleep-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-rift', 'idle lowPoly', { timeout: 180_000 });
  await shown(page, 'playing', WAKE);
  expect(await hour(page)).toBeCloseTo(4, 2);
});

test('hurries to the hour chosen when pressed before the rift has closed', async ({ page }) => {
  await swim(page);
  await page.keyboard.press('2');
  await page.keyboard.press('KeyN');
  await page.locator('#sleep-start').click();
  await Promise.all([hurried(page), page.keyboard.press('KeyW')]);
  await expect(page.locator('body')).toHaveAttribute('data-rift', 'idle lowPoly');
  await shown(page, 'playing', WAKE);
  expect(await hour(page)).toBeCloseTo(4, 2);
});

test.describe('touch', () => {
  test.use({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });

  test('chooses the length and wakes by a touch', async ({ page }) => {
    await page.goto('./?debug&time=20&speed=0');
    await expect(page.locator('#start')).toBeEnabled({ timeout: 90_000 });
    await page.locator('#start').tap();
    for (const button of await page.locator('#play-buttons button:visible').all()) {
      await expect(button).toBeInViewport({ ratio: 1 });
    }
    await page.locator('#open-sleep').tap();
    await expect(page.locator('#sleep-start')).toBeInViewport({ ratio: 1 });
    await page.locator('#sleep-start').tap();
    await shown(page, 'sleeping');
    await page.waitForTimeout(700);
    await Promise.all([hurried(page), page.locator('canvas').first().tap()]);
    await shown(page, 'playing', WAKE);
    expect(await hour(page)).toBeCloseTo(4, 2);
  });
});
