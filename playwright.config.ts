import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  // SwiftShader での描画は CPU を使い切るので、並列にすると時間切れになる
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 30_000 },
  use: {
    baseURL: 'http://127.0.0.1:4317/whales/',
    viewport: { width: 640, height: 360 },
    launchOptions: { args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] },
  },
  webServer: {
    command: 'npm run build && node e2e/serve.js',
    url: 'http://127.0.0.1:4317/whales/',
    reuseExistingServer: false,
  },
});
