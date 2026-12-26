import { expect, test, type Browser, type Page } from '@playwright/test';
import { fakeVoice } from './voice';

/**
 * Phones and tablets, held either way: words stay where they are, touches are
 * forgiving, and nothing is lost when the app is interrupted or the voice fails.
 */

async function device(browser: Browser, width: number, height: number, state: Record<string, unknown> = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, screen: { width, height }, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.addInitScript(() => {
    // Not every browser used for testing admits to a touch screen here.
    if (navigator.maxTouchPoints === 0) Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    // The screen is as big as the window, as on a device where the app fills it. Playwright's Firefox forgets the
    // size it was given on a page that is cut off from others, as this app is, and reports the computer's own.
    Object.defineProperty(screen, 'width', { get: () => window.innerWidth, configurable: true });
    Object.defineProperty(screen, 'height', { get: () => window.innerHeight, configurable: true });
  });
  await fakeVoice(page);
  await page.addInitScript((saved) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('voice-before-words:settings', JSON.stringify({ state: { onboarded: true, ...saved }, version: 1 }));
  }, state);
  await page.goto('/');
  await expect(page.locator('.board .tile').first()).toBeVisible();
  return page;
}

const tile = (page: Page, name: string) => page.locator('.board').getByRole('button', { name, exact: true });
const message = (page: Page) => page.locator('.strip .chip');

/** Which place on the page each word showing has: "want" is the second, and so on. */
const places = (page: Page) =>
  page.locator('.board .tile').evaluateAll((tiles) => Object.fromEntries(tiles.flatMap((node, index) => (node.classList.contains('empty') ? [] : [[node.getAttribute('data-access') ?? '', index]]))));
const grid = (page: Page) => page.locator('.talk').evaluate((node) => ['--cols', '--rows'].map((name) => getComputedStyle(node).getPropertyValue(name).trim()).join('x'));

for (const [name, short, long] of [['small tablet', 600, 960], ['iPad', 820, 1180]] as const) {
  test(`${name}: every word keeps its place when the screen is turned`, async ({ browser }) => {
    const page = await device(browser, short, long);
    const upright = { grid: await grid(page), places: await places(page) };
    await expect(page.locator('.talk')).toHaveAttribute('data-layout', 'stacked');
    await page.setViewportSize({ width: long, height: short });
    await expect(page.locator('.talk')).toHaveAttribute('data-layout', 'side');
    expect({ grid: await grid(page), places: await places(page) }).toEqual(upright);
    // On its side, the message is beside the board and nothing is cut off.
    const strip = (await page.locator('.strip').boundingBox())!;
    const board = (await page.locator('.board').boundingBox())!;
    expect(strip.x + strip.width).toBeLessThanOrEqual(board.x);
    expect(board.y + board.height).toBeLessThan(short);
    expect(board.height).toBeGreaterThan(short * 0.6);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.context().close();
  });
}

test('words stay put when one is hidden and when a sentence is long', async ({ browser }) => {
  const page = await device(browser, 820, 1180);
  const before = await places(page);
  for (const word of ['I', 'want', 'you', 'to', 'help', 'not', 'like', 'it', 'drink', 'the', 'and']) await tile(page, word).click();
  await expect(message(page)).toHaveCount(11);
  expect(await places(page)).toEqual(before);
  await page.evaluate(() => {
    const key = 'voice-before-words:settings';
    const saved = JSON.parse(localStorage.getItem(key)!);
    saved.state.hiddenWords = ['stop'];
    localStorage.setItem(key, JSON.stringify(saved));
  });
  await page.reload();
  await expect(tile(page, 'help')).toBeVisible();
  const { 'tile:home:stop': _, ...others } = before;
  expect(await places(page)).toEqual(others);
  await page.context().close();
});

test('turning a phone stays with the words that were showing', async ({ browser }) => {
  const page = await device(browser, 393, 852);
  await page.getByRole('button', { name: 'Next page' }).click();
  const first = await page.locator('.board .tile').first().getAttribute('data-access');
  await page.setViewportSize({ width: 852, height: 393 });
  await expect(page.locator('.talk')).toHaveAttribute('data-layout', 'low');
  await expect(page.locator(`[data-access="${first}"]`)).toBeVisible();
  await page.context().close();
});

