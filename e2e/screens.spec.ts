import { expect, test as base, type Page } from '@playwright/test';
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

const body = (page: Page) => page.locator('body');
const shown = (page: Page, name: string) => expect(body(page)).toHaveAttribute('data-screen', name);
const whale = (page: Page, pattern: RegExp) => expect(body(page)).toHaveAttribute('data-whale', pattern);
const pick = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();

/** メッシュを作る worker の返事を遅らせる */
const delayMeshes = (page: Page, milliseconds: number) =>
  page.addInitScript((delay) => {
    const Original = Worker;
    window.Worker = class extends Original {
      #delay: number;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.#delay = String(url).includes('meshWorker') ? delay : 0;
      }
      set onmessage(listener: (event: MessageEvent) => void) {
        super.onmessage = (event) => (this.#delay ? setTimeout(() => listener(event), this.#delay) : listener(event));
      }
    };
  }, milliseconds);

async function open(page: Page, url = './') {
  await page.goto(url);
  await expect(page.locator('#start')).toBeEnabled();
}

test('moves the time which the rain and the waves follow behind the selection', async ({ page }) => {
  await open(page, './?debug&weather=rain');
  await page.locator('#title-select').click();
  await shown(page, 'select');
  const time = () => page.evaluate(() => (window as unknown as { whales: { world: World } }).whales.world.time);
  const before = await time();
  await expect.poll(time).toBeGreaterThan(before + 1);
});

test('chooses a whale from the title, and remembers it', async ({ page }) => {
  await open(page);
  await page.locator('#title-select').click();
  await shown(page, 'select');
  await expect(page.getByRole('button', { name: 'ザトウクジラ' })).toBeFocused();
  await pick(page, 'シャチ');
  await whale(page, /^orca /);
  await expect(page.getByRole('button', { name: 'シャチ' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#whale-about')).toContainText('背びれ');
  const before = await page.locator('#whale-individual').textContent();
  await pick(page, '別の個体');
  await expect(page.locator('#whale-individual')).toContainText('No.2');
  await expect(page.locator('#whale-individual')).not.toHaveText(before!);
  await page.keyboard.press('Escape');
  await shown(page, 'title');
  await expect(page.locator('#title-select')).toBeFocused();

  await page.reload();
  await whale(page, /^orca /);
  await page.locator('#title-select').click();
  await expect(page.locator('#whale-individual')).toContainText('No.2');
});

test('shows the last whale when buttons are pressed in a row', async ({ page }) => {
  await open(page);
  await page.locator('#title-select').click();
  for (const name of ['シロナガスクジラ', 'マッコウクジラ', 'シャチ', 'イッカク']) await pick(page, name);
  await whale(page, /^narwhal /);
  await expect(page.locator('#select-status')).toHaveText('');
  await expect(page.locator('#whale-name')).toHaveText('イッカク');
});

test('prefers the species and the seed in the URL', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('whales.whale', '{"species":"orca","seed":5}'));
  await open(page, './?species=blue');
  await whale(page, /^blue /);
  await page.locator('#title-select').click();
  await expect(page.locator('#whale-individual')).toContainText('No.5');
});

test('swaps the whales on the selection, and leaves none behind when closed in the middle', async ({ page }) => {
  await open(page, './?debug');
  const swimmers = () => page.evaluate(() => (window as unknown as { whales: { swimmers(): number } }).whales.swimmers());
  await page.locator('#title-select').click();
  expect(await swimmers()).toBe(1);
  await pick(page, 'イッカク');
  await expect.poll(swimmers, { intervals: [100] }).toBe(2);
  await expect.poll(swimmers, { intervals: [100] }).toBe(1);
  await pick(page, 'シャチ');
  await expect.poll(swimmers, { intervals: [100] }).toBe(2);
  await page.locator('#select-back').click();
  await shown(page, 'title');
  await page.locator('#title-select').click();
  expect(await swimmers()).toBe(1);
  await whale(page, /^orca /);
});

test('changes only the whale when chosen from the menu', async ({ page }) => {
  await open(page, './?debug');
  await page.locator('#start').click();
  await shown(page, 'playing');
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await shown(page, 'menu');
  const position = () =>
    page.evaluate(() => (window as unknown as { whales: { world: World } }).whales.world.whale.position);
  const before = await position();
  await page.locator('#menu-select').click();
  await pick(page, 'イッカク');
  await whale(page, /^narwhal /);
  await page.locator('#select-back').click();
  await shown(page, 'menu');
  await expect(page.locator('#menu-select')).toBeFocused();
  expect(await position()).toEqual(before);
});

test('closes the menu by pressing outside of its panel', async ({ page }) => {
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  await page.keyboard.press('Escape');
  await shown(page, 'menu');
  await page.waitForTimeout(400);

  await page.locator('#menu-heading').click();
  await shown(page, 'menu');

  const heading = (await page.locator('#menu-heading').boundingBox())!;
  await page.mouse.move(heading.x + 5, heading.y + 5);
  await page.mouse.down();
  await page.mouse.move(8, 8);
  await page.mouse.up();
  await shown(page, 'menu');

  await page.mouse.click(8, 8);
  await shown(page, 'playing');
});

for (const [name, opener, inside] of [
  ['settings', '#menu-settings', '#settings-heading'],
  ['select', '#menu-select', '#select-heading'],
  ['bed', '#menu-sleep', '#bed-heading'],
]) {
  test(`goes back from ${name} to the menu by pressing outside of its panel`, async ({ page }) => {
    await open(page);
    await page.locator('#start').click();
    await shown(page, 'playing');
    await page.keyboard.press('Escape');
    await shown(page, 'menu');
    await page.locator(opener).click();
    await shown(page, name);
    await page.waitForTimeout(400);

    const heading = (await page.locator(inside).boundingBox())!;
    await page.mouse.click(heading.x + 5, heading.y + 5);
    await page.mouse.move(heading.x + 5, heading.y + 5);
    await page.mouse.down();
    await page.mouse.move(8, 8);
    await page.mouse.up();
    await page.mouse.move(8, 8);
    await page.mouse.down();
    await page.mouse.move(8, 120);
    await page.mouse.up();
    await page.waitForTimeout(200);
    await shown(page, name);

    await page.mouse.click(8, 8);
    await shown(page, 'menu');
    await page.waitForTimeout(400);
    await page.mouse.click(8, 8);
    await shown(page, 'playing');
  });
}

test('keeps the screen opened from the menu when its button is pressed twice', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.locator('#menu-select').dblclick();
  await page.waitForTimeout(500);
  await shown(page, 'select');
});

