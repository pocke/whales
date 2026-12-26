import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { DICTIONARY, type MessageKey } from './src/i18n/dictionary.ts';

const INLINE = /<script data-inline="([^"]+)"><\/script>/;

/** 別のファイルのままだと、取りに行く往復のぶん文言が遅れるので、ページの中に書く */
function inlineTitleTexts(): Plugin {
  return {
    name: 'inline-title-texts',
    async transformIndexHtml(html) {
      const found = html.match(INLINE);
      if (!found) throw new Error('index.html has no script to inline');
      const [tag, entry] = found;
      const above = html.slice(0, html.indexOf(tag));
      const keys = ['pageTitle', ...[...above.matchAll(/data-i18n="(\w+)"/g)].map(([, key]) => key)] as MessageKey[];
      const texts = Object.fromEntries(
        Object.entries(DICTIONARY).map(([language, text]) => [language, Object.fromEntries(keys.map((key) => [key, text[key]]))]),
      );
      const output = await build({
        configFile: false,
        logLevel: 'error',
        define: { TITLE_TEXTS: JSON.stringify(texts) },
        build: {
          write: false,
          lib: { entry: fileURLToPath(new URL(entry, import.meta.url)), formats: ['iife'], name: 'titleTexts' },
        },
      });
      const [{ output: chunks }] = output as { output: { code: string }[] }[];
      return html.replace(tag, () => `<script>${chunks[0].code.trim().replace(/<(?=[!/])/g, '<\\')}</script>`);
    },
  };
}

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  plugins: [inlineTitleTexts()],
  test: {
    include: ['src/**/*.test.ts'],
    // 長く泳がせるテストは普段 2〜3 秒かかり、画面テストと同時に走らせると既定の 5 秒を超える
    testTimeout: 30_000,
  },
});
