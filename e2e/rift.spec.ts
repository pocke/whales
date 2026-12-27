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

// SwiftShader では 2 つの画風を描くと 1 フレームに 1 秒近くかかるので、小さい画面で待つ
test.use({ viewport: { width: 320, height: 180 } });
test.setTimeout(240_000);
const SWITCH = { timeout: 180_000 };

type Whales = {
  world: { whale: { yaw: number; targetYaw: number } };
  rift: { phase: string; style: string; next: string | null; time: number };
  requestStyle(style: string): void;
};

const body = (page: Page) => page.locator('body');
const rift = (page: Page) => page.evaluate(() => ({ ...(window as unknown as { whales: Whales }).whales.rift }));
const request = (page: Page, style: string) =>
  page.evaluate((next) => (window as unknown as { whales: Whales }).whales.requestStyle(next), style);

async function play(page: Page) {
  // ロックがあると Esc がブラウザに取られるので、ボタンとキーだけで操作できる端末にする
  await page.addInitScript(() => Object.assign(Element.prototype, { requestPointerLock: undefined }));
  await page.goto('./?debug');
  await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
  await page.locator('#start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'playing');
}

test('switches the style with a number key and starts with it next time', async ({ page }) => {
  await play(page);
  // 用意の間は問い合わせも待たされるので、合図が出たことはページの中で記録する
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.body.dataset.waiting) document.body.dataset.hinted = document.body.dataset.rift ?? 'before opening';
    }).observe(document.body, { attributeFilter: ['data-waiting'] });
  });
  await page.keyboard.press('2');
  await expect(body(page)).toHaveAttribute('data-hinted', 'before opening');
  await expect(body(page)).toHaveAttribute('data-rift', 'idle lowPoly', SWITCH);
  await expect(body(page)).not.toHaveAttribute('data-waiting');
  await page.reload();
  await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
  expect(await rift(page)).toMatchObject({ style: 'lowPoly', phase: 'idle' });
});

test('does not steer by the mouse moved while the rift is open, once it has closed', async ({ page }) => {
  await play(page);
  const turn = await page.evaluate(async () => {
    const { whales } = window as unknown as { whales: Whales };
    const frame = () => new Promise(requestAnimationFrame);
    const until = async (phase: string) => {
      while (whales.rift.phase !== phase) await frame();
    };
    whales.requestStyle('lowPoly');
    await until('opening');
    dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse' }));
    for (let i = 0; i < 50; i++) dispatchEvent(new MouseEvent('mousemove', { movementX: 20 }));
    await until('idle');
    for (let i = 0; i < 3; i++) await frame();
    return whales.world.whale.targetYaw - whales.world.whale.yaw;
  });
  expect(Math.abs(turn)).toBeLessThan(0.1);
});

test('waits while the menu is open and survives a resize', async ({ page }) => {
  await play(page);
  await page.keyboard.press('Escape');
  await request(page, 'watercolor');
  await page.waitForTimeout(3000);
  expect(await rift(page)).toMatchObject({ phase: 'preparing', next: 'watercolor', time: 0 });
  await page.locator('#resume').click();
  await expect.poll(async () => (await rift(page)).phase, SWITCH).not.toBe('preparing');
  await page.setViewportSize({ width: 180, height: 320 });
  await expect(body(page)).toHaveAttribute('data-rift', 'idle watercolor', SWITCH);
});

test('finishes a switch after choosing another whale and visiting the settings in the middle of it', async ({ page }) => {
  await play(page);
  await page.evaluate(async () => {
    const { whales } = window as unknown as { whales: Whales };
    whales.requestStyle('lowPoly');
    while (whales.rift.phase !== 'opening') await new Promise(requestAnimationFrame);
    dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
  });
  await page.locator('#menu-select').click();
  await page.getByRole('button', { name: 'Orca', exact: true }).click();
  await expect(body(page)).toHaveAttribute('data-whale', /^orca /);
  await page.locator('#select-back').click();
  await page.locator('#menu-settings').click();
  await page.locator('#settings-back').click();
  expect(await rift(page)).toMatchObject({ next: 'lowPoly' });
  await page.locator('#resume').click();
  await expect(body(page)).toHaveAttribute('data-rift', 'idle lowPoly', SWITCH);
});