test('touch: slides, bounces and a resting hand', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium can be given raw touches');
  const page = await device(browser, 820, 1180, { access: { method: 'touch', touchRepeatMs: 300 } });
  const client = await page.context().newCDPSession(page);
  type Finger = { x: number; y: number; id: number };
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: Finger[]) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
  const middle = async (name: string, id: number): Promise<Finger> => {
    const box = (await tile(page, name).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, id };
  };
  const want = await middle('want', 1);

  // A press that slides most of the way across its tile. A browser on its own would throw this away.
  await send('touchStart', [{ ...want, x: want.x - 35 }]);
  for (const step of [-15, 5, 35]) await send('touchMove', [{ ...want, x: want.x + step }]);
  await send('touchEnd', []);
  await expect(message(page)).toHaveText(['want']);

  // A finger that bounces.
  await page.waitForTimeout(400);
  const more = await middle('more', 1);
  for (let i = 0; i < 2; i++) {
    await send('touchStart', [more]);
    await send('touchEnd', []);
    await page.waitForTimeout(60);
  }
  await expect(message(page)).toHaveText(['want', 'more']);

  // Another finger rests on the board the whole time.
  await page.waitForTimeout(400);
  const resting = await middle('here', 1);
  const help = await middle('help', 2);
  await send('touchStart', [resting]);
  await send('touchStart', [resting, help]);
  await send('touchEnd', [help]); // names the finger that lifts
  await expect(message(page)).toHaveText(['want', 'more', 'help']);
  await send('touchEnd', [resting]);

  // Sliding right off is a way out.
  await page.waitForTimeout(400);
  const stop = await middle('stop', 1);
  await send('touchStart', [stop]);
  await expect(tile(page, 'stop')).toHaveAttribute('data-press', 'true');
  await send('touchMove', [{ ...stop, y: stop.y + 260 }]);
  await expect(tile(page, 'stop')).not.toHaveAttribute('data-press', 'true');
  await send('touchEnd', []);
  await page.waitForTimeout(100);
  await expect(message(page)).toHaveText(['want', 'more', 'help']);
  await page.context().close();
});

test('touch: a hold can be required, with a ring that fills', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium can be given raw touches');
  const page = await device(browser, 390, 844);
  await page.evaluate(() => (location.hash = '#/settings/access'));
  const longer = page.getByRole('group', { name: 'Hold time' }).getByRole('button').last();
  for (let i = 0; i < 5; i++) await longer.click();
  await page.evaluate(() => (location.hash = '#/'));
  await tile(page, 'want').tap();
  await page.waitForTimeout(100);
  await expect(message(page)).toHaveCount(0);
  const client = await page.context().newCDPSession(page);
  const box = (await tile(page, 'want').boundingBox())!;
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 20, y: box.y + 20 }] });
  await expect(tile(page, 'want')).toHaveAttribute('data-hover', 'true');
  await page.waitForTimeout(650);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(message(page)).toHaveText(['want']);
  await page.context().close();
});

test('an unfinished message is still there after the app is closed, and a spoken one is not', async ({ browser }) => {
  const page = await device(browser, 390, 844);
  for (const word of ['I', 'need', 'help']) await tile(page, word).tap();
  await expect(message(page)).toHaveText(['I', 'need', 'help']);
  await page.reload();
  await expect(message(page)).toHaveText(['I', 'need', 'help']);
  await page.getByRole('button', { name: 'Say: I need help.' }).tap();
  await expect.poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual(['I need help.']);
  await page.reload();
  await expect(page.getByText('Choose words to say something')).toBeVisible();
  await page.context().close();
});

