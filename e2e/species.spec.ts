import { expect, test } from '@playwright/test';

for (const species of ['blue', 'humpback', 'sperm', 'orca', 'narwhal']) {
  test(`draws the ${species} without errors`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto(`./?species=${species}`);
    await expect(page.locator('body')).toHaveAttribute('data-mesh-milliseconds', /\d+/);
    // メッシュが届いた後のフレームでシェーダーがコンパイルされる
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    expect(errors).toEqual([]);
  });
}
