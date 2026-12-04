import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { login, makeDiary } from './helpers.js';

// A restore replaces everything on the server, so this runs by itself after every other test (see the config).
test.describe.configure({ mode: 'serial' });

test('download a backup, restore it (everything replaced), then undo the restore', async ({
  page,
  request,
}) => {
  test.setTimeout(180_000);
  await login(page);
  await page.goto('/#/backup');
  await expect(page.getByRole('heading', { name: 'Backup and restore' })).toBeVisible();

  // 1. Download a backup of how things are now.
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download a backup' }).click();
  const saved = test.info().outputPath('backup.zip');
  await (await download).saveAs(saved);
  const bytes = fs.readFileSync(saved);
  expect(bytes.subarray(0, 2).toString()).toBe('PK'); // a zip file

  // 2. A diary made after the backup is not in it.
  const created = await makeDiary(request, { title: 'Made after the backup', year: 2032 });
  await page.reload();

  // 3. A restore needs the word typed, and a bad file is refused with nothing changed.
  await page.getByLabel('Backup file').setInputFiles({
    name: 'notes.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('not a backup'),
  });
  const button = page.getByRole('button', { name: 'Replace everything with this backup' });
  await expect(button).toBeDisabled();
  await page.getByLabel(/type the word/).fill('restore');
  await expect(button).toBeEnabled();
  await button.click();
  await expect(page.getByRole('alert')).toContainText(/backup|Photo Diary/i);
  const stillThere = await request.get('/api/diaries');
  expect(
    ((await stillThere.json()) as { diaries: { id: string }[] }).diaries.some(
      (d) => d.id === created,
    ),
  ).toBe(true);

  // 4. The real backup: everything is replaced, so the diary made afterwards is gone.
  await page.getByLabel('Backup file').setInputFiles(saved);
  await page.getByLabel(/type the word/).fill('restore');
  await page.getByRole('button', { name: 'Replace everything with this backup' }).click();
  await expect(page.getByText('Restored. The diary will reload now.')).toBeVisible({
    timeout: 120_000,
  });
  await expect(page.getByRole('heading', { name: 'My diaries' })).toBeVisible({ timeout: 30_000 });
  let after = await request.get('/api/diaries');
  expect(
    ((await after.json()) as { diaries: { id: string }[] }).diaries.some((d) => d.id === created),
  ).toBe(false);

  // 5. Undo puts back what was there before the restore, including the diary made after the backup.
  await page.goto('/#/backup');
  await page.getByRole('button', { name: 'Undo the restore' }).click();
  await page.getByRole('button', { name: 'Yes, put the old diary back' }).click();
  await expect(page.getByText(/Put back what was here before/)).toBeVisible({ timeout: 120_000 });
  await expect(page.getByRole('heading', { name: 'My diaries' })).toBeVisible({ timeout: 30_000 });
  after = await request.get('/api/diaries');
  expect(
    ((await after.json()) as { diaries: { id: string }[] }).diaries.some((d) => d.id === created),
  ).toBe(true);

  // Tidy up.
  await request.delete(`/api/diaries/${created}`);
});
