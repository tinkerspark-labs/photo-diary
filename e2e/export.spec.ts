import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { deleteDiary, jpeg, login, makeDiary } from './helpers.js';

// Exports run in the real worker inside the container, at the real 300 dpi.
const MM = 72 / 25.4;
let id = '';
test.beforeEach(async ({ request }) => {
  id = await makeDiary(request, { title: `E2E export ${Date.now()}` });
});
test.afterEach(async ({ request }) => {
  await deleteDiary(request, id);
});

async function openExport(page: Page) {
  await login(page);
  await page.goto(`/#/diary/${id}/export`);
  await expect(page.getByRole('heading', { name: 'Print', exact: true })).toBeVisible();
}

/** Downloads the finished file and opens it. */
async function download(page: Page) {
  const done = page.waitForEvent('download');
  // Over plain home Wi-Fi a phone warns about the download, so the screen says what to tap.
  await expect(page.getByText('tap Keep')).toBeVisible();
  await page.getByRole('link', { name: 'Download the file' }).click();
  const file = test.info().outputPath(`export-${Date.now()}.pdf`);
  await (await done).saveAs(file);
  return PDFDocument.load(fs.readFileSync(file));
}

const sizeMm = (pdf: PDFDocument) => {
  const p = pdf.getPage(0);
  return [Math.round(p.getWidth() / MM), Math.round(p.getHeight() / MM)];
};

test('make an 8-page proof of a new diary, and open it', async ({ page }) => {
  test.setTimeout(120_000);
  await openExport(page);
  // The weeks are chosen for her, and week 1 is always first.
  await expect(page.getByLabel('Week 1 of the proof')).toHaveValue('1');
  await expect(page.getByText(/to look at/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /Make the proof/ }).click();
  await expect(page.getByRole('link', { name: 'Download the file' })).toBeVisible({
    timeout: 90_000,
  });
  await expect(page.getByText(/Photo-Diary-2031-Proof\.pdf/).first()).toBeVisible();
  await expect(
    page.getByText('Print double-sided, flipping on the long edge.').first(),
  ).toBeVisible();
  const pdf = await download(page);
  expect(pdf.getPageCount()).toBe(8);
  expect(sizeMm(pdf)).toEqual([148, 210]);
  // It is in the recent list.
  await expect(page.getByRole('heading', { name: 'Made recently' })).toBeVisible();
});

test('a landscape diary prints 210 x 148, and says to flip on the short edge', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await request.patch(`/api/diaries/${id}`, { data: { orientation: 'landscape' } });
  await openExport(page);
  await page.getByRole('radio', { name: '4 pages' }).check();
  await page.getByRole('button', { name: /Make the proof/ }).click();
  await expect(page.getByRole('link', { name: 'Download the file' })).toBeVisible({
    timeout: 90_000,
  });
  await expect(
    page.getByText('Print double-sided, flipping on the short edge.').first(),
  ).toBeVisible();
  const pdf = await download(page);
  expect(pdf.getPageCount()).toBe(4);
  expect(sizeMm(pdf)).toEqual([210, 148]);
});

test('the whole diary is 116 pages, and the checks list what is missing without stopping her', async ({
  page,
}) => {
  test.skip(test.info().project.name === 'phone', 'The laptop run covers the full export.');
  test.setTimeout(180_000);
  await openExport(page);
  await page.getByRole('radio', { name: /The whole diary/ }).check();
  await expect(page.getByText(/116 pages, about/)).toBeVisible();
  // A new diary has no photos: that is listed, and "make it anyway" is offered.
  await expect(page.getByText(/Pages with no photo/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Make it anyway' }).click();
  await expect(page.getByText(/Page \d+ of 116/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: 'Download the file' })).toBeVisible({
    timeout: 150_000,
  });
  const pdf = await download(page);
  expect(pdf.getPageCount()).toBe(116);
  expect(sizeMm(pdf)).toEqual([148, 210]);
});

test('a separate cover file is 2 pages, and is not offered while the cover is inside the diary', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  await openExport(page);
  await expect(page.getByRole('radio', { name: /The cover file/ })).toBeDisabled();
  await request.patch(`/api/diaries/${id}`, { data: { coverMode: 'separate' } });
  await page.reload();
  await expect(page.getByRole('radio', { name: /The cover file/ })).toBeEnabled();
  await page.getByRole('radio', { name: /The cover file/ }).check();
  await page.getByRole('button', { name: /Make/ }).first().click();
  await expect(page.getByRole('link', { name: 'Download the file' })).toBeVisible({
    timeout: 90_000,
  });
  const pdf = await download(page);
  expect(pdf.getPageCount()).toBe(2);
  await expect(page.getByText(/Photo-Diary-2031-Cover\.pdf/).first()).toBeVisible();
});

test('leaving the screen while it is being made, then coming back, finds the export', async ({
  page,
}) => {
  test.skip(test.info().project.name === 'phone', 'The laptop run covers this.');
  test.setTimeout(180_000);
  await openExport(page);
  await page.getByRole('radio', { name: /The whole diary/ }).check();
  await page.getByRole('button', { name: /Make it anyway|Make the diary/ }).click();
  await expect(page.getByText(/Page \d+ of 116|Waiting/)).toBeVisible({ timeout: 30_000 });
  await page.goto(`/#/diary/${id}`);
  await expect(page.getByRole('heading', { name: 'Weeks' })).toBeVisible();
  await page.goto(`/#/diary/${id}/export`);
  await expect(page.getByText(/Page \d+ of 116|Ready\./)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('link', { name: 'Download the file' })).toBeVisible({
    timeout: 150_000,
  });
});

test('a wide photo on a week is counted by the checks, and the export still goes ahead', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const up = await request.post('/api/images', {
    multipart: { file: await jpeg(3000, 2000, 'export-wide.jpg') },
  });
  const photo = ((await up.json()) as { results: { id: string }[] }).results[0]!.id;
  await request.put(`/api/docs/${encodeURIComponent(`diary:${id}:week:1`)}`, {
    headers: { 'If-Match': '0' },
    data: { data: { photo: { imageId: photo, fit: 'fill', focus: { x: 50, y: 50 } } } },
  });
  await openExport(page);
  await expect(page.getByText(/Photos that are cut off/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /Make the proof anyway/ }).click();
  await expect(page.getByRole('link', { name: 'Download the file' })).toBeVisible({
    timeout: 90_000,
  });
  // The export itself reports the same thing it found while drawing the page.
  await expect(page.getByText(/The file was made, with \d+ things? to look at/)).toBeVisible();
});

test('every Print screen control is named and big enough to hit', async ({ page }) => {
  await openExport(page);
  const small = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll('button, a[href], input, select, textarea')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || (el as HTMLElement).closest('.visually-hidden')) continue;
      const target =
        el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')
          ? (el.closest('label') ?? el)
          : el;
      const t = target.getBoundingClientRect();
      const inline =
        el.tagName === 'A' &&
        !el.classList.contains('btn') &&
        getComputedStyle(el).display === 'inline';
      if (!inline && (t.height < 43.5 || t.width < 43.5))
        out.push(
          `${el.tagName} ${(el.textContent ?? '').slice(0, 30)} ${Math.round(t.width)}x${Math.round(t.height)}`,
        );
    }
    return out;
  });
  expect(small).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
