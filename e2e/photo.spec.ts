import { readFile } from 'node:fs/promises';
import { expect, test as base, type Page } from '@playwright/test';
import type { CameraState } from '../src/sim/camera';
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

test.use({ locale: 'ja-JP' });

type Debug = { whales: { world: World; camera: CameraState } };
const shown = (page: Page, name: string) => expect(page.locator('body')).toHaveAttribute('data-screen', name);
const state = (page: Page) =>
  page.evaluate(() => {
    const { world, camera } = (window as unknown as Debug).whales;
    return { position: world.whale.position, hour: world.clock.hour, speed: world.clock.speed, camera: camera.position };
  });

async function swim(page: Page, url = './?debug') {
  await page.goto(url);
  await expect(page.locator('#start')).toBeEnabled({ timeout: 90_000 });
  await page.locator('#start').click();
  await shown(page, 'playing');
}

/** PNG の IHDR にある幅と高さ */
async function savePhoto(page: Page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#photo-save').click()]);
  expect(download.suggestedFilename()).toMatch(/^whales-\d{8}-\d{6}\.png$/);
  const data = await readFile(await download.path());
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), bytes: data.length };
}

test('stops the world, moves the camera, and continues as before', async ({ page }) => {
  await swim(page);
  await page.keyboard.press('KeyP');
  await shown(page, 'photo');
  const before = await state(page);
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(500, 200);
  await page.mouse.up();
  await page.locator('#photo').focus();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(300);
  await page.keyboard.up('KeyW');
  const height = async () => Number(await page.locator('#photo-height').inputValue());
  const framed = await height();
  await page.keyboard.down('Space');
  await expect.poll(height).toBeGreaterThan(framed);
  await page.keyboard.up('Space');
  const raised = await height();
  await page.keyboard.down('KeyC');
  await expect.poll(height).toBeLessThan(raised);
  await page.keyboard.up('KeyC');
  await page.locator('#photo-hour').fill('18');
  await page.locator('#photo-roll').fill('0.4');
  await page.locator('#photo-hide-whale').check();
  await page.waitForTimeout(500);
  expect((await state(page)).position).toEqual(before.position);
  expect((await state(page)).hour).toBe(18);
  expect((await state(page)).camera).toEqual(before.camera);
  await page.keyboard.press('Escape');
  await shown(page, 'playing');
  await expect(page.locator('#photo')).toBeHidden();
  await page.keyboard.press('KeyP');
  await expect(page.locator('#photo-hide-whale')).not.toBeChecked();
  await page.keyboard.press('KeyP');
  const after = await state(page);
  expect(after.hour).toBeCloseTo(before.hour, 1);
  expect(after.speed).toBe(before.speed);
});

test('saves a PNG of the screen, and at twice the size', async ({ page }) => {
  await swim(page);
  await page.keyboard.press('KeyP');
  const { width, height } = page.viewportSize()!;
  expect(await savePhoto(page)).toMatchObject({ width, height });
  await page.locator('#photo-double').check();
  const large = await savePhoto(page);
  expect(large).toMatchObject({ width: width * 2, height: height * 2 });
  expect(large.bytes).toBeGreaterThan(50_000);
});

test('says so when the picture could not be made', async ({ page }) => {
  await swim(page);
  await page.keyboard.press('KeyP');
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toBlob = (callback) => callback(null);
    console.error = () => {};
  });
  await page.locator('#photo-save').click();
  await expect(page.locator('#photo-status')).toHaveText('画像を作れませんでした。');
});

test.describe('sharing', () => {
  test.use({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });

  test('asks to press again when refused, and shares the size chosen then', async ({ page }) => {
    await page.addInitScript(() => {
      const sizes: number[] = [];
      Object.assign(window, { sizes });
      navigator.canShare = () => true;
      navigator.share = async (data) => {
        sizes.push(data!.files![0]!.size);
        if (sizes.length === 1) throw new DOMException('no gesture', 'NotAllowedError');
      };
    });
    await page.goto('./');
    await expect(page.locator('#start')).toBeEnabled({ timeout: 90_000 });
    await page.locator('#start').tap();
    await page.locator('#open-photo').tap();
    await page.locator('#photo-share').tap();
    await expect(page.locator('#photo-status')).toContainText('もう一度');
    await page.locator('#photo-toggle').tap();
    await page.locator('#photo-double').check();
    await page.locator('#photo-share').tap();
    const sizes = () => page.evaluate(() => (window as unknown as { sizes: number[] }).sizes);
    await expect.poll(async () => (await sizes()).length).toBe(2);
    const [first, second] = await sizes();
    expect(second).toBeGreaterThan(first! * 1.5);
    await expect(page.locator('#photo-status')).toHaveText('');
  });
});

test('keeps the size of the screen after a picture too large to draw', async ({ page }) => {
  await swim(page);
  await page.keyboard.press('KeyP');
  await shown(page, 'photo');
  const size = () => page.locator('canvas').first().evaluate((canvas: HTMLCanvasElement) => canvas.width);
  const before = await size();
  await page.locator('#photo-double').check();
  await page.evaluate(() => {
    console.error = () => {};
    let calls = 0;
    WebGL2RenderingContext.prototype.getError = function () {
      // 1 回目は撮影の前に残っていたエラーを捨てる呼び出し
      return calls++ ? this.OUT_OF_MEMORY : this.NO_ERROR;
    };
  });
  await page.locator('#photo-save').click();
  await expect(page.locator('#photo-status')).toHaveText('画像を作れませんでした。');
  expect(await size()).toBe(before);
});