test('keeps the screen when its button is pressed twice while the page is stuck', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.evaluate(() =>
    document.getElementById('menu-select')!.addEventListener('click', () =>
      requestAnimationFrame((start) => {
        while (performance.now() - start < 700);
      }),
    ),
  );
  const button = (await page.locator('#menu-select').boundingBox())!;
  await page.mouse.click(button.x + 20, button.y + 10, { clickCount: 2, delay: 60 });
  await page.waitForTimeout(500);
  await shown(page, 'select');
});

test('does not press what appears under the second press outside of a panel', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  await page.keyboard.press('Escape');
  await shown(page, 'menu');
  const button = (await page.locator('#to-title').boundingBox())!;
  await page.locator('#menu-select').click();
  await shown(page, 'select');
  await page.waitForTimeout(400);
  await page.mouse.dblclick(button.x + 10, button.y + button.height / 2);
  await page.waitForTimeout(500);
  await shown(page, 'menu');
  await page.locator('#to-title').click();
  await shown(page, 'title');
});

test('closes only the open list of hours, then the screen, by pressing outside', async ({ page }) => {
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  await page.keyboard.press('KeyN');
  await shown(page, 'bed');
  await page.waitForTimeout(400);
  await page.locator('#sleep-hours').click();
  await page.waitForTimeout(300);
  await page.mouse.click(8, 8);
  await page.waitForTimeout(300);
  await shown(page, 'bed');
  await page.mouse.click(8, 8);
  await shown(page, 'playing');
});

for (const [way, close] of [
  ['Escape', (page: Page) => page.keyboard.press('Escape')],
  ['Enter', (page: Page) => page.keyboard.press('Enter')],
  ['a second press', (page: Page) => page.locator('#sleep-hours').click()],
] as const) {
  test(`closes the bedtime screen by one press outside after the list was closed by ${way}`, async ({ page }) => {
    await open(page);
    await page.locator('#start').click();
    await shown(page, 'playing');
    await page.keyboard.press('KeyN');
    await shown(page, 'bed');
    await page.waitForTimeout(400);
    await page.locator('#sleep-hours').click();
    await page.waitForTimeout(400);
    await close(page);
    await page.waitForTimeout(400);
    await shown(page, 'bed');
    await page.mouse.click(8, 8);
    await shown(page, 'playing');
  });
}

