import { expect, test, type Page } from '@playwright/test';

type Whales = { world: { whale: { position: { y: number } } } };

const body = (page: Page) => page.locator('body');
const altitude = (page: Page) => page.evaluate(() => (window as unknown as { whales: Whales }).whales.world.whale.position.y);
const sea = (page: Page) => page.locator('#select [data-start-place="sea"]');

test.use({ viewport: { width: 320, height: 568 } });

test('海の中を選ぶと、その場で海の中へ移り、次に開いたときも海の中から始まる', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.addInitScript(() => Object.assign(Element.prototype, { requestPointerLock: undefined }));
  await page.goto('./?debug');
  await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
  expect(await altitude(page)).toBeGreaterThan(100);

  await page.locator('#title-select').click();
  await expect(sea(page)).toHaveAttribute('aria-pressed', 'false');
  await sea(page).focus();
  await page.keyboard.press('Enter');
  await expect(sea(page)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#select-back').click();
  await expect.poll(() => altitude(page)).toBeLessThan(-6);

  await page.reload();
  await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
  await page.locator('#start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'playing');
  expect(await altitude(page)).toBeLessThan(-6);
  expect(errors).toEqual([]);
});

test('タイトルで場所を切り替えると、すぐに移る', async ({ page }) => {
  await page.goto('./?debug');
  await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
  const place = (name: string) => page.locator(`#title [data-start-place="${name}"]`);
  await expect(place('sky')).toHaveAttribute('aria-pressed', 'true');
  await place('sea').click();
  await expect(place('sea')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => altitude(page)).toBeLessThan(-6);
  await place('sky').click();
  await expect.poll(() => altitude(page)).toBeGreaterThan(100);
});

test('潜ってからタイトルへ戻ると「海の中」が選ばれていて、「空」を押すと空へ移る', async ({ page }) => {
  await page.addInitScript(() => Object.assign(Element.prototype, { requestPointerLock: undefined }));
  await page.goto('./?debug');
  await page.locator('#start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'playing');
  await page.evaluate(() => ((window as unknown as { whales: Whales }).whales.world.whale.position.y = -14));
  await page.locator('#open-menu').click();
  await page.locator('#to-title').click();
  const sky = page.locator('#title [data-start-place="sky"]');
  await expect(sky).toHaveAttribute('aria-pressed', 'false');
  await sky.click();
  await expect.poll(() => altitude(page)).toBeGreaterThan(100);
});

test('タイトルの後ろで海へ潜っていても、選択中の「空」を押すと空へ移る', async ({ page }) => {
  await page.goto('./?debug');
  await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
  await page.evaluate(() => ((window as unknown as { whales: Whales }).whales.world.whale.position.y = -14));
  await page.locator('#title [data-start-place="sky"]').click();
  await expect.poll(() => altitude(page), { timeout: 5000 }).toBeGreaterThan(100);
});

test('共有リンクの場所を示し、変えるとリンクの景色から離れる', async ({ page }) => {
  await page.goto('./?debug&s=1.5.-6000.-14.-6000.0.720.0.orca.7');
  await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
  const sky = page.locator('#title [data-start-place="sky"]');
  await expect(sky).toHaveAttribute('aria-pressed', 'false');
  await sky.click();
  await expect.poll(() => altitude(page)).toBeGreaterThan(100);
  expect(new URL(page.url()).searchParams.has('s')).toBe(false);
});

test('320x568 でも、スクロールせずにタイトルのボタンが押せる', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('whales.language', 'en'));
  await page.goto('./?debug');
  await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
  for (const button of await page.locator('#title button').all()) await expect(button).toBeInViewport({ ratio: 1 });
});

for (const { width, height } of [
  { width: 360, height: 640 },
  { width: 667, height: 375 },
]) {
  test(`${width}x${height} では、スクロールせずにタイトルのボタン、場所、「もどる」が押せる`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => localStorage.setItem('whales.language', 'en'));
    await page.goto('./?debug');
    await expect(body(page)).toHaveAttribute('data-terrain', /chunks/);
    for (const button of await page.locator('#title button').all()) await expect(button).toBeInViewport({ ratio: 1 });
    await page.locator('#title-select').click();
    await expect(page.locator('#whale-individual')).not.toHaveText('');
    await expect(sea(page)).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#select-back')).toBeInViewport({ ratio: 1 });
  });
}
