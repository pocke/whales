import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

test('draws every pass of the realistic clouds before the first composite has allocated their buffers', async ({ page }) => {
  const output = await build({
    configFile: false,
    logLevel: 'error',
    define: { 'import.meta.url': 'document.baseURI' },
    build: {
      write: false,
      lib: { entry: fileURLToPath(new URL('./warmUp.entry.ts', import.meta.url)), formats: ['iife'], name: 'warmUp' },
    },
  });
  const [{ output: chunks }] = output as { output: { code: string }[] }[];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/blank', (route) => route.fulfill({ contentType: 'text/html', body: '<body></body>' }));
  await page.goto('./blank');
  await page.addScriptTag({ content: chunks[0].code });
  await expect(page.locator('body')).toHaveAttribute('data-warm-up', /\[/);
  expect(errors).toEqual([]);
  const results = JSON.parse((await page.locator('body').getAttribute('data-warm-up'))!) as number[];
  expect(results.length).toBeGreaterThan(0);
  // GL の NO_ERROR
  expect(results).toEqual(results.map(() => 0));
});
