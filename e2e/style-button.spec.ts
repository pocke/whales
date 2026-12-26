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

type Whales = { rift: { phase: string; style: string; next: string | null } };

const body = (page: Page) => page.locator('body');
const button = (page: Page) => page.locator('#open-style');
const list = (page: Page) => page.locator('#style-menu');
const item = (page: Page, style: string) => page.locator(`[data-quick-style="${style}"]`);
const wanted = (page: Page) =>
  page.evaluate(() => {
    const { rift } = (window as unknown as { whales: Whales }).whales;
    return rift.next ?? rift.style;
  });

async function play(page: Page) {
  await page.addInitScript(() => Object.assign(Element.prototype, { requestPointerLock: undefined }));
  await page.goto('./?debug');
  await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
  await page.locator('#start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'playing');
}

test.use({ locale: 'ja-JP' });

test('泳ぎながら、ボタンから画風を選ぶ', async ({ page }) => {
  await play(page);
  await expect(page.locator('#hud .controls')).toContainText('画風を変える');
  await expect(button(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(list(page)).toBeHidden();

  await button(page).click();
  await expect(button(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(item(page, 'pictureBook')).toHaveAttribute('aria-pressed', 'true');
  await expect(item(page, 'realistic')).toBeInViewport({ ratio: 1 });

  await page.keyboard.press('Escape');
  await expect(list(page)).toBeHidden();
  await expect(button(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(body(page)).toHaveAttribute('data-screen', 'playing');

  await button(page).click();
  await page.mouse.click(600, 250);
  await expect(list(page)).toBeHidden();

  await button(page).focus();
  await page.keyboard.press('Enter');
  await expect(item(page, 'pictureBook')).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(list(page)).toBeHidden();
  await expect(button(page)).toBeFocused();
  expect(await wanted(page)).toBe('lowPoly');
  await expect(item(page, 'lowPoly')).toHaveAttribute('aria-pressed', 'true');
});

test('マウスで選んだ後は、ボタンにフォーカスを残さない', async ({ page }) => {
  await play(page);
  await button(page).click();
  await item(page, 'pictureBook').click();
  await expect(list(page)).toBeHidden();
  await expect(button(page)).not.toBeFocused();
  await button(page).click();
  await button(page).click();
  await expect(button(page)).not.toBeFocused();
});

test('一覧の中で押して外で離しても閉じない', async ({ page }) => {
  await play(page);
  await button(page).click();
  await item(page, 'realistic').hover();
  await page.mouse.down();
  await page.mouse.move(600, 250);
  await page.mouse.up();
  await expect(list(page)).toBeVisible();
  expect(await wanted(page)).toBe('pictureBook');
});

test('キーボードで一覧の外へ出たら閉じる', async ({ page }) => {
  await play(page);
  await button(page).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await expect(list(page)).toBeHidden();
});

test('おまかせ遊泳でボタンが消える時間になっても、開いた一覧は消えない', async ({ page }) => {
  await play(page);
  // 固定していないマウスは、動かすと手動に戻る
  await button(page).hover();
  await page.keyboard.press('o');
  await button(page).click();
  await expect(body(page)).toHaveClass(/auto-quiet/);
  await expect(list(page)).toHaveCSS('opacity', '1');
  await expect(item(page, 'realistic')).toHaveCSS('pointer-events', 'auto');
});

test('マウスを固定したら、ボタンも開いた一覧も隠れる', async ({ page }) => {
  await play(page);
  await button(page).click();
  await page.evaluate(() => {
    const canvas = document.getElementById('view');
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => canvas });
    document.dispatchEvent(new Event('pointerlockchange'));
  });
  await expect(button(page)).toBeHidden();
  await expect(list(page)).toBeHidden();
});

test('用意している間は見て分かり、別の画風を選ぶと行き先が替わる', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 480, height: 320 });
  await play(page);
  await button(page).click();
  await item(page, 'realistic').click();
  await expect(button(page)).toHaveAttribute('data-preparing', '');
  await button(page).click();
  await expect(item(page, 'realistic')).toHaveAttribute('data-preparing', '');
  await item(page, 'watercolor').click();
  expect(await wanted(page)).toBe('watercolor');
  await expect(button(page)).not.toHaveAttribute('data-preparing', '', { timeout: 180_000 });
});

for (const viewport of [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 640, height: 360 },
  { width: 360, height: 640, locale: 'en-US' },
  { width: 640, height: 360, locale: 'en-US' },
  { width: 667, height: 375 },
  { width: 667, height: 375, locale: 'en-US' },
]) {
  const { width, height, locale = 'ja-JP' } = viewport;
  test.describe(`touch at ${width}x${height} in ${locale}`, () => {
    test.use({ viewport: { width, height }, locale, hasTouch: true, isMobile: true });

    test('案内と一覧が画面に収まり、指で選べる', async ({ page }) => {
      await page.goto('./?debug');
      await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
      await page.locator('#start').tap();
      await expect(page.locator('#hud .controls')).toContainText(locale === 'ja-JP' ? '画風を変える' : 'Change the art style');
      const overlaps = await page.locator('#hud').evaluate((hud) => {
        const a = hud.getBoundingClientRect();
        const outside = a.left < 0 || a.top < 0 || a.right > innerWidth || a.bottom > innerHeight;
        return [
          ...(outside ? ['outside'] : []),
          ...[...document.querySelectorAll('#play-buttons button')]
            .filter((node) => node.checkVisibility())
            .filter((node) => {
              const b = node.getBoundingClientRect();
              return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
            })
            .map((node) => node.id),
        ];
      });
      expect(overlaps).toEqual([]);

      await button(page).tap();
      for (const style of ['pictureBook', 'lowPoly', 'watercolor', 'realistic']) {
        await expect(item(page, style)).toBeInViewport({ ratio: 1 });
        expect((await item(page, style).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      // つないだキーボードの Esc は、入力の切り替わりと重なってもメニューを開かない
      await page.keyboard.press('Escape');
      await expect(list(page)).toBeHidden();
      await expect(body(page)).toHaveAttribute('data-screen', 'playing');
      await page.touchscreen.tap(width / 2, height / 2);
      await button(page).tap();
      await item(page, 'watercolor').tap();
      await expect(list(page)).toBeHidden();
      expect(await wanted(page)).toBe('watercolor');
    });
  });
}
