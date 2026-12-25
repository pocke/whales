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

const screen = (page: Page) => page.locator('body');
const startButton = (page: Page) => page.locator('#start');

async function play(page: Page) {
  await startButton(page).click();
  await expect(screen(page)).toHaveAttribute('data-screen', 'playing');
}

// ヘッドレスでは Esc でロックが解除されないので、ブラウザがするのと同じ解除を直接呼ぶ
const releasePointer = (page: Page) => page.evaluate(() => document.exitPointerLock());

test.describe('in Japanese', () => {
  test.use({ locale: 'ja-JP' });

  test('starts, pauses in the menu, resumes and returns to the title', async ({ page }) => {
    await page.goto('./');
    await expect(startButton(page)).toHaveText('泳ぐ');
    await expect(startButton(page)).toBeFocused();
    await expect(screen(page)).toHaveAttribute('data-depth', 'reversed');

    await play(page);
    await expect(page.locator('#hud')).toBeVisible();

    await releasePointer(page);
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.locator('#resume')).toBeFocused();

    await page.locator('#resume').click();
    await expect(screen(page)).toHaveAttribute('data-screen', 'playing');

    await releasePointer(page);
    await page.locator('#to-title').click();
    await expect(startButton(page)).toBeVisible();
  });

  test('opens the menu again when the browser refuses the pointer lock', async ({ page }) => {
    await page.addInitScript(() => {
      const original = Element.prototype.requestPointerLock;
      let refused = false;
      Element.prototype.requestPointerLock = function (...args) {
        if (refused) return original.apply(this, args);
        refused = true;
        return Promise.reject(new DOMException('refused', 'SecurityError'));
      };
    });
    await page.goto('./');
    await startButton(page).click();
    await expect(page.locator('#lock-notice')).toBeVisible();
    await page.locator('#resume').click();
    await expect(screen(page)).toHaveAttribute('data-screen', 'playing');
  });

  test('switches the language from the menu and remembers it', async ({ page }) => {
    await page.goto('./');
    await play(page);
    await releasePointer(page);
    await page.getByRole('button', { name: 'English' }).click();
    await expect(page.locator('#resume')).toHaveText('Resume');
    await page.reload();
    await expect(startButton(page)).toHaveText('Swim');
  });
});

test.describe('in another language', () => {
  test.use({ locale: 'fr-FR' });

  test('uses English, and still works when localStorage is unavailable', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('denied', 'SecurityError');
        },
      });
    });
    await page.goto('./');
    await expect(startButton(page)).toHaveText('Swim');
    await play(page);
    await releasePointer(page);
    await page.getByRole('button', { name: '日本語' }).click();
    await expect(page.locator('#resume')).toHaveText('再開');
  });
});

test('falls back to a logarithmic depth buffer without EXT_clip_control', async ({ page }) => {
  await page.addInitScript(() => {
    const prototype = WebGL2RenderingContext.prototype;
    const original: (this: WebGL2RenderingContext, name: string) => unknown = prototype.getExtension;
    Object.assign(prototype, {
      getExtension(this: WebGL2RenderingContext, name: string) {
        return name === 'EXT_clip_control' ? null : original.call(this, name);
      },
    });
  });
  await page.goto('./');
  await expect(screen(page)).toHaveAttribute('data-depth', 'logarithmic');
  await play(page);
});