for (const [name, between] of [
  ['even when it is held for long', 150],
  ['even when it has the same time stamp', 0],
] as const) {
  test(`drops the second press outside ${name}`, async ({ page }) => {
    await open(page);
    await page.locator('#start').click();
    await shown(page, 'playing');
    await page.keyboard.press('Escape');
    await shown(page, 'menu');
    await page.locator('#menu-select').click();
    await shown(page, 'select');
    await page.waitForTimeout(400);
    await page.evaluate((between) => {
      const press = (type: string, id: string, timeStamp: number) => {
        const event = new (type === 'click' ? MouseEvent : PointerEvent)(type, { bubbles: true, cancelable: true, detail: 1 });
        Object.defineProperty(event, 'timeStamp', { value: timeStamp });
        document.getElementById(id)!.dispatchEvent(event);
      };
      const now = performance.now();
      press('pointerdown', 'view', now);
      press('click', 'view', now + 50);
      press('pointerdown', 'to-title', now + between);
      press('click', 'to-title', now + between + 750);
    }, between);
    await page.waitForTimeout(300);
    await shown(page, 'menu');
    // pointerdown の無い click を送る支援技術もある
    await page.evaluate(() =>
      document.getElementById('to-title')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })),
    );
    await shown(page, 'title');
  });
}

test('stays in the photo mode when the picture is pressed', async ({ page }) => {
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  await page.keyboard.press('KeyP');
  await shown(page, 'photo');
  await page.waitForTimeout(400);
  await page.mouse.click(8, 300);
  await page.waitForTimeout(300);
  await shown(page, 'photo');
});

test('goes back from the selection to the title by pressing outside of its panel', async ({ page }) => {
  await open(page);
  await page.locator('#title-select').click();
  await shown(page, 'select');
  await page.waitForTimeout(400);
  await page.mouse.click(8, 8);
  await shown(page, 'title');
});

