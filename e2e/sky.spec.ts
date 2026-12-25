import { expect, test as base, type Page } from '@playwright/test';
import { STYLES } from '../src/render/style';

const test = base.extend<{ errors: string[] }>({
  errors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      // ロックの可否は game.spec.ts で見る。ここではロックせずに泳ぐ
      await page.addInitScript(() => Object.assign(Element.prototype, { requestPointerLock: undefined }));
      await use(errors);
      expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});

async function play(page: Page, query: string) {
  await page.goto(`./${query}`);
  await page.locator('#start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing');
  // シェーダーの誤りは描いたときに console に出るので、何フレームか描かせる
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
}

// 写実の雲は地図が焼き上がるまで描かれず、シェーダーの誤りもそれまで出ない
const cloudsDrawn = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-clouds', 'drawn');

for (const [number, style] of STYLES.entries()) {
  test(`draws the sky and clouds in the ${style} style, by day and by night`, async ({ page }) => {
    await play(page, `?style=${number}`);
    await play(page, `?style=${number}&debug&time=0`);
    if (style === 'realistic') await cloudsDrawn(page);
  });
}

for (const [number, style] of STYLES.entries()) {
  test(`compiles the shaders for rain, mist, the aurora and shooting stars in the ${style} style`, async ({ page }) => {
    await play(page, `?style=${number}&weather=rain`);
    await play(page, `?style=${number}&weather=fog`);
    await play(page, `?style=${number}&debug&weather=rainbow&time=17`);
    await play(page, `?style=${number}&debug&weather=clear&time=0&aurora`);
    await page.locator('#open-menu').click();
    await page.locator('#debug-meteor').click();
    // 開いてから 0.3 秒以内の Esc は無視される
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape');
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing');
    // 流れ星はメニューを閉じてから 1 秒ほどで消える
    await page.waitForTimeout(300);
    if (style === 'realistic') await cloudsDrawn(page);
  });
}

test('keeps the weather chosen in the settings', async ({ page }) => {
  await play(page, '?debug');
  await page.locator('#open-menu').click();
  await page.locator('#menu-settings').click();
  await page.getByRole('button', { name: /^(雨|Rain)$/ }).click();
  await page.reload();
  await page.locator('#start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing');
  await expect.poll(() => page.evaluate('window.whales.world.weather.rain')).toBe(1);
});

test('draws the realistic clouds with a logarithmic depth buffer', async ({ page }) => {
  await page.addInitScript(() => {
    const prototype = WebGL2RenderingContext.prototype;
    const original: (this: WebGL2RenderingContext, name: string) => unknown = prototype.getExtension;
    Object.assign(prototype, {
      getExtension(this: WebGL2RenderingContext, name: string) {
        return name === 'EXT_clip_control' ? null : original.call(this, name);
      },
    });
  });
  await play(page, '?style=3&weather=rain');
  await cloudsDrawn(page);
  await expect(page.locator('body')).toHaveAttribute('data-depth', 'logarithmic');
});

test('sets the time of day from the URL and from the debug panel in the menu', async ({ page }) => {
  await play(page, '?debug&time=18.5&speed=0');
  await page.locator('#open-menu').click();
  const time = page.locator('#debug-time');
  await expect(time).toHaveValue('18:30');
  await expect(page.locator('#debug-stop')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#debug-slider').fill('6');
  await expect(time).toHaveValue('06:00');
  await time.fill('21:15');
  await expect(page.locator('#debug-slider')).toHaveValue('21.25');
  await page.locator('#debug-stop').click();
  await expect(page.locator('#debug-speed')).toHaveValue('1');

  const speed = page.locator('#debug-speed');
  await speed.fill('60');
  await page.locator('#debug-stop').click();
  await page.locator('#debug-stop').click();
  await expect(speed).toHaveValue('60');
  await speed.fill('5000');
  await speed.blur();
  await expect(speed).toHaveValue('1000');
});

test('has no debug panel without the debug flag', async ({ page }) => {
  await play(page, '?time=18.5');
  await expect(page.locator('#debug')).toHaveCount(0);
});
