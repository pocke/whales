import { defineConfig } from '@playwright/test';

const port = process.env.PORT ?? '4317';
const gpu = Boolean(process.env.GPU);
/** WSL2 では、ウィンドウの出し先が分かる状態で GPU を使うと、シェーダーの検証が失敗する */
const { DISPLAY, WAYLAND_DISPLAY, ...windowless } = process.env;
const url = `http://127.0.0.1:${port}/whales/`;

export default defineConfig({
  testDir: 'e2e',
  // SwiftShader での描画は CPU を使い切るので、並列にすると時間切れになる
  workers: 1,
  fullyParallel: true,
  // 外から強制終了すると配信サーバーが残るので、長すぎるときは Playwright 自身に止めさせる
  globalTimeout: 20 * 60_000,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  use: {
    baseURL: url,
    screenshot: 'only-on-failure',
    // 裂け目の演出のように時間で進むものを、描画の遅さに引きずられずに実時間で進める
    storageState: {
      cookies: [],
      origins: [{ origin: new URL(url).origin, localStorage: [
        { name: 'whales.debug.drawInterval', value: process.env.DRAW_INTERVAL ?? (gpu ? '0' : '2000') },
        { name: 'whales.debug.shaderCheck', value: '1' },
      ] }],
    },
    viewport: { width: 640, height: 360 },
    // 既定の headless_shell は、WSL2 では GPU を使えずに CPU で描く
    channel: gpu ? 'chromium' : undefined,
    launchOptions: {
      env: gpu ? windowless : undefined,
      args: [
        ...(gpu
          ? ['--use-gl=angle', '--use-angle=gl-egl']
          : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']),
        '--ignore-gpu-blocklist',
        // WSL2 の音声出力につなぐと、2 画面目から AudioContext が進まずにエラーになることがある
        '--disable-audio-output',
      ],
    },
  },
  webServer: {
    command: process.env.SKIP_BUILD ? 'node e2e/serve.js' : 'npm run build && node e2e/serve.js',
    url,
    reuseExistingServer: false,
    env: { PORT: port },
  },
});