test('closes the menu from outside even when the browser refuses the pointer lock', async ({ page }) => {
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  await page.keyboard.press('Escape');
  await shown(page, 'menu');
  await page.evaluate(() => {
    Element.prototype.requestPointerLock = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  await page.waitForTimeout(400);
  await page.mouse.click(8, 8);
  await shown(page, 'playing');
});

test('keeps the menu open when its button is pressed twice', async ({ page }) => {
  await page.addInitScript(() => Object.assign(Element.prototype, { requestPointerLock: undefined }));
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  const button = (await page.locator('#open-menu').boundingBox())!;
  await page.mouse.dblclick(button.x + button.width / 2, button.y + button.height / 2);
  await page.waitForTimeout(500);
  await shown(page, 'menu');
});

test('goes through every screen with the keyboard alone', async ({ page }) => {
  // GPU=1 の Chromium は、キーだけで開いた設定を CDP の Esc で閉じると、その後の Pointer Lock を WrongDocumentError で断る
  if (process.env.GPU) await page.addInitScript(() => Object.assign(Element.prototype, { requestPointerLock: undefined }));
  await open(page);
  const press = (key: string) => page.keyboard.press(key);
  const tabTo = async (selector: string) => {
    for (let i = 0; i < 20; i++) {
      if (await page.locator(selector).evaluate((node) => node === document.activeElement)) return;
      await press('Tab');
    }
    throw new Error(`cannot reach ${selector}`);
  };
  await tabTo('#title-settings');
  await press('Enter');
  await shown(page, 'settings');
  await expect(page.locator('#setting-master')).toBeFocused();
  await press('ArrowLeft');
  await expect(page.locator('#setting-master')).toHaveValue('0.75');
  await press('Escape');
  await shown(page, 'title');
  await expect(page.locator('#title-settings')).toBeFocused();
  await tabTo('#start');
  await press('Enter');
  await shown(page, 'playing');
  await press('Escape');
  await shown(page, 'menu');
  await tabTo('#menu-settings');
  await press('Enter');
  await press('Escape');
  await shown(page, 'menu');
  await expect(page.locator('#menu-settings')).toBeFocused();
  await page.waitForTimeout(400);
  await press('Escape');
  await shown(page, 'playing');
});

test('locks the pointer again by a click after going back to swimming with Escape', async ({ page }) => {
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  const locked = () => page.evaluate(() => document.pointerLockElement !== null);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await shown(page, 'playing');
  await expect(page.locator('#open-menu')).toBeVisible();
  await page.mouse.click(300, 100);
  await expect.poll(locked).toBe(true);
  await expect(page.locator('#open-menu')).toBeHidden();
  await shown(page, 'playing');
});

test('keeps the settings over a reload', async ({ page }) => {
  await open(page);
  await page.locator('#title-settings').click();
  await page.locator('#setting-muted').check();
  await page.locator('#setting-mouseSensitivity').fill('2');
  await page.reload();
  await page.locator('#title-settings').click();
  await expect(page.locator('#setting-muted')).toBeChecked();
  await expect(page.locator('#setting-mouseSensitivity')).toHaveValue('2');
});

// ロックしていないマウスの移動でも向きが変わるので、固定せずに量を比べられる
test('applies the mouse sensitivity and the inversion to steering', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userActivation', { value: { isActive: true } });
    Element.prototype.requestPointerLock = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  const turned = async (saved: object) => {
    await page.addInitScript((value) => localStorage.setItem('whales.settings', value), JSON.stringify(saved));
    await open(page, './?debug');
    await page.locator('#start').click();
    await page.locator('#play-unlocked').click();
    await shown(page, 'playing');
    const target = () =>
      page.evaluate(() => {
        const { whale } = (window as unknown as { whales: { world: World } }).whales.world;
        return { yaw: whale.targetYaw, pitch: whale.targetPitch };
      });
    await page.mouse.move(100, 200);
    await page.waitForTimeout(200);
    const before = await target();
    await page.mouse.move(150, 180);
    await page.waitForTimeout(300);
    const after = await target();
    return { yaw: after.yaw - before.yaw, pitch: after.pitch - before.pitch };
  };
  const plain = await turned({});
  const tuned = await turned({ mouseSensitivity: 2, invertY: true });
  expect(plain.yaw).not.toBe(0);
  expect(tuned.yaw / plain.yaw).toBeCloseTo(2, 1);
  expect(Math.sign(tuned.pitch)).toBe(-Math.sign(plain.pitch));
});

test('does not reopen the menu while Escape is held after going back', async ({ page }) => {
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.keyboard.down('Escape');
  await page.keyboard.down('Escape');
  await shown(page, 'playing');
});

test('keeps the focus where the player moved it while the whale is loading', async ({ page }) => {
  await delayMeshes(page, 1500);
  await page.goto('./');
  await page.locator('#title-settings').focus();
  await expect(page.locator('#start')).toBeEnabled();
  await expect(page.locator('#title-settings')).toBeFocused();
});

test('does not move the buttons while a whale is loading', async ({ page }) => {
  await delayMeshes(page, 800);
  await open(page);
  await page.locator('#title-select').click();
  const top = async () => (await page.locator('#next-individual').boundingBox())!.y;
  const before = await top();
  await pick(page, 'シャチ');
  await expect(page.locator('#select-status')).not.toHaveText('');
  expect(await top()).toBe(before);
});

test('shows the loading line without scrolling on a small landscape screen', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 });
  await delayMeshes(page, 1500);
  await open(page);
  await page.locator('#title-select').click();
  await pick(page, 'シャチ');
  await expect(page.locator('#select-status')).not.toHaveText('');
  await expect(page.locator('#select-status')).toBeInViewport({ ratio: 0.99, timeout: 500 });
});

test('stays in the menu when the back button of the selection opened from it is double-clicked', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  await page.keyboard.press('Escape');
  // メニューを開いた直後の 300ms は、外を押しても閉じない
  await page.waitForTimeout(500);
  await page.locator('#menu-select').click();
  await shown(page, 'select');
  const button = (await page.locator('#select-back').boundingBox())!;
  await page.mouse.dblclick(button.x + button.width / 2, button.y + button.height / 2);
  await page.waitForTimeout(500);
  await shown(page, 'menu');
});

test('closes the menu with Escape right after coming back from the settings', async ({ page }) => {
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await page.locator('#menu-settings').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await shown(page, 'playing');
});