test('an unfinished message from hours ago is neither brought back nor kept', async ({ browser }) => {
  const page = await device(browser, 390, 844);
  await tile(page, 'help').tap();
  await expect(message(page)).toHaveText(['help']);
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('voice-before-words:talk')!).state.draft);
  expect((await saved()).tokens).toHaveLength(1);
  await page.evaluate(() => {
    const key = 'voice-before-words:talk';
    const data = JSON.parse(localStorage.getItem(key)!);
    data.state.draft.at -= 5 * 60 * 60 * 1000;
    localStorage.setItem(key, JSON.stringify(data));
  });
  await page.reload();
  await expect(page.getByText('Choose words to say something')).toBeVisible();
  expect((await saved()).tokens).toHaveLength(0);
  await page.context().close();
});

test('when the voice fails, the sentence is shown large instead', async ({ browser }) => {
  const page = await device(browser, 390, 844);
  await page.evaluate(() => ((window as unknown as { voiceFails: string }).voiceFails = 'synthesis-failed'));
  for (const word of ['I', 'need', 'help']) await tile(page, word).tap();
  await page.getByRole('button', { name: 'Say: I need help.' }).tap();
  const shown = page.getByRole('dialog', { name: 'Message to show' });
  await expect(shown).toContainText('I need help.');
  await expect(shown.getByRole('alert')).toContainText('The voice did not work');
  await expect(page.locator('.strip')).not.toHaveAttribute('data-spoken', 'true');

  // Once the voice works again, so does the button, and the warning goes.
  await page.evaluate(() => ((window as unknown as { voiceFails?: string }).voiceFails = undefined));
  await shown.getByRole('button', { name: 'Say it' }).tap();
  await expect(shown.getByRole('alert')).toHaveCount(0);
  await shown.getByRole('button', { name: 'Turn round' }).tap();
  await expect(shown.locator('.show-box')).toHaveAttribute('data-turned', 'true');
  await shown.getByRole('button', { name: 'Close' }).tap();
  await expect(shown).toHaveCount(0);
  await page.context().close();
});

test('Back closes what is open, and never reopens settings from the board', async ({ browser }) => {
  const page = await device(browser, 390, 844);
  await page.getByRole('button', { name: 'Menu', exact: true }).tap();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape'); // the same request Android's Back button makes
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const entries = await page.evaluate(() => history.length);
  await page.waitForTimeout(200); // any sooner would count as the finger bouncing on Menu
  for (let round = 0; round < 3; round++) {
    await page.getByRole('button', { name: 'Menu', exact: true }).tap();
    await page.getByRole('button', { name: 'All settings' }).tap();
    await page.getByRole('button', { name: /^Look/ }).tap();
    await expect(page.getByRole('heading', { name: 'Look' })).toBeVisible();
    await page.locator('[data-access="page:back"]').tap();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await page.locator('[data-access="page:back"]').tap();
    await expect(tile(page, 'want')).toBeVisible();
  }
  // Three visits leave no trail of settings pages underneath the board.
  expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(entries + 2);
  await page.context().close();
});

test('iPhone and iPad: told to add the app to the Home Screen before setting it up', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: 'block', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1' });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByTestId('install-apple')).toContainText('Add to Home Screen');
  await expect(page.getByRole('button', { name: /Get started/ })).toBeVisible();
  await context.close();
});

test('without hands: the large message can be opened, and goes away again', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  await fakeVoice(page);
  await page.addInitScript(() => {
    (window as unknown as { voiceFails: string }).voiceFails = 'synthesis-failed';
    localStorage.setItem('voice-before-words:settings', JSON.stringify({ state: { onboarded: true, access: { method: 'dwell', dwellMs: 500 } }, version: 1 }));
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Tap anywhere to start' }).click();
  const rest = async (selector: string) => {
    const box = (await page.locator(selector).first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  };
  await rest('[data-access="tile:home:help"]');
  await expect(message(page)).toHaveText(['help']);
  await rest('.suggestion');
  const shown = page.getByRole('dialog', { name: 'Message to show' });
  await expect(shown).toBeVisible();
  // Only what is on this screen can be chosen, and resting on Close closes it.
  await rest('[data-access="show:close"]');
  await expect(shown).toHaveCount(0);
  await expect(message(page)).toHaveText(['help']);
  await context.close();
});
