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

    test('dashes while the button is held, steering with another finger', async ({ page, touch }) => {
      await start(page);
      await expectButtonsLaidOut(page);
      const dash = await center(page.getByRole('button', { name: 'ダッシュ' }));
      const before = await state(page);

      await touch('Start', [1, dash.x, dash.y]);
      await expect.poll(async () => (await state(page)).speed).toBeGreaterThan(70);
      await touch('Start', [1, dash.x, dash.y], [2, middle.x, middle.y]);
      // ボタンの外へ指がずれても続く
      await touch('Move', [1, dash.x - 80, dash.y - 80], [2, middle.x + 120, middle.y]);
      await expect.poll(async () => (await state(page)).yaw).toBeGreaterThan(before.yaw + 0.2);
      await expect(page.locator('#dash')).toHaveClass(/held/);
      expect((await state(page)).speed).toBeGreaterThan(70);

      await touch('End');
      await expect.poll(async () => (await state(page)).speed).toBeLessThan(30);
    });

    test('turns, rises, looks around and pauses by touch', async ({ page, touch }) => {
      await start(page);
      await expect(page.locator('#hud')).toContainText('左下のボタン');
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
        // スクロールした後は、端数の丸めで 1 に届かないことがある
        await expect(button).toBeInViewport({ ratio: 0.98 });
      }
      await page.locator('#resume').tap();
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing');

      await page.locator('#open-menu').tap();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.waitForTimeout(400);
      await page.touchscreen.tap(8, 8);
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

  test('does not zoom the page by pinching the title', async ({ page, touch }) => {
    await page.goto('./');
    const title = await center(page.locator('h1'));
    await touch('Start', [1, title.x - 20, title.y]);
    await touch('Start', [1, title.x - 20, title.y], [2, title.x + 20, title.y]);
    for (const spread of [40, 80, 140]) {
      await touch('Move', [1, title.x - spread, title.y], [2, title.x + spread, title.y]);
    }
    await touch('End');
    // 拡大は描画に遅れて反映される
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);
  });

  test('passes touches between the corner buttons to the screen', async ({ page, touch: _ }) => {
    await start(page);
    const rise = await center(page.locator('#rise'));
    const sink = await center(page.locator('#sink'));
    const between = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, [rise.x, (rise.y + sink.y) / 2]);
    expect(between).toBe('view');
  });

  test('taps the menu even when another finger lands before the lift', async ({ page, touch }) => {
    await start(page);
    const menu = await center(page.locator('#open-menu'));
    await touch('Start', [1, menu.x, menu.y]);
    await touch('Start', [1, menu.x, menu.y], [2, 180, 300]);
    await touch('End', [1, menu.x, menu.y]);
    await expect(page.getByRole('dialog')).toBeVisible();
    await touch('End');
  });

  test('closes the selection by a tap outside of it, not by a swipe', async ({ page, touch }) => {
    const body = page.locator('body');
    await start(page);
    await page.locator('#open-menu').tap();
    await page.locator('#menu-select').tap();
    await expect(body).toHaveAttribute('data-screen', 'select');
    await page.waitForTimeout(400);
    await page.touchscreen.tap(40, 40);
    await expect(body).toHaveAttribute('data-screen', 'menu');

    // 外を押した直後の 300ms は、二度押しの 2 回目とみなす
    await page.waitForTimeout(400);
    await page.locator('#menu-select').tap();
    await expect(body).toHaveAttribute('data-screen', 'select');
    await page.waitForTimeout(400);
    await touch('Start', [1, 40, 40]);
    await touch('Move', [1, 40, 120]);
    await touch('End');
    await page.waitForTimeout(500);
    await expect(body).toHaveAttribute('data-screen', 'select');
  });

  test('closes only the list of hours which a slow press has opened', async ({ page, touch: _ }) => {
    await start(page);
    const body = page.locator('body');
    await page.locator('#open-menu').tap();
    await page.locator('#menu-sleep').tap();
    await expect(body).toHaveAttribute('data-screen', 'bed');
    await page.waitForTimeout(400);
    const list = (await page.locator('#sleep-hours').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const point = { x: list.x + list.width / 2, y: list.y + list.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await page.waitForTimeout(250);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(600);
    await page.touchscreen.tap(8, 8);
    await page.waitForTimeout(500);
    await expect(body).toHaveAttribute('data-screen', 'bed');
    await page.touchscreen.tap(8, 8);
    await expect(body).toHaveAttribute('data-screen', 'menu');
  });

  test('leaves room above the settings to press outside of them', async ({ page, touch: _ }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await start(page);
    await page.locator('#open-menu').tap();
    await page.locator('#menu-settings').tap();
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'settings');
    await page.waitForTimeout(400);
    await page.touchscreen.tap(page.viewportSize()!.width / 2, 14);
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu', { timeout: 5000 });
  });

  test('starts by touch without asking for the pointer lock', async ({ page, touch: _ }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userActivation', { value: { isActive: true } });
      Element.prototype.requestPointerLock = () => Promise.reject(new DOMException('refused', 'NotSupportedError'));
    });
    await start(page);
  });

  test.describe('with a mouse as well', () => {
    test.use({ isMobile: false });

    test('can drag with a finger after starting with the mouse', async ({ page, touch }) => {
      await page.goto('./?debug');
      await page.locator('#start').click();
      await expect(async () => {
        // 混んでいて開始のクリックの処理が遅れると、固定せずに始まる
        if (await page.evaluate(() => !document.pointerLockElement)) await page.mouse.click(320, 60);
        expect(await page.evaluate(() => document.pointerLockElement !== null)).toBe(true);
      }).toPass({ timeout: 30_000 });
      // 最初のタッチはロックの解除に使う
      await touch('Start', [1, 200, 200]);
      await touch('End');
      await expect.poll(() => page.evaluate(() => document.pointerLockElement)).toBeNull();
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing');
      await touch('Start', [1, 200, 200]);
      await touch('Move', [1, 320, 200]);
      await touch('End');
      await expect.poll(async () => (await state(page)).targetYaw).toBeGreaterThan(0.3);
    });
  });

  test('goes full screen from the button', async ({ page, touch: _ }) => {
    await start(page);
    await page.evaluate(() => {
      const root = document.documentElement;
      const request = root.requestFullscreen.bind(root);
      root.requestFullscreen = () => {
        root.dataset.requests = String(Number(root.dataset.requests ?? 0) + 1);
        return request();
      };
    });
    await page.getByRole('button', { name: '全画面' }).tap();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
    // タップに続く click が来るとしたら、この間に届く
    await page.waitForTimeout(500);
    await expect(page.locator('html')).toHaveAttribute('data-requests', '1');
  });

  test('presses a button with a pen which also sends touch events', async ({ page, touch: _ }) => {
    await start(page);
    // iPad の Apple Pencil は pointerType が pen で、TouchEvent も出す。CDP では送れないので合成する
    await page.locator('#open-menu').evaluate((button) => {
      const box = button.getBoundingClientRect();
      const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
      const touch = new Touch({ identifier: 1, target: button, ...at });
      button.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'pen', pointerId: 9, ...at }));
      button.dispatchEvent(new TouchEvent('touchstart', { cancelable: true, changedTouches: [touch] }));
      button.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'pen', pointerId: 9, ...at }));
      button.dispatchEvent(new TouchEvent('touchend', { cancelable: true, changedTouches: [touch] }));
    });
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('presses a button when another finger lifts in the same event', async ({ page, touch: _ }) => {
    await start(page);
    await page.locator('#open-menu').evaluate((button) => {
      const canvas = document.getElementById('view')!;
      const box = button.getBoundingClientRect();
      const other = new Touch({ identifier: 1, target: canvas, clientX: 180, clientY: 300 });
      const own = new Touch({ identifier: 2, target: button, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 });
      button.dispatchEvent(new TouchEvent('touchend', { cancelable: true, changedTouches: [other, own] }));
    });
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('releases a lock which is granted after a finger has already touched', async ({ page, touch }) => {
    await page.addInitScript(() => {
      const request = Element.prototype.requestPointerLock;
      Element.prototype.requestPointerLock = function (...args) {
        return new Promise((done) => setTimeout(done, 500)).then(() => request.apply(this, args));
      };
    });
    await page.goto('./?debug');
    await page.mouse.move(10, 10);
    await expect(page.locator('body')).toHaveAttribute('data-input', 'desktop');
    await page.locator('#start').click();
    await touch('Start', [1, 200, 200]);
    await touch('End');
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing');
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => document.pointerLockElement)).toBeNull();
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing');
  });

  test('has no full screen button on an iPad', async ({ page, touch: _ }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPad)' }));
    await start(page);
    await expect(page.locator('#open-menu')).toBeVisible();
    await expect(page.locator('#fullscreen')).toHaveCount(0);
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
    await expect(page.locator('#hud')).toContainText('W / S');
    await touch('Start', [1, 200, 200]);
    await touch('End');
    await expect(page.locator('#rise')).toBeVisible();
  });
});
