import { expect, test, type Page } from '@playwright/test';

async function loadsTerrain(page: Page, query: string) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(`./${query}`);
  await expect(page.locator('body')).toHaveAttribute('data-terrain', /"chunks":\d+/);
  await page.locator('#start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'playing');
  await page.waitForTimeout(1000);
  expect(errors).toEqual([]);
}

for (const [style, name] of ['picture book', 'low poly', 'watercolor', 'realistic'].entries()) {
  test(`draws the terrain and the sea in the ${name} style`, async ({ page }) => {
    await loadsTerrain(page, `?style=${style}`);
  });
}

test('loads the terrain on a GPU with only 256 texture array layers', async ({ page }) => {
  await page.addInitScript(() => {
    const original = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (name) {
      return name === this.MAX_ARRAY_TEXTURE_LAYERS ? 256 : original.call(this, name);
    };
  });
  await loadsTerrain(page, '');
});

test('tells the player when the terrain worker fails', async ({ page }) => {
  await page.route('**/terrainWorker*', (route) => route.fulfill({ contentType: 'text/javascript', body: 'throw new Error("broken")' }));
  await page.goto('./');
  await expect(page.locator('#status')).toContainText('terrain');
});

test('uploads every terrain layer again when the context comes back while chunks are arriving', async ({ page }) => {
  await page.addInitScript(() => {
    const state = window as unknown as { depths: number[]; lost?: boolean };
    state.depths = [];
    const upload = WebGL2RenderingContext.prototype.texSubImage3D as (...args: unknown[]) => void;
    Object.assign(WebGL2RenderingContext.prototype, {
      texSubImage3D(this: WebGL2RenderingContext, ...args: unknown[]) {
        if (state.lost) state.depths.push(args[7] as number);
        upload.apply(this, args);
        // 最初の層の転送の直後、まだ Worker が結果を送ってくる間に失って戻す
        if (state.lost) return;
        state.lost = true;
        const extension = this.getExtension('WEBGL_lose_context')!;
        extension.loseContext();
        setTimeout(() => extension.restoreContext(), 60);
      },
    });
  });
  await page.goto('./');
  await expect(page.locator('body')).toHaveAttribute('data-terrain', /"chunks":\d+/);
  await expect.poll(() => page.evaluate(() => Math.max(0, ...(window as unknown as { depths: number[] }).depths))).toBe(896);
});