test('does not take the pointer from a player who chose to play without the lock', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Element.prototype.requestPointerLock;
    let refused = false;
    const activation = navigator.userActivation;
    Object.defineProperty(navigator, 'userActivation', { value: { get isActive() { return !refused || activation.isActive; } } });
    Element.prototype.requestPointerLock = function (...args) {
      if (refused) return original.apply(this, args);
      refused = true;
      return Promise.reject(new DOMException('denied', 'NotAllowedError'));
    };
  });
  await open(page);
  await page.locator('#start').click();
  await page.locator('#play-unlocked').click();
  await shown(page, 'playing');
  await page.mouse.click(300, 100);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.pointerLockElement)).toBeNull();
});

test('shows the whole human figure in the size chart', async ({ page }) => {
  await open(page);
  await page.locator('#title-select').click();
  const overflow = await page.locator('#size-chart').evaluate((node) => {
    const chart = node as SVGSVGElement;
    const human = (chart.querySelector('path') as SVGPathElement).getBBox();
    const view = chart.viewBox.baseVal;
    return human.y + human.height - (view.y + view.height);
  });
  expect(overflow).toBeLessThanOrEqual(0);
});

test('starts with the defaults when the saved values are broken', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('whales.settings', '{"master":"loud"');
    localStorage.setItem('whales.whale', '{"species":"shark","seed":-4}');
  });
  await open(page);
  await whale(page, /^humpback /);
  await page.locator('#title-settings').click();
  await expect(page.locator('#setting-master')).toHaveValue('0.8');
});

for (const language of ['ja', 'en']) {
  for (const viewport of [
    { width: 360, height: 640 },
    { width: 640, height: 360 },
  ]) {
    test(`reaches every control of every screen at ${viewport.width}x${viewport.height} in ${language}`, async ({ page }) => {
      await page.addInitScript((saved) => localStorage.setItem('whales.language', saved), language);
      await page.setViewportSize(viewport);
      await open(page);
      const reachAll = async (root: string) => {
        for (const control of await page.locator(`${root} :is(button, input):visible`).all()) {
          await control.scrollIntoViewIfNeeded();
          // スクロールした後は、端数の丸めで 1 に届かないことがある
          await expect(control).toBeInViewport({ ratio: 0.98 });
        }
        const overflow = await page.locator(root).evaluate((node) => node.scrollWidth - node.clientWidth);
        expect(overflow).toBe(0);
      };
      await reachAll('#title');
      await page.locator('#title-select').click();
      await reachAll('#select');
      await page.locator('#select-back').click();
      await page.locator('#title-settings').click();
      await reachAll('#settings');
      await page.locator('#settings-back').click();
      await page.locator('#start').click();
      await page.keyboard.press('Escape');
      await reachAll('#menu');
    });
  }
}

test('starts swimming without the lock when the click was handled too late, and locks by the next click', async ({ page }) => {
  // メインスレッドが数秒止まると、クリックを処理するときには操作の直後と認められる時間が過ぎている
  await page.addInitScript(() => {
    const request = Element.prototype.requestPointerLock;
    let late = true;
    Object.defineProperty(navigator, 'userActivation', { value: { get isActive() { return !late; } } });
    Element.prototype.requestPointerLock = function () {
      return late ? Promise.reject(new DOMException('A user gesture is required', 'NotAllowedError')) : request.call(this);
    };
    Object.assign(window, { inTime: () => (late = false) });
  });
  await page.goto('./');
  await page.locator('#start').click();
  await shown(page, 'playing');
  await expect(page.locator('#open-menu')).toBeVisible();
  await page.evaluate(() => (window as unknown as { inTime(): void }).inTime());
  await page.locator('#view').click();
  await expect.poll(() => page.evaluate(() => document.pointerLockElement?.id)).toBe('view');
  await shown(page, 'playing');
});

test('shows only the basic controls while swimming, and all of them in the menu', async ({ page }) => {
  await open(page);
  await page.locator('#start').click();
  await shown(page, 'playing');
  await expect(page.locator('#hud .controls dt')).toHaveText(['W / S', 'A / D', 'マウス', 'Space / C', 'Shift', 'E', '1 – 4', 'Esc']);
  await page.keyboard.press('Escape');
  await expect(page.locator('#menu .controls')).toContainText('カメラの距離');
});
