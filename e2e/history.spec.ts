import { expect, test, type Page } from '@playwright/test';
import { deleteDiary, login, makeDiary } from './helpers.js';

let diaryId = '';
test.beforeEach(async ({ request }) => {
  diaryId = await makeDiary(request, { title: `History ${Date.now()}` });
});
test.afterEach(async ({ request }) => {
  await deleteDiary(request, diaryId);
});

async function writeMonday(page: Page, text: string) {
  const inline = page.getByLabel(/^Mon \d+$/);
  if (await inline.isVisible()) {
    await inline.fill(text);
    return;
  }
  await page.getByRole('button', { name: /^Mon/ }).click();
  await page.getByLabel(/What’s happening on/).fill(text);
  await page.getByRole('button', { name: 'Done' }).click();
}

async function savedVersions(page: Page): Promise<number> {
  const res = await page.request.get(`/api/docs/diary:${diaryId}:week:1/history`);
  return ((await res.json()) as { versions: unknown[] }).versions.length;
}

test('an earlier version of a week can be brought back, and the bringing back is itself a version', async ({
  page,
}) => {
  await login(page);
  await page.goto(`/#/diary/${diaryId}/week/1`);
  await expect(page.getByRole('heading', { name: 'Week 1' })).toBeVisible();

  await writeMonday(page, 'Swimming');
  await expect.poll(() => savedVersions(page)).toBe(1);
  await writeMonday(page, 'Dentist');
  await expect.poll(() => savedVersions(page)).toBe(2);

  await page.getByRole('button', { name: 'History' }).click();
  const dialog = page.getByRole('dialog', { name: /History of week 1/ });
  await expect(dialog).toBeVisible();
  await dialog.locator('.history__item').nth(1).click();
  await dialog.getByRole('button', { name: 'Bring this version back' }).click();
  await expect(dialog.getByText('That version is back.')).toBeVisible();
  await expect.poll(() => savedVersions(page)).toBe(3);

  await dialog.getByRole('button', { name: 'Close' }).click();
  const saved = await page.request.get(`/api/docs/diary:${diaryId}:week:1`);
  expect(JSON.stringify(await saved.json())).toContain('Swimming');
});

test('Undo goes back one step', async ({ page }) => {
  await login(page);
  await page.goto(`/#/diary/${diaryId}/week/1`);
  await expect(page.getByRole('heading', { name: 'Week 1' })).toBeVisible();
  await writeMonday(page, 'Swimming');
  await expect.poll(() => savedVersions(page)).toBe(1);
  await writeMonday(page, 'Dentist');
  await expect.poll(() => savedVersions(page)).toBe(2);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText(/Went back one step/)).toBeVisible();
  const saved = await page.request.get(`/api/docs/diary:${diaryId}:week:1`);
  const text = JSON.stringify(await saved.json());
  expect(text).toContain('Swimming');
  expect(text).not.toContain('Dentist');
});

test('the Dates screen has History for the tab she is on', async ({ page }) => {
  await login(page);
  await page.goto(`/#/diary/${diaryId}/dates`);
  await expect(page.getByRole('heading', { name: 'Dates' })).toBeVisible();
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.getByRole('dialog', { name: /History of the birthdays/ })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('tab', { name: 'Events' }).click();
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.getByRole('dialog', { name: /History of the events/ })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('tab', { name: /Dates file/ }).click();
  await expect(page.getByRole('button', { name: 'History' })).toHaveCount(0);
});
