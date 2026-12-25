import { expect, test as base, type CDPSession, type Locator, type Page } from '@playwright/test';
import type { CameraState } from '../src/sim/camera';
import type { World } from '../src/sim/world';

type Finger = [id: number, x: number, y: number];

const test = base.extend<{ touch: (type: 'Start' | 'Move' | 'End' | 'Cancel', ...fingers: Finger[]) => Promise<void> }>({
  touch: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    let session: CDPSession | undefined;
    // Playwright の touchscreen は 1 本指のタップしかできないので、CDP で送る
    await use(async (type, ...fingers) => {
      session ??= await page.context().newCDPSession(page);
      await session.send('Input.dispatchTouchEvent', {
        type: `touch${type}`,
        touchPoints: fingers.map(([id, x, y]) => ({ id, x, y })),
      });
    });
    expect(errors).toEqual([]);
  },
});

const state = (page: Page) =>
  page.evaluate(() => {
    const { world, camera } = (window as unknown as { whales: { world: World; camera: CameraState } }).whales;
    return { ...world.whale, y: world.whale.position.y, lookYaw: camera.lookYaw, distance: camera.targetDistance };
  });

async function center(locator: Locator): Promise<{ x: number; y: number }> {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** 見えているボタンが画面に収まり、どれも重ならず、指で押せる大きさである */
async function expectButtonsLaidOut(page: Page) {
  const problems = await page.locator('#play-buttons').evaluate((root) => {
    const buttons = [...root.querySelectorAll('button')].filter((button) => button.checkVisibility());
    const boxes = buttons.map((button) => ({ id: button.id, box: button.getBoundingClientRect() }));
    return boxes.flatMap(({ id, box }, i) => [
      ...(box.width < 44 || box.height < 44 ? [`${id} is too small`] : []),
      ...(box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight ? [`${id} is outside`] : []),
      ...boxes
        .slice(i + 1)
        .filter(({ box: o }) => box.left < o.right && o.left < box.right && box.top < o.bottom && o.top < box.bottom)
        .map((other) => `${id} overlaps ${other.id}`),
    ]);
  });
  expect(problems).toEqual([]);
}

async function start(page: Page) {
  await page.goto('./?debug');
  await expect(page.locator('body')).toHaveAttribute('data-input', 'touch');
  await page.locator('#start').tap();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing');
}

test.use({ locale: 'ja-JP', hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

for (const [name, viewport] of [
  ['portrait', { width: 390, height: 760 }],
  ['landscape', { width: 760, height: 360 }],
] as const) {
  test.describe(name, () => {
    test.use({ viewport });
    const middle = { x: viewport.width / 2, y: viewport.height / 2 };

    test('turns, rises, looks around and pauses by touch', async ({ page, touch }) => {
      await start(page);
      await expect(page.locator('#hud')).toContainText('2本指でドラッグ');
      for (const id of ['#open-menu', '#faster', '#slower', '#rise', '#sink']) {
        await expect(page.locator(id)).toBeInViewport({ ratio: 1 });
      }
      await expectButtonsLaidOut(page);

      await touch('Start', [1, middle.x, middle.y]);
      await touch('Move', [1, middle.x + 120, middle.y]);
      await touch('End');
      await expect.poll(async () => (await state(page)).yaw).toBeGreaterThan(0.3);

      const before = await state(page);
      const rise = await center(page.getByRole('button', { name: '上へ' }));
      await touch('Start', [1, rise.x, rise.y]);
      await expect(page.locator('#rise')).toHaveClass(/held/);
      await expect.poll(async () => (await state(page)).y).toBeGreaterThan(before.y + 3);
      // ボタンを押したまま、もう 1 本の指で向きを変える
      await touch('Start', [1, rise.x, rise.y], [2, middle.x, middle.y]);
      await touch('Move', [1, rise.x, rise.y], [2, middle.x + 80, middle.y]);
      await expect.poll(async () => (await state(page)).targetYaw).toBeGreaterThan(before.targetYaw + 0.3);
      expect((await state(page)).lookYaw).toBeCloseTo(0, 1);
      await touch('Cancel');
      await expect(page.locator('#rise')).not.toHaveClass(/held/);

      const still = await state(page);
      await touch('Start', [1, middle.x - 40, middle.y]);
      await touch('Start', [1, middle.x - 40, middle.y], [2, middle.x + 40, middle.y]);
      await touch('Move', [1, middle.x - 40, middle.y], [2, middle.x + 120, middle.y]);
      await expect.poll(async () => (await state(page)).distance).toBeLessThan(still.distance - 5);
      expect((await state(page)).lookYaw).toBeGreaterThan(0.2);
      expect((await state(page)).targetYaw).toBeCloseTo(still.targetYaw);
      await touch('End');

      await page.locator('#open-menu').tap();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.locator('#rise')).toBeHidden();
      await expect(page.locator('#menu .controls')).toContainText('ピンチ');
      for (const button of await page.getByRole('dialog').getByRole('button').all()) {
        await button.scrollIntoViewIfNeeded();
        await expect(button).toBeInViewport({ ratio: 1 });
      }
      await page.locator('#resume').tap();
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing');
    });

    test('opens the menu with a second finger and leaves nothing held', async ({ page, touch }) => {
      await start(page);
      const faster = await center(page.locator('#faster'));
      const menu = await center(page.locator('#open-menu'));
      await touch('Start', [1, faster.x, faster.y]);
      await expect.poll(async () => (await state(page)).speed).toBeGreaterThan(15);
      await touch('Start', [1, faster.x, faster.y], [2, menu.x, menu.y]);
      // End に指を指定すると、その指だけが離れる
      await touch('End', [2, menu.x, menu.y]);
      await expect(page.getByRole('dialog')).toBeVisible();
      await touch('End');

      await page.locator('#resume').tap();
      await expect(page.locator('#faster')).not.toHaveClass(/held/);
      const resumed = await state(page);
      await expect.poll(async () => (await state(page)).speed).toBeLessThan(resumed.speed);
    });
  });
}

test.describe('on a small screen', () => {
  for (const viewport of [
    { width: 360, height: 640 },
    { width: 640, height: 360 },
  ]) {
    test(`keeps room for more buttons at ${viewport.width}x${viewport.height}`, async ({ page, touch: _ }) => {
      await page.setViewportSize(viewport);
      await start(page);
      // 画風 4 つ、写真、鳴く、眠る、得意技、仕草が足されたのと同じ数にする
      await page.locator('#toolbar').evaluate((toolbar) => {
        const button = toolbar.querySelector('#open-menu')!;
        for (let i = 0; i < 9; i++) toolbar.append(Object.assign(button.cloneNode(true), { id: `extra-${i}` }));
      });
      await expectButtonsLaidOut(page);
    });
  }

  test('goes full screen from the button', async ({ page, touch: _ }) => {
    await start(page);
    await page.getByRole('button', { name: '全画面' }).tap();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  });

  test('has no full screen button where the browser cannot do it', async ({ page, touch: _ }) => {
    await page.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { get: () => false }));
    await start(page);
    await expect(page.locator('#open-menu')).toBeVisible();
    await expect(page.locator('#fullscreen')).toHaveCount(0);
  });

  test('hides the touch buttons while a mouse is used, and shows them again on touch', async ({ page, touch }) => {
    await start(page);
    await page.mouse.move(100, 100);
    await page.mouse.move(120, 110);
    await expect(page.locator('body')).toHaveAttribute('data-input', 'desktop');
    await expect(page.locator('#rise')).toBeHidden();
    await expect(page.locator('#hud')).toContainText('右ドラッグ');
    await touch('Start', [1, 200, 200]);
    await touch('End');
    await expect(page.locator('#rise')).toBeVisible();
  });
});