test('finishes a switch after the WebGL context is lost while preparing', async ({ page }) => {
  await play(page);
  await page.evaluate(() => {
    const extension = document.querySelector('canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
    (window as unknown as { whales: Whales }).whales.requestStyle('realistic');
    // 次のフレームで用意が始まった直後に失う
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        extension.loseContext();
        setTimeout(() => extension.restoreContext(), 200);
      }),
    );
  });
  await expect(body(page)).toHaveAttribute('data-rift', 'idle realistic', SWITCH);
});

test('gives up the switch when the current style is chosen during the preparation', async ({ page }) => {
  await play(page);
  await page.evaluate(() => {
    dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit4' }));
    dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1' }));
  });
  await expect
    .poll(() => page.evaluate(() => {
      const { phase, style, next, queued } = (window as unknown as { whales: { rift: Record<string, unknown> } }).whales.rift;
      return { phase, style, next, queued };
    }))
    .toEqual({ phase: 'idle', style: 'pictureBook', next: null, queued: null });
  await expect(body(page)).not.toHaveAttribute('data-waiting');
});

test('grows a ring toward the chosen style until the rift opens', async ({ page }) => {
  await play(page);
  // 用意の間は問い合わせも待たされるので、輪の様子はページの中で記録する
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen, named: false });
    new MutationObserver(() => {
      if (document.body.dataset.waiting && document.body.innerText.includes('Low poly')) Object.assign(window, { named: true });
      if (document.body.dataset.waiting) seen.push(document.body.dataset.waiting);
    }).observe(document.body, { attributeFilter: ['data-waiting'] });
  });
  await page.keyboard.press('2');
  await expect(body(page)).toHaveAttribute('data-rift', 'idle lowPoly', SWITCH);
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  const progress = seen.map((entry) => Number(entry.split(' ')[1]));
  expect([...new Set(seen.map((entry) => entry.split(' ')[0]))]).toEqual(['lowPoly']);
  expect(progress).toEqual([...progress].sort((a, b) => a - b));
  expect(Math.max(...progress)).toBeGreaterThan(progress[0]!);
  expect(await page.evaluate(() => (window as unknown as { named: boolean }).named)).toBe(false);
});

test('switches the style from the menu and swims on right away', async ({ page }) => {
  await play(page);
  await page.keyboard.press('Escape');
  const menu = page.locator('#menu');
  await expect(menu.locator('[data-style="pictureBook"]')).toHaveAttribute('aria-pressed', 'true');
  await menu.locator('[data-style="watercolor"]').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'playing');
  await expect(body(page)).toHaveAttribute('data-rift', /watercolor$/, SWITCH);
  await page.keyboard.press('Escape');
  await expect(menu.locator('[data-style="watercolor"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(menu.locator('[data-style="pictureBook"]')).toHaveAttribute('aria-pressed', 'false');
});

test('keeps swimming by itself after the style is switched', async ({ page }) => {
  await play(page);
  await page.keyboard.press('KeyO');
  await expect(body(page)).toHaveAttribute('data-auto', 'on');
  await page.keyboard.press('2');
  await expect(body(page)).toHaveAttribute('data-rift', 'idle lowPoly', SWITCH);
  await expect(body(page)).toHaveAttribute('data-auto', 'on');
});

test('takes a picture of the open rift, which waits until the photo mode is left', async ({ page }) => {
  await play(page);
  await page.evaluate(async () => {
    const { whales } = window as unknown as { whales: Whales };
    whales.requestStyle('lowPoly');
    while (whales.rift.phase !== 'opening' && whales.rift.phase !== 'diving') await new Promise(requestAnimationFrame);
    dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP' }));
  });
  await expect(body(page)).toHaveAttribute('data-screen', 'photo');
  const before = await rift(page);
  await page.waitForTimeout(3000);
  expect(await rift(page)).toEqual(before);
  const [download] = await Promise.all([
    page.waitForEvent('download', SWITCH),
    page.locator('#photo-save').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.png$/);
  await page.locator('#photo-exit').click();
  await expect(body(page)).toHaveAttribute('data-rift', 'idle lowPoly', SWITCH);
});
