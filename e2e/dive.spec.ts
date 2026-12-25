import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 320, height: 180 } });
test.setTimeout(240_000);
const SLOW = { timeout: 180_000 };

type Whales = { world: { whale: { position: { y: number }; pitch: number; targetPitch: number; speed: number; leap: unknown } } };

test('dives into the sea, leaps out of it and falls back', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  // 既定の開始位置は深い海の上
  await page.goto('./?debug&at=-3000,15,15000&pitch=-0.8&herd=1');
  await expect(page.locator('body')).toHaveAttribute('data-terrain', /chunks/);
  const y = () => page.evaluate(() => (window as unknown as { whales: Whales }).whales.world.whale.position.y);
  await expect.poll(y, SLOW).toBeLessThan(-8);

  await page.evaluate(() => {
    const { whale } = (window as unknown as { whales: Whales }).whales.world;
    Object.assign(whale, { pitch: 0.85, targetPitch: 0.85, speed: 26 });
  });
  await expect.poll(y, { ...SLOW, intervals: [100] }).toBeGreaterThan(3);
  await expect.poll(y, SLOW).toBeLessThan(0);
  expect(errors).toEqual([]);
});
