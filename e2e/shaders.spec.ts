import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { markShaderSites, otherMaterials, shaderSites } from './shaderSites';

// 画面を泳いでも出会わない材質があるので、描画の部品を直接まとめて読み込む
for (const depth of ['reversed', 'logarithmic']) {
  test(`compiles every shader of every style with a ${depth} depth buffer`, async ({ page }) => {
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
      plugins: [{ name: 'shader-sites', enforce: 'pre', transform: (code, id) => markShaderSites(code, id).code }],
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
    await page.addScriptTag({
      content: `var shadersMade = [];
        var __shaderAt = (site, make) => (parameters) => {
          const material = make(parameters);
          shadersMade.push([site, material]);
          return material;
        };`,
    });
    await page.addScriptTag({ content: chunks[0].code });
    await expect(page.locator('body')).toHaveAttribute('data-sites', /\[/);
    expect(errors).toEqual([]);
    // 呼ばれなかった場所があれば、shaders.entry.ts にその描画の部品を足す
    const compiled = JSON.parse((await page.locator('body').getAttribute('data-sites'))!) as string[];
    expect(shaderSites().filter((site) => !compiled.includes(site))).toEqual([]);
    expect(otherMaterials()).toEqual([]);
  });
}
