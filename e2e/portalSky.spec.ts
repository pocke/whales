import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

test('paints the sky of the next style through the rift with a logarithmic depth buffer', async ({ page }) => {
  const output = await build({
    configFile: false,
    logLevel: 'error',
    define: { 'import.meta.url': 'document.baseURI' },
    build: {
      write: false,
      lib: { entry: fileURLToPath(new URL('./portalSky.entry.ts', import.meta.url)), formats: ['iife'], name: 'portalSky' },
    },
  });
  const [{ output: chunks }] = output as { output: { code: string }[] }[];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/blank', (route) => route.fulfill({ contentType: 'text/html', body: '<body></body>' }));
  await page.goto('./blank');
  await page.addScriptTag({ content: chunks[0].code });
  await expect(page.locator('body')).toHaveAttribute('data-painted', /\[/);
  expect(errors).toEqual([]);
  const results = JSON.parse((await page.locator('body').getAttribute('data-painted'))!) as { opened: number; missed: number }[];
  for (const result of results) {
    expect(result.opened, JSON.stringify(results)).toBeGreaterThan(1000);
    // 画面の半分を超えるのは、窓の外まで塗っているとき
    expect(result.opened, JSON.stringify(results)).toBeLessThan((320 * 180) / 2);
    expect(result.missed, JSON.stringify(results)).toBe(0);
  }
});