test.describe('sharing a picture which is changed while sharing', () => {
  test.use({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });

  test('takes a new one on the next press', async ({ page }) => {
    await page.addInitScript(() => {
      const files: File[] = [];
      Object.assign(window, { files });
      navigator.canShare = () => true;
      navigator.share = async (data) => {
        files.push(data!.files![0]!);
        if (files.length > 1) return;
        const roll = document.getElementById('photo-roll') as HTMLInputElement;
        roll.value = '0.5';
        roll.dispatchEvent(new Event('input'));
        throw new DOMException('no gesture', 'NotAllowedError');
      };
    });
    await page.goto('./');
    await expect(page.locator('#start')).toBeEnabled({ timeout: 90_000 });
    await page.locator('#start').tap();
    await page.locator('#open-photo').tap();
    await page.locator('#photo-share').tap();
    await expect(page.locator('#photo-status')).toContainText('もう一度');
    await page.locator('#photo-share').tap();
    const shared = () =>
      page.evaluate(() => {
        const { files } = window as unknown as { files: File[] };
        return [files.length, files[0] === files[1]];
      });
    await expect.poll(shared).toEqual([2, false]);
  });
});

test('stays in the game when P is pressed twice in a row', async ({ page }) => {
  await swim(page);
  await expect.poll(() => page.evaluate(() => document.pointerLockElement !== null)).toBe(true);
  // 2 つのキーを同じタスクで届けて、ロック解除の通知が写真を閉じた後に来るようにする
  await page.evaluate(() => {
    for (let i = 0; i < 2; i++) dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP' }));
  });
  await page.waitForTimeout(1000);
  await shown(page, 'playing');
});

test('swims by itself until the player takes over', async ({ page }) => {
  await page.addInitScript(() => {
    Element.prototype.requestPointerLock = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  await page.goto('./?debug');
  await expect(page.locator('#start')).toBeEnabled({ timeout: 90_000 });
  await page.locator('#start').click();
  await page.locator('#play-unlocked').click();
  await expect(page.locator('#auto')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#auto').click();
  await expect(page.locator('body')).toHaveAttribute('data-auto', 'on');
  // 押した位置のまわりで、わずかに揺らす
  const { x, y, width, height } = (await page.locator('#auto').boundingBox())!;
  const centre = [x + width / 2, y + height / 2] as const;
  await page.mouse.move(centre[0] + 2, centre[1] + 1);
  await page.mouse.move(...centre);
  await expect(page.locator('body')).toHaveClass(/auto-quiet/, { timeout: 30_000 });
  await expect(page.locator('body')).toHaveAttribute('data-auto', 'on');
  await expect(page.locator('#play-buttons')).toHaveCSS('opacity', '0');
  await page.keyboard.down('KeyD');
  await expect(page.locator('body')).not.toHaveAttribute('data-auto', 'on');
  await page.keyboard.up('KeyD');
  await expect(page.locator('body')).not.toHaveClass(/auto-quiet/);
});

test('changes and stops the speed of time from the settings, and keeps a speed given in the URL', async ({ page }) => {
  await swim(page, './?debug&speed=7');
  await page.keyboard.press('Escape');
  await shown(page, 'menu');
  await page.locator('#menu-settings').click();
  const stop = page.getByRole('button', { name: '止める' });
  await expect(page.locator('#settings [aria-pressed=true]')).toHaveText(['自動', '自動', '日本語']);
  expect((await state(page)).speed).toBe(7);
  await stop.click();
  expect((await state(page)).speed).toBe(0);
  await page.reload();
  await expect(page.locator('#start')).toBeEnabled({ timeout: 90_000 });
  expect((await state(page)).speed).toBe(7);
  await page.goto('./?debug');
  await expect(page.locator('#start')).toBeEnabled({ timeout: 90_000 });
  expect((await state(page)).speed).toBe(0);
});

for (const viewport of [
  { width: 360, height: 640 },
  { width: 640, height: 360 },
]) {
  test.describe(`touch at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test('keeps every button on the screen', async ({ page }) => {
      await page.goto('./');
      await expect(page.locator('#start')).toBeEnabled({ timeout: 90_000 });
      await page.locator('#start').tap();
      for (const button of await page.locator('#play-buttons button:visible').all()) {
        await expect(button).toBeInViewport({ ratio: 1 });
      }
      await page.locator('#open-photo').tap();
      await shown(page, 'photo');
      await expect(page.locator('#photo-controls')).toBeHidden();
      await expect(page.locator('#photo-save')).toBeInViewport({ ratio: 1 });
      await page.locator('#photo-toggle').tap();
      for (const control of await page.locator('#photo :is(button, input):visible').all()) {
        await control.scrollIntoViewIfNeeded();
        await expect(control).toBeInViewport({ ratio: 0.98 });
      }
      expect(await page.locator('#photo').evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
      await page.locator('#photo-toggle').tap();
      await expect(page.locator('#photo-controls')).toBeHidden();
      await page.locator('#photo-exit').tap();
      await shown(page, 'playing');
    });
  });
}
