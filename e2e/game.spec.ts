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

// ロック中の Esc やウィンドウの切り替えでブラウザがする解除は、ヘッドレスでは起こせないので直接呼ぶ
const releasePointer = (page: Page) => page.evaluate(() => document.exitPointerLock());

test.describe('in Japanese', () => {
  test.use({ locale: 'ja-JP' });

  test('dashes while Shift is held, and climbs with Space after a button was clicked', async ({ page }) => {
    const speed = () =>
      page.evaluate(() => (window as unknown as { whales: { world: { whale: { speed: number } } } }).whales.world.whale.speed);
    await page.addInitScript(() => (Element.prototype.requestPointerLock = () => Promise.reject(new Error('refused'))));
    await page.goto('./?debug');
    await startButton(page).click();
    await page.locator('#play-unlocked').click();
    await expect(screen(page)).toHaveAttribute('data-screen', 'playing');
    await page.locator('#auto').click();
    await page.locator('#auto').click();

    const height = () =>
      page.evaluate(() => (window as unknown as { whales: { world: { whale: { position: { y: number } } } } }).whales.world.whale.position.y);
    const start = await height();
    await page.keyboard.down('Space');
    await expect.poll(height).toBeGreaterThan(start + 5);
    await expect(screen(page)).toHaveAttribute('data-screen', 'playing');
    await page.keyboard.up('Space');

    await page.keyboard.down('ShiftLeft');
    await expect.poll(speed).toBeGreaterThan(70);
    await page.keyboard.up('ShiftLeft');
    await expect.poll(speed).toBeLessThan(30);

    await page.keyboard.down('ShiftLeft');
    await page.keyboard.down('Space');
    await expect.poll(speed).toBeGreaterThan(70);
    await page.keyboard.press('Escape');
    await expect(screen(page)).toHaveAttribute('data-screen', 'menu');
    await page.keyboard.up('Space');
    await page.keyboard.up('ShiftLeft');
    await expect(screen(page)).toHaveAttribute('data-screen', 'menu');
    // ロックを断っているので、再開も固定せずに始める
    await page.locator('#resume').click();
    await page.locator('#play-unlocked').click();
    await expect(screen(page)).toHaveAttribute('data-screen', 'playing');
    await expect.poll(speed).toBeLessThan(30);
  });

  test('stops following the tail beats with the wind when the menu opens at the start of a dash', async ({ page }) => {
    await page.addInitScript(() => {
      // 尾を打つ間の音は、打ち下ろしに追いつく短い時定数で寄せる
      const follow = AudioParam.prototype.setTargetAtTime;
      const beats = window as unknown as { beats: number };
      beats.beats = 0;
      AudioParam.prototype.setTargetAtTime = function (target, start, timeConstant) {
        if (timeConstant === 0.08) beats.beats++;
        return follow.call(this, target, start, timeConstant);
      };
    });
    await page.goto('./');
    const beats = () => page.evaluate(() => (window as unknown as { beats: number }).beats);
    await play(page);

    await page.keyboard.down('ShiftLeft');
    await expect.poll(beats).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(screen(page)).toHaveAttribute('data-screen', 'menu');
    await page.keyboard.up('ShiftLeft');

    const opened = await beats();
    await page.waitForTimeout(500);
    expect(await beats()).toBe(opened);
  });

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

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await page.evaluate(() => document.pointerLockElement)).toBeNull();
    await page.locator('#to-title').click();
    await expect(startButton(page)).toBeVisible();
  });

  test('opens the menu again when the browser refuses the pointer lock', async ({ page }) => {
    await page.addInitScript(() => {
      const original = Element.prototype.requestPointerLock;
      let refused = false;
      const activation = navigator.userActivation;
      Object.defineProperty(navigator, 'userActivation', { value: { get isActive() { return !refused || activation.isActive; } } });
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
    // toBeVisible は透明でも通るので、消えるときのクラスを見る
    await expect(page.locator('#hud')).not.toHaveClass(/faded/);
  });

  test('switches the language from the settings and remembers it', async ({ page }) => {
    await page.goto('./');
    await play(page);
    await releasePointer(page);
    await page.locator('#menu-settings').click();
    await page.getByRole('button', { name: 'English' }).click();
    await page.getByRole('button', { name: 'Back' }).click();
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
    await page.locator('#menu-settings').click();
    await page.getByRole('button', { name: '日本語' }).click();
    await expect(page.locator('#menu-settings')).toHaveText('設定');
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

test('starts and pauses without the Pointer Lock API', async ({ page }) => {
  await page.addInitScript(() => Object.assign(Element.prototype, { requestPointerLock: undefined }));
  await page.goto('./');
  await play(page);
  // click は画面外の要素までスクロールして押すので、先に見えていることを確かめる
  await expect(page.locator('#open-menu')).toBeInViewport({ ratio: 1 });
  await page.locator('#open-menu').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.locator('#resume').click();
  await expect(screen(page)).toHaveAttribute('data-screen', 'playing');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('can swim without the lock when the browser keeps refusing it', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userActivation', { value: { isActive: true } });
    Element.prototype.requestPointerLock = () => Promise.reject(new DOMException('refused', 'NotSupportedError'));
  });
  await page.goto('./');
  await startButton(page).click();
  await page.locator('#play-unlocked').click();
  await expect(screen(page)).toHaveAttribute('data-screen', 'playing');
  await expect(page.locator('#open-menu')).toBeInViewport({ ratio: 1 });
  await page.locator('#open-menu').click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

for (const viewport of [
  { width: 360, height: 640 },
  { width: 740, height: 360 },
]) {
  test(`reaches every button on a ${viewport.width}x${viewport.height} screen`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('./');
    await expect(startButton(page)).toBeInViewport({ ratio: 1 });
    await play(page);
    await releasePointer(page);
    for (const button of await page.getByRole('dialog').getByRole('button').all()) {
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport({ ratio: 1 });
    }
    const overflow = await page.locator('#menu').evaluate((menu) => menu.scrollWidth - menu.clientWidth);
    expect(overflow).toBe(0);
  });
}
