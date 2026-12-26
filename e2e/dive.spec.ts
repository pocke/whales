import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 320, height: 180 } });
test.setTimeout(240_000);
const SLOW = { timeout: 180_000 };

type Whales = { world: { whale: { position: { y: number }; yaw: number; pitch: number; targetPitch: number; speed: number; leap: unknown } } };

/** 深い海へ潜ってから、急な角度で海面へ向かわせて跳ねさせる */
async function breach(page: Page, begin: () => Promise<void> = async () => {}) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  // 既定の開始位置は深い海の上
  await page.goto('./?debug&at=-3000,15,15000&pitch=-0.8&herd=1');
  await expect(page.locator('body')).toHaveAttribute('data-terrain', /chunks/);
  await begin();
  const y = () => page.evaluate(() => (window as unknown as { whales: Whales }).whales.world.whale.position.y);
  await expect.poll(y, SLOW).toBeLessThan(-8);

  await page.evaluate(() => {
    const { whale } = (window as unknown as { whales: Whales }).whales.world;
    Object.assign(whale, { pitch: 0.85, targetPitch: 0.85, speed: 26 });
  });
  return { errors, y };
}

const whaleOf = (page: Page) =>
  page.evaluate(() => {
    const { position, yaw, leap } = (window as unknown as { whales: Whales }).whales.world.whale;
    return { y: position.y, yaw, leaping: leap !== null };
  });

test('leaps out of the sea and falls back once the aim is levelled', async ({ page }) => {
  const { errors, y } = await breach(page);
  await page.waitForFunction(() => {
    const { whale } = (window as unknown as { whales: Whales }).whales.world;
    if (!whale.leap) return false;
    whale.targetPitch = 0;
    return true;
  });
  await expect.poll(y, { ...SLOW, intervals: [100] }).toBeGreaterThan(3);
  await expect.poll(y, SLOW).toBeLessThan(0);
  expect(errors).toEqual([]);
});

test('flies on while the aim stays up, and turns with the keys during the leap', async ({ page }) => {
  await page.addInitScript(() => Object.assign(Element.prototype, { requestPointerLock: undefined }));
  const { errors } = await breach(page, async () => {
    await page.click('#start');
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing');
  });
  await expect.poll(async () => (await whaleOf(page)).leaping, { ...SLOW, intervals: [50] }).toBe(true);
  const { yaw } = await whaleOf(page);
  await page.keyboard.down('d');
  await expect.poll(async () => (await whaleOf(page)).yaw - yaw, { ...SLOW, intervals: [50] }).toBeGreaterThan(0.05);
  await page.keyboard.up('d');
  await expect.poll(async () => (await whaleOf(page)).leaping, SLOW).toBe(false);
  await expect.poll(async () => (await whaleOf(page)).y, SLOW).toBeGreaterThan(60);
  expect(errors).toEqual([]);
});
