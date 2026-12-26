import { existsSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { fakeVoice } from './voice';

/**
 * The natural voices: getting them, using them, and what happens when they
 * cannot speak. The model is large and lives on another site, so most of this
 * uses an empty file of the same size, which also shows what a broken voice
 * does. With `NATURAL_MODEL` set to a copy of the real one, as in CI, the real
 * voice is made and checked too.
 */

const MODEL_BYTES = 64_512_352;
const REAL_MODEL = process.env.NATURAL_MODEL ?? '';

const serveModel = (context: BrowserContext, file: { body: Buffer } | { path: string }) =>
  context.route('https://huggingface.co/**', (route) => route.fulfill({ ...file, contentType: 'application/octet-stream', headers: { 'access-control-allow-origin': '*' } }));

async function openVoicePage(page: Page) {
  watch(page);
  await fakeVoice(page);
  await page.addInitScript(() => {
    // Everything sent to the loudspeaker: when, and how loud.
    const w = window as unknown as { heard: { from: number; to: number; peak: number }[] };
    w.heard = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (at = 0) {
      const peak = this.buffer!.getChannelData(0).reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
      w.heard.push({ from: at, to: at + this.buffer!.duration, peak });
      return start.call(this, at);
    };
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('voice-before-words:settings', JSON.stringify({ state: { onboarded: true }, version: 1 }));
  });
  await page.goto('/#/settings/voice');
}

/** What a failure looked like from inside the page. The browsers that fail here are often ones that cannot be run at hand. */
let watched: { page: Page; warnings: string[] } | null = null;
function watch(page: Page) {
  const warnings: string[] = [];
  watched = { page, warnings };
  page.on('console', (message) => ['warning', 'error'].includes(message.type()) && warnings.push(message.text()));
  page.on('pageerror', (error) => warnings.push(String(error)));
}
test.afterEach(async ({}, info) => {
  const seen = watched;
  watched = null;
  if (!seen || info.status === info.expectedStatus) return;
  const { page, warnings } = seen;
  const inside = await page
    .evaluate(async () => {
      const store = await caches.open('natural-voice-v1');
      const context = new AudioContext();
      await Promise.race([context.resume(), new Promise((resolve) => setTimeout(resolve, 1000))]);
      return {
        address: location.href,
        isolated: crossOriginIsolated,
        filesKept: (await store.keys()).length,
        sound: context.state,
        chosen: JSON.parse(localStorage.getItem('voice-before-words:settings') ?? '{}').state?.voice?.voiceUri,
        page: document.body.innerText.replace(/\s+/g, ' ').slice(0, 700),
      };
    })
    .catch((error: unknown) => String(error));
  console.error(`\n[${info.project.name}] ${info.title}\n${JSON.stringify({ inside, warnings }, null, 2)}`);
});

const said = (page: Page) => page.evaluate(() => (window as unknown as { said: string[] }).said);
const heard = (page: Page) => page.evaluate(() => (window as unknown as { heard: { from: number; to: number; peak: number }[] }).heard);
const forget = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { heard: unknown[]; said: unknown[] };
    w.heard = [];
    w.said = [];
  });

test('nothing is fetched from another site until the voices are asked for, and the download can be stopped', async ({ page, context }) => {
  const asked: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith('http://127.0.0.1') && /^https?:/.test(request.url())) asked.push(request.url());
  });
  // A download that never gets anywhere.
  await context.route('https://huggingface.co/**', () => undefined);
  await openVoicePage(page);
  const get = page.getByRole('button', { name: /Download natural voices/ });
  await expect(get).toBeVisible();
  expect(asked).toEqual([]);

  await get.click();
  await expect(page.getByRole('progressbar', { name: 'Downloading natural voices' })).toBeVisible();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toMatch(/^https:\/\/huggingface\.co\/gradium\/phonon-31m-en\/resolve\/[0-9a-f]{40}\/model\.q8\.gguf$/);

  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(get).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a natural voice that will not run never leaves anyone without a voice', async ({ page, context }) => {
  await serveModel(context, { body: Buffer.alloc(MODEL_BYTES) });
  await openVoicePage(page);
  await page.getByRole('button', { name: /Download natural voices/ }).click();
  await expect(page.getByRole('radio', { name: /Harper/ })).toHaveAttribute('aria-checked', 'true', { timeout: 40_000 });

  await forget(page);
  await page.getByRole('button', { name: 'Hear this voice' }).click();
  await expect.poll(() => said(page), { timeout: 20_000 }).toEqual(['Hello. This is my voice.']);
  await expect(page.getByText('The voice did not start')).toHaveCount(0);

  // It is given up on, says so, and the device's voice goes on speaking.
  await expect(async () => {
    await forget(page);
    await page.getByRole('button', { name: 'Hear this voice' }).click();
    await expect(page.getByRole('alert')).toContainText('the device’s own voice is being used', { timeout: 1500 });
  }).toPass({ timeout: 30_000 });
  // The device's voice has only just been turned to: let it finish, or it would be counted with the next one.
  await expect.poll(() => said(page)).toEqual(['Hello. This is my voice.']);
  await forget(page);
  await page.getByRole('button', { name: 'Hear this voice' }).click();
  await expect.poll(() => said(page)).toEqual(['Hello. This is my voice.']);
});

