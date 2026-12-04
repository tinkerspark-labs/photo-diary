import { expect, test } from '@playwright/test';
import { E2E_ADMIN, login } from './helpers.js';

// The tests about logging in start with no cookie.
test.use({ storageState: { cookies: [], origins: [] } });

test('the server is healthy without a login', async ({ request }) => {
  const res = await request.get('/healthz');
  expect(res.ok()).toBe(true);
  expect(await res.json()).toEqual({ ok: true });
});

test('the app asks for a name and password first, then shows My diaries, with no warning while the server is there', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Photo Diary' })).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();
  await login(page);
  await expect(page.locator('main')).toHaveAttribute('data-editable', 'true');
  await expect(page.getByTestId('server-banner')).toHaveCount(0);
});

test('a wrong password is refused in plain words', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Name', { exact: true }).fill(E2E_ADMIN);
  await page.getByLabel('Password').fill('not the password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toContainText('isn’t right'.replace('’', "'"));
});

test('every /api route needs the login, and a wrong password is refused', async ({
  playwright,
}) => {
  const request = await playwright.request.newContext({ baseURL: 'http://localhost:8088' });
  expect((await request.get('/api/diaries')).status()).toBe(401);
  expect((await request.get('/api/backup')).status()).toBe(401);
  expect((await request.get('/api/fonts/preset')).status()).toBe(401);
  expect((await request.post('/api/ids', { data: { kind: 'event' } })).status()).toBe(401);
  expect(
    (
      await request.post('/api/login', { data: { name: E2E_ADMIN, password: 'not the password' } })
    ).status(),
  ).toBe(401);
  await request.dispose();
});

test('the login screen does not scroll sideways', async ({ page }) => {
  await page.goto('/');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
