import { expect, test, type Page } from '@playwright/test';

type Whales = { world: { whale: { position: { y: number } } } };

const body = (page: Page) => page.locator('body');
const altitude = (page: Page) => page.evaluate(() => (window as unknown as { whales: Whales }).whales.world.whale.position.y);
const sea = (page: Page) => page.locator('[data-start-place="sea"]');

test.use({ viewport: { width: 320, height: 568 } });

test('海の中を選ぶと、その場で海の中へ移り、次に開いたときも海の中から始まる', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.addInitScript(() => Object.assign(Element.prototype, { requestPointerLock: undefined }));
  await page.goto('./?debug');
  await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
  expect(await altitude(page)).toBeGreaterThan(100);

  await page.locator('#title-select').click();
  await expect(sea(page)).toHaveAttribute('aria-pressed', 'false');
  await sea(page).focus();
  await page.keyboard.press('Enter');
  await expect(sea(page)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#select-back').click();
  await expect.poll(() => altitude(page)).toBeLessThan(-6);

  await page.reload();
  await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
  await page.locator('#start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'playing');
  expect(await altitude(page)).toBeLessThan(-6);
  expect(errors).toEqual([]);
});

for (const { width, height } of [
  { width: 360, height: 640 },
  { width: 667, height: 375 },
]) {
  test(`${width}x${height} では、スクロールせずに場所と「もどる」が押せる`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => localStorage.setItem('whales.language', 'en'));
    await page.goto('./?debug');
    await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
    await page.locator('#title-select').click();
    await expect(page.locator('#whale-individual')).not.toHaveText('');
    await expect(sea(page)).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#select-back')).toBeInViewport({ ratio: 1 });
  });
}