test('the voices stay on the device, and can be removed', async ({ playwright, browserName, launchOptions, baseURL, viewport, hasTouch, userAgent }, info) => {
  // A browser of its own, with a folder to keep things in. The usual ones are like private windows, and WebKit's
  // lets go of kept files as soon as the page is loaded again.
  const context = await playwright[browserName].launchPersistentContext(info.outputPath('browser'), { ...launchOptions, baseURL, viewport, hasTouch, userAgent, serviceWorkers: 'block' });
  const page = context.pages()[0] ?? (await context.newPage());
  await serveModel(context, { body: Buffer.alloc(MODEL_BYTES) });
  await openVoicePage(page);
  // One of the device's own voices was in use before.
  await page.getByRole('radio', { name: /Test voice/ }).click();
  await page.getByRole('button', { name: /Download natural voices/ }).click();
  const harper = page.getByRole('radio', { name: /Harper/ });
  await expect(harper).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText('Test voice steps in if the natural voice cannot speak.')).toBeVisible();

  await page.reload();
  await expect(harper).toBeVisible();
  await page.getByRole('button', { name: /Show all \d+ natural voices/ }).click();
  await expect(page.getByRole('radiogroup', { name: 'Natural voices' }).getByRole('radio')).toHaveCount(31);

  await page.getByRole('button', { name: /Remove natural voices/ }).click();
  await page.getByRole('button', { name: 'Keep', exact: true }).click();
  await expect(harper).toBeVisible();
  await page.getByRole('button', { name: /Remove natural voices/ }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('button', { name: /Download natural voices/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Test voice/ })).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => caches.has('natural-voice-v1'))).toBe(false);
  await context.close();
});

test('without hands: the voices can be downloaded and tried from the menu', async ({ page, context }) => {
  await serveModel(context, { body: Buffer.alloc(MODEL_BYTES) });
  await openVoicePage(page);
  await page.evaluate(() => {
    localStorage.setItem('voice-before-words:settings', JSON.stringify({ state: { onboarded: true, access: { method: 'dwell', dwellMs: 3000 } }, version: 1 }));
    location.hash = '#/';
    location.reload();
  });
  await page.getByRole('button', { name: 'Tap anywhere to start' }).click();
  await page.locator('[data-access="nav:menu"]').click();
  for (const step of ['settings', 'more', 'voice', 'voice-natural']) await page.locator(`[data-access="menu:${step}"]`).click();
  // There is a voice to move on from, and nothing left to download.
  await expect(page.locator('[data-access="menu:voice-next"]')).toContainText('Harper', { timeout: 40_000 });
  await expect(page.locator('[data-access="menu:voice-natural"]')).toHaveCount(0);
  await page.locator('[data-access="menu:voice-next"]').click();
  await expect(page.locator('[data-access="menu:voice-hear"]')).toContainText('Easton');
  await expect(page.locator('.hf-menu .hf-cell')).toHaveCount(4);
});

test('the real voice speaks, on its own page and from the board, with no connection', async ({ page, context }) => {
  test.skip(!existsSync(REAL_MODEL), 'needs NATURAL_MODEL, a copy of the voice model');
  await serveModel(context, { path: REAL_MODEL });
  await openVoicePage(page);
  // Several processor cores can only be used on a page that is cut off from others.
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await page.getByRole('button', { name: /Download natural voices/ }).click();
  await expect(page.getByRole('radio', { name: /Harper/ })).toHaveAttribute('aria-checked', 'true', { timeout: 40_000 });
  await expect(page.getByText(/^Getting Harper ready/)).toHaveCount(0, { timeout: 40_000 });
  await context.setOffline(true);

  const spoke = async (least: number) => {
    await expect
      .poll(async () => (await heard(page)).filter((piece) => piece.peak > 0.02).reduce((sum, piece) => sum + piece.to - piece.from, 0), { timeout: 20_000 })
      .toBeGreaterThan(least);
  };
  await forget(page);
  await page.getByRole('radio', { name: /Easton/ }).click();
  await spoke(0.8);

  await page.evaluate(() => (location.hash = '#/'));
  await page.locator('.board').getByRole('button', { name: 'I', exact: true }).click();
  await page.locator('.board').getByRole('button', { name: 'want', exact: true }).click();
  await page.waitForTimeout(1500);
  await forget(page);
  await page.locator('.suggestion-text').first().click();
  await spoke(0.4);
  await page.waitForTimeout(1500);
  const pieces = await heard(page);
  expect(Math.max(...pieces.map((piece) => piece.peak))).toBeLessThanOrEqual(1);
  // The device's own voice was never needed.
  expect(await said(page)).toEqual([]);
});
