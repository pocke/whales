import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// ゲームの画面から選べない画風があるので、描画の部品を直接まとめて読み込む
for (const depth of ['reversed', 'logarithmic']) {
  test(`compiles the whale, spout, ring, mote and underwater shaders of every style with a ${depth} depth buffer`, async ({ page }) => {
    if (depth === 'logarithmic') {
      await page.addInitScript(`{
        const prototype = WebGL2RenderingContext.prototype;
        const original = prototype.getExtension;
        prototype.getExtension = function (name) {
          return name === 'EXT_clip_control' ? null : original.call(this, name);
        };
      }`);
    }
    const output = await build({
      configFile: false,
      logLevel: 'error',
      define: { 'import.meta.url': 'document.baseURI' },
      build: {
        write: false,
        lib: { entry: fileURLToPath(new URL('./shaders.entry.ts', import.meta.url)), formats: ['iife'], name: 'shaders' },
      },
    });
    const [{ output: chunks }] = output as { output: { code: string }[] }[];
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    // setContent では addInitScript が走らないので、ページを移動してから読み込む
    await page.route('**/blank', (route) => route.fulfill({ contentType: 'text/html', body: '<body></body>' }));
    await page.goto('./blank');
    await page.addScriptTag({ content: chunks[0].code });
    await expect(page.locator('body')).toHaveAttribute('data-compiled', '80');
    expect(errors).toEqual([]);
  });
}
