import { expect, test } from '@playwright/test';
import { deleteDiary, login, makeDiary } from './helpers.js';

let diaryId = '';
test.beforeEach(async ({ request }) => {
  diaryId = await makeDiary(request, { title: `Fonts ${Date.now()}` });
});
test.afterEach(async ({ request }) => {
  await deleteDiary(request, diaryId);
});

const settingsDoc = (page: import('@playwright/test').Page) =>
  page.request.get(`/api/docs/${encodeURIComponent(`diary:${diaryId}:settings`)}`).then(
    (r) =>
      r.json() as Promise<{
        data: { fontOverrides?: Record<string, { family: string }> } | null;
      }>,
  );

test('choose a different font for what she types, see it in its own letters, and go back to the look’s', async ({
  page,
}) => {
  await login(page);
  await page.goto(`/#/diary/${diaryId}/settings`);
  await expect(page.getByRole('heading', { name: 'Fonts' })).toBeVisible();
  await expect(page.getByText('(from the look)').first()).toBeVisible();

  await page.getByRole('button', { name: /Change the font for what you type/ }).click();
  const dialog = page.getByRole('dialog');
  // Handwriting is suggested for what she writes.
  await expect(dialog.getByRole('button', { name: 'Handwriting' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.getByRole('button', { name: 'All', exact: true }).click();
  await dialog.getByLabel('Search for a font').fill('lora');
  await dialog.getByRole('button', { name: /^Lora/ }).click();
  await expect(dialog.getByRole('region', { name: 'Trying Lora' })).toBeVisible();
  await expect(dialog.locator('.font-chooser__sample')).toBeVisible();
  await dialog.getByRole('button', { name: 'Use Lora' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await expect
    .poll(async () => (await settingsDoc(page)).data?.fontOverrides?.entry?.family)
    .toBe('Lora');
  await page.getByRole('button', { name: /Back to the look’s font for what you type/ }).click();
  await expect.poll(async () => (await settingsDoc(page)).data?.fontOverrides).toBeUndefined();
});

test('a decorative font is flagged for small print, in plain words', async ({ page }) => {
  await login(page);
  await page.goto(`/#/diary/${diaryId}/settings`);
  await page.getByRole('button', { name: /Change the font for printed text/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Search for a font').fill('abril');
  await dialog.getByRole('button', { name: /^Abril Fatface/ }).click();
  await expect(dialog.getByText(/hard to read in small print/)).toBeVisible();
});
