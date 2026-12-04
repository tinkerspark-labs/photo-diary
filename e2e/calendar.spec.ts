import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { deleteDiary, jpeg, login, makeCalendar } from './helpers.js';

// A wall calendar (DD-33): made, filled in and exported in the real container, at the real 300 dpi.
const MM = 72 / 25.4;
let id = '';
test.beforeEach(async ({ request }) => {
  id = await makeCalendar(request, { title: `E2E calendar ${Date.now()}` });
});
test.afterEach(async ({ request }) => {
  await deleteDiary(request, id);
});

async function open(page: Page, hash: string, heading: string | RegExp) {
  await login(page);
  await page.goto(`/#/diary/${id}${hash}`);
  await expect(
    page.getByRole('heading', { name: heading, exact: typeof heading === 'string' }),
  ).toBeVisible();
}

test('make a wall calendar from My diaries and land on its months', async ({ page }) => {
  await login(page);
  await page.goto('/#/');
  await page.getByRole('button', { name: /^New/ }).click();
  await page.getByRole('button', { name: 'New wall calendar' }).click();
  await page.getByLabel('Name').fill(`E2E made ${Date.now()}`);
  await page.getByRole('button', { name: 'Make the calendar' }).click();
  await expect(page.getByRole('link', { name: 'Start with January' })).toBeVisible();
  await expect(page.getByText(/^0 of 12 months have a photo/)).toBeVisible();
  // It is listed on My diaries as a wall calendar, and removed again so it doesn't pile up.
  const url = page.url();
  const made = url.split('/diary/')[1]!.split('/')[0]!;
  await page.goto('/#/');
  await expect(page.getByText(/Wall calendar · A4 sheets/).first()).toBeVisible();
  await page.request.delete(`/api/diaries/${made}`);
});

test('a month shows the photo page above the grid page, and a day can be written on', async ({
  page,
}) => {
  await open(page, '/month/3', 'March');
  const canvases = page.locator('.spread--stacked .page-preview canvas');
  await expect(canvases).toHaveCount(2);
  // The photo page is the top one, the grid below it.
  const [a, b] = await canvases.evaluateAll((cs) => cs.map((c) => c.getBoundingClientRect().top));
  expect(a).toBeLessThan(b!);
  await page
    .getByRole('button', { name: /^[A-Z][a-z]{2} 1\b/ })
    .first()
    .click();
  await page.getByLabel(/What’s happening on/).fill('Picnic at the lake');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: /^[A-Z][a-z]{2} 1\b/ }).first()).toContainText(
    'Picnic at the lake',
  );
  await page.reload();
  await expect(page.getByRole('heading', { name: 'March' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^[A-Z][a-z]{2} 1\b/ }).first()).toContainText(
    'Picnic at the lake',
  );
});

test('give a month a photo and a caption, and see it on the calendar home', async ({ page }) => {
  await open(page, '/month/1', 'January');
  const file = await jpeg(2400, 1600, `cal-${Date.now()}.jpg`);
  await page.getByRole('button', { name: 'Choose a photo' }).click();
  await page.locator('input[type=file]').setInputFiles(file);
  await expect(page.getByText(/1 of 1 added/)).toBeVisible();
  await page
    .getByRole('button', { name: new RegExp(`^${file.name}`) })
    .first()
    .click();
  await page.getByRole('button', { name: /^Use for/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByLabel('Caption on the photo').fill('Summer at the lake');
  await page.goto(`/#/diary/${id}`);
  await expect(page.getByText('1 of 12 months have a photo.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Carry on with February' })).toBeVisible();
});

test('the settings let you change the sheets and the first day of the week, and hide what a calendar does not have', async ({
  page,
}) => {
  await open(page, '/settings', 'Calendar settings');
  await expect(page.getByRole('heading', { name: 'Shape of the pages' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Cover when printing' })).toHaveCount(0);
  // Each change is on its way to the server before the page is reloaded.
  const sheets = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().includes(`/api/diaries/${id}`) && r.ok(),
  );
  await page.getByLabel('A3 sheets').check();
  await sheets;
  const week = page.waitForResponse(
    (r) =>
      r.request().method() === 'PUT' &&
      decodeURIComponent(r.url()).includes(`diary:${id}:settings`) &&
      r.ok(),
  );
  await page.getByLabel('Monday').check();
  await week;
  await page.reload();
  await expect(page.getByLabel('A3 sheets')).toBeChecked();
  await expect(page.getByLabel('Monday')).toBeChecked();
});

test('make the sheets file: 14 faces on A4 portrait sheets, and say how to fold and staple them', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await open(page, '/export', 'Print');
  await expect(page.getByText(/haven’t been checked with Officeworks yet/)).toBeVisible();
  await page.getByRole('button', { name: 'Make the sheets' }).click();
  await expect(page.getByRole('link', { name: 'Download the file' })).toBeVisible({
    timeout: 150_000,
  });
  await expect(page.getByText(/Wall-Calendar-2031-Sheets\.pdf/).first()).toBeVisible();
  await expect(page.getByText(/flipping on the short edge/).first()).toBeVisible();
  const done = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download the file' }).click();
  const file = test.info().outputPath(`sheets-${Date.now()}.pdf`);
  await (await done).saveAs(file);
  const pdf = await PDFDocument.load(fs.readFileSync(file));
  expect(pdf.getPageCount()).toBe(14);
  const p = pdf.getPage(0);
  expect([Math.round(p.getWidth() / MM), Math.round(p.getHeight() / MM)]).toEqual([210, 297]);
});

test('Check before printing works for a calendar', async ({ page }) => {
  await open(page, '/checklist', 'Check before printing');
  await expect(page.getByRole('main').getByRole('link', { name: 'All months' })).toBeVisible();
  // A new calendar has no photos, so the check finds pages with no photo, listed by month.
  await expect(page.getByText('Pages with no photo')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('January').first()).toBeVisible();
});

test('the print screen links to how to print a wall calendar, and the notes can be copied', async ({
  page,
}) => {
  await open(page, '/export', 'Print');
  await page.getByRole('link', { name: 'How to print a wall calendar' }).click();
  await expect(page.getByRole('heading', { name: 'How to print a wall calendar' })).toBeVisible();
  await expect(page.getByText(/haven’t been checked with Officeworks yet/)).toBeVisible();
  await expect(page.getByText(/Flip on the short edge/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Questions to ask the shop' })).toBeVisible();
});

test('the New button opens a short list, which closes on Escape and when something else is tapped', async ({
  page,
}) => {
  await login(page);
  await page.goto('/#/');
  const button = page.getByRole('button', { name: 'New', exact: true });
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'New weekly diary' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New wall calendar' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'New weekly diary' })).toHaveCount(0);
  await expect(button).toBeFocused();
  await button.click();
  await page.getByRole('heading', { name: 'My diaries' }).click();
  await expect(page.getByRole('button', { name: 'New weekly diary' })).toHaveCount(0);
  // Choosing one opens its form.
  await button.click();
  await page.getByRole('button', { name: 'New weekly diary' }).click();
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: 'New weekly diary' }),
  ).toBeVisible();
});
