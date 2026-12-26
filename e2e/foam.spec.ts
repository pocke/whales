import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

test('keeps the foam on the water where it is while the camera crosses the surface', async ({ page }) => {
  const output = await build({
    configFile: false,
    logLevel: 'error',
    define: { 'import.meta.url': 'document.baseURI' },
    build: {
      write: false,
      lib: { entry: fileURLToPath(new URL('./foam.entry.ts', import.meta.url)), formats: ['iife'], name: 'foam' },
    },
  });
  const [{ output: chunks }] = output as { output: { code: string }[] }[];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/blank', (route) => route.fulfill({ contentType: 'text/html', body: '<body></body>' }));
  await page.goto('./blank');
  await page.addScriptTag({ content: chunks[0].code });
  await expect(page.locator('body')).toHaveAttribute('data-foam', /\[/);
  expect(errors).toEqual([]);
  const results = JSON.parse((await page.locator('body').getAttribute('data-foam'))!) as { painted: number; moved: number }[];
  for (const result of results) {
    expect(result.painted, JSON.stringify(result)).toBeGreaterThan(500);
    expect(result.moved, JSON.stringify(result)).toBeLessThan(result.painted * 0.05);
  }
});
