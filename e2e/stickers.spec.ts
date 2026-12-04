import { expect, test, type Page } from '@playwright/test';
import { deleteDiary, login, makeDiary } from './helpers.js';

let diaryId = '';
test.beforeEach(async ({ request }) => {
  diaryId = await makeDiary(request, { title: `Stickers ${Date.now()}` });
});
test.afterEach(async ({ request }) => {
  await deleteDiary(request, diaryId);
});

const weekDoc = (page: Page) =>
  page.request.get(`/api/docs/${encodeURIComponent(`diary:${diaryId}:week:1`)}`).then(
    (r) =>
      r.json() as Promise<{
        data: {
          days?: Record<string, { text: string; marks?: { sticker: string; tint: string }[] }>;
        } | null;
      }>,
  );

/** The button that adds a sticker to Monday: on the laptop it is beside the day, on a phone it is in the day box. */
async function openStickers(page: Page) {
  const inline = page.getByRole('button', { name: /^Add a sticker to Mon \d+$/ });
  if (!(await inline.isVisible())) {
    await page.getByRole('button', { name: /^Mon/ }).click();
    await page.getByRole('button', { name: /^Add a sticker to Monday/ }).click();
  } else await inline.click();
  await expect(page.getByRole('dialog', { name: /^Add a sticker to Mon/ })).toBeVisible();
}

test('add a built-in sticker to a day, colour it, and take it off again', async ({ page }) => {
  await login(page);
  await page.goto(`/#/diary/${diaryId}/week/1`);
  await expect(page.getByRole('heading', { name: 'Week 1' })).toBeVisible();

  await openStickers(page);
  const picker = page.getByRole('dialog', { name: /^Add a sticker to Mon/ });
  await picker.getByLabel('Search the stickers').fill('birthday');
  await expect(picker.getByRole('button', { name: 'Cake' })).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Pin' })).toHaveCount(0);
  await picker.getByLabel('In black').check();
  await picker.getByRole('button', { name: 'Cake' }).click();
  await expect(page.getByRole('dialog', { name: /^Add a sticker to Mon/ })).toHaveCount(0);

  await expect
    .poll(async () => (await weekDoc(page)).data?.days?.['0']?.marks?.[0])
    .toMatchObject({ sticker: 'cake', tint: 'black'.replace('black', 'ink') });

  // Change the colour from the day, and it is saved.
  await page.getByLabel('In its own colours').first().check();
  await expect
    .poll(async () => (await weekDoc(page)).data?.days?.['0']?.marks?.[0]?.tint)
    .toBe('own');

  // It survives a reload, and typing in the day afterwards does not lose it.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Week 1' })).toBeVisible();
  const inline = page.getByLabel(/^Mon \d+$/);
  if (await inline.isVisible()) await inline.fill('Party');
  else {
    await page.getByRole('button', { name: /^Mon/ }).click();
    await page.getByLabel(/What’s happening on/).fill('Party');
  }
  await expect.poll(async () => (await weekDoc(page)).data?.days?.['0']?.text).toBe('Party');
  expect((await weekDoc(page)).data?.days?.['0']?.marks).toHaveLength(1);

  await page.getByRole('button', { name: /^Remove the cake sticker/ }).click();
  await expect.poll(async () => (await weekDoc(page)).data?.days?.['0']?.marks?.length).toBe(0);
});
