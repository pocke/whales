import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// ゲームの画面から選べない画風があるので、描画の部品を直接まとめて読み込む
test('compiles the whale and spout shaders of every style and species', async ({ page }) => {
  const output = await build({
    configFile: false,
    logLevel: 'error',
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
  await page.setContent('<body></body>');
  await page.addScriptTag({ content: chunks[0].code });
  await expect(page.locator('body')).toHaveAttribute('data-compiled', '32');
  expect(errors).toEqual([]);
});
