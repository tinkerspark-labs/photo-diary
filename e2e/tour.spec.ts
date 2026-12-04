import { expect, test } from '@playwright/test';
import { deleteDiary, login, makeDiary } from './helpers.js';

test('a new browser is shown around once, and can be shown again', async ({ page }) => {
  await login(page);
  await page.evaluate(() => localStorage.removeItem('pd-tour-seen'));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Welcome to your photo diary' })).toBeVisible();
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', { name: 'Print it' })).toBeVisible();
  await page.getByRole('button', { name: 'Finish' }).click();
  await expect(page.getByRole('heading', { name: 'Print it' })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Welcome to your photo diary' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show me around' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to your photo diary' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip the tour' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to your photo diary' })).toHaveCount(0);
});

test('the help page opens from My diaries and has the order notes', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: 'How to print at Officeworks' }).click();
  await expect(
    page.getByRole('heading', { name: 'How to print at Officeworks', level: 1 }),
  ).toBeVisible();
  await expect(page.getByLabel('Order notes')).toContainText('Print at actual size');
  await expect(page.getByText('Actual size.', { exact: false }).first()).toBeVisible();
});

test('the Photos tab is on every diary screen, such as Dates and Print', async ({
  page,
  request,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'The bottom bar is for phone widths.');
  const id = await makeDiary(request, { title: `Tabs ${Date.now()}` });
  try {
    await login(page);
    for (const screen of ['dates', 'export', 'settings']) {
      await page.goto(`/#/diary/${id}/${screen}`);
      await page
        .getByRole('navigation', { name: 'Diary' })
        .getByRole('link', { name: 'Photos' })
        .click();
      await expect(page.getByRole('heading', { name: 'Photos', level: 2 })).toBeVisible();
      await page.keyboard.press('Escape');
    }
  } finally {
    await deleteDiary(request, id);
  }
});
