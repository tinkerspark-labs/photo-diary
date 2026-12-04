import { expect, test } from '@playwright/test';
import { deleteDiary, login, makeDiary } from './helpers.js';

test('a deleted diary is in Recently deleted and can be brought back', async ({
  page,
  request,
}, testInfo) => {
  const title = `Bin ${testInfo.project.name} ${Date.now()}`;
  const id = await makeDiary(request, { title });
  try {
    await login(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await deleteDiary(request, id);
    await page.reload();
    await expect(page.getByRole('heading', { name: title })).toHaveCount(0);

    await page.getByRole('button', { name: /Show recently deleted diaries/ }).click();
    const item = page.getByRole('listitem').filter({ hasText: title });
    await expect(item).toContainText('Deleted today. It can be brought back for 30 more days.');
    await page.getByRole('button', { name: `Bring back ${title}` }).click();

    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await page.getByRole('link', { name: new RegExp(title) }).click();
    await expect(page).toHaveURL(new RegExp(`#/diary/${id}$`));
    // The shelf is gone and this diary's own page is showing (its link is only on the shelf).
    await expect(page.getByRole('link', { name: new RegExp(title) })).toHaveCount(0);
    await expect(page.getByText(/of \d+ weeks have a photo/)).toBeVisible();
  } finally {
    await deleteDiary(request, id);
  }
});
