import { expect, test as base, type Page } from '@playwright/test';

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

test.use({ viewport: { width: 320, height: 180 } });
test.setTimeout(180_000);

const body = (page: Page) => page.locator('body');
const width = (page: Page) => page.locator('#view').evaluate((canvas: HTMLCanvasElement) => canvas.width);

test('draws at full resolution on a PC, and lower when chosen in the settings', async ({ page }) => {
  await page.goto('./?debug');
  await expect(body(page)).toHaveAttribute('data-quality', 'high 1');
  expect(await width(page)).toBe(320);
  await page.locator('#title-settings').click();
  await page.getByRole('button', { name: 'Low', exact: true }).click();
  await expect(body(page)).toHaveAttribute('data-quality', 'low 0.62');
  expect(await width(page)).toBe(198);
  await page.reload();
  await expect(body(page)).toHaveAttribute('data-quality', 'low 0.62');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });

  test('starts in automatic quality', async ({ page }) => {
    await page.goto('./?debug');
    await expect(body(page)).toHaveAttribute('data-quality', 'auto 1');
  });
});
