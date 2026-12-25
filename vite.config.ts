import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  test: {
    include: ['src/**/*.test.ts'],
    // 長く泳がせるテストは普段 2〜3 秒かかり、画面テストと同時に走らせると既定の 5 秒を超える
    testTimeout: 30_000,
  },
});
