import { expect, test, type Browser, type Page } from '@playwright/test';
import { login } from './helpers.js';

// Accounts: the admin adds a person, who chooses her own password and names her device; a forgotten password is
// given a new one by the admin. Each run makes its own person (a name nobody else has) and turns her off afterwards.
const NEW_PASSWORD = 'a-new-password-1';
const AFTER_FORGOT = 'another-password-2';

async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: { width: 1440, height: 900 },
    baseURL: 'http://localhost:8088',
  });
  return context.newPage();
}

async function logInAs(page: Page, name: string, password: string) {
  await page.goto('/');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

async function choosePassword(page: Page, current: string, next: string) {
  await expect(page.getByRole('heading', { name: 'Choose your own password' })).toBeVisible();
  await page.getByLabel('Your password now').fill(current);
  await page.getByLabel('New password', { exact: true }).fill(next);
  await page.getByLabel('Type the new password again').fill(next);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('heading', { name: 'My diaries' })).toBeVisible();
}

test('add a person, her first log-in, naming her device, and a forgotten password', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const name = `Ben ${Date.now()}`;
  await login(page);
  await page.goto('/#/admin');
  await expect(page.getByRole('heading', { name: 'Manage accounts' })).toBeVisible();

  // The admin adds her and is shown a temporary password once.
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const shown = page.getByLabel(`Temporary password for ${name}`);
  await expect(shown).toBeVisible();
  const temporary = await shown.inputValue();
  expect(temporary).toMatch(/^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/);

  // Her first log-in: she has to choose her own password, then she is asked to name the device.
  const her = await freshPage(browser);
  await logInAs(her, name, temporary);
  await choosePassword(her, temporary, NEW_PASSWORD);
  await her.getByLabel('Device name').fill('Kitchen tablet');
  await her.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(her.getByLabel('Device name')).toHaveCount(0);
  await her.locator('summary', { hasText: name }).click(); // the account menu
  await her.getByRole('link', { name: 'My account and devices' }).click();
  await expect(her.getByRole('heading', { name: 'My devices' })).toBeVisible();
  await expect(her.getByText('Kitchen tablet')).toBeVisible();
  await expect(her.getByText('This device')).toBeVisible();
  // She is not the admin: there is no way to the admin's screens or the backup.
  await her.locator('summary', { hasText: name }).click();
  await expect(her.getByRole('link', { name: 'Manage accounts' })).toHaveCount(0);
  await expect(her.getByRole('link', { name: 'Backup and restore' })).toHaveCount(0);
  expect((await her.request.get('/api/backup')).status()).toBe(403);
  expect((await her.request.get('/api/admin/accounts')).status()).toBe(403);

  // She logs out and forgets her password: the admin gives her a new one.
  await her.locator('.account-menu__list').getByRole('button', { name: 'Log out' }).click();
  await her.getByRole('button', { name: 'Forgot your password?' }).click();
  await her.getByLabel('Name', { exact: true }).fill(name);
  await her.getByRole('button', { name: 'Ask the admin' }).click();
  await expect(her.getByRole('status')).toContainText('the admin has been asked');

  await page.reload();
  await expect(page.getByRole('heading', { name: /^Asked for a new password/ })).toBeVisible();
  const request = page.getByRole('listitem').filter({ hasText: name }).first();
  await request.getByRole('button', { name: 'Give a new password' }).click();
  const second = await page.getByLabel(`Temporary password for ${name}`).inputValue();

  await her.getByRole('button', { name: 'Back to log in' }).click();
  await logInAs(her, name, second);
  await choosePassword(her, second, AFTER_FORGOT);

  // Tidy up: turn her off, so she can't log in again.
  await page.reload();
  const row = page.getByRole('listitem').filter({ hasText: name }).first();
  await row.getByRole('button', { name: 'Turn off' }).click();
  await row.getByRole('button', { name: 'Tap again to turn off' }).click();
  await expect(row.getByText('Turned off')).toBeVisible();
  await her.context().close();
});

test('a wrong name gets the same answer as a wrong password', async ({ browser }) => {
  const p = await freshPage(browser);
  await logInAs(p, 'Nobody Here', 'not the password');
  await expect(p.getByRole('alert')).toContainText("That name or password isn't right.");
  await p.context().close();
});
