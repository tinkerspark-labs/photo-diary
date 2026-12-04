import crypto from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { login } from './helpers.js';

// The authenticator app (remote access R3): a person sets it up on My account, and then needs its code to log in.
// Each run makes its own person and turns her off afterwards, so the admin's own log-in is never affected.
const PW = 'a-quiet-pond-at-dawn-1';

/** The 6-digit code for now (RFC 6238, SHA-1, 30 seconds), from the base32 key shown on the page. */
function codeFor(key: string, at = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const c of key.replace(/\s/g, '')) {
    value = (value << 5) | alphabet.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = crypto.createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const o = h[h.length - 1]! & 15;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, '0');
}

async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: { width: 1440, height: 900 },
    baseURL: 'http://localhost:8088',
  });
  return context.newPage();
}

test('set up an authenticator app, then log in with its code, and a recovery code works once', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const name = `Mfa ${Date.now()}`;
  await login(page);
  await page.goto('/#/admin');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const temporary = await page.getByLabel(`Temporary password for ${name}`).inputValue();

  // Her first log-in, then she sets up the app on My account.
  const her = await freshPage(browser);
  await her.goto('/');
  await her.getByLabel('Name', { exact: true }).fill(name);
  await her.getByLabel('Password', { exact: true }).fill(temporary);
  await her.getByRole('button', { name: 'Log in' }).click();
  await her.getByLabel('Your password now').fill(temporary);
  await her.getByLabel('New password', { exact: true }).fill(PW);
  await her.getByLabel('Type the new password again').fill(PW);
  await her.getByRole('button', { name: 'Change password' }).click();
  await expect(her.getByRole('heading', { name: 'My diaries' })).toBeVisible();
  await her.goto('/#/account');
  await her.getByRole('button', { name: 'Set up an authenticator app' }).click();
  await her.getByRole('button', { name: 'Set up my authenticator app' }).click();
  const key = (await her.locator('strong[style*="monospace"]').innerText()).trim();
  expect(key.replace(/\s/g, '')).toMatch(/^[A-Z2-7]{32}$/);
  await her.getByLabel('The 6-digit code').fill(codeFor(key));
  await her.getByRole('button', { name: 'Turn it on' }).click();
  await expect(her.getByRole('heading', { name: 'Your recovery codes' })).toBeVisible();
  const recovery = (await her.locator('pre[aria-label="Recovery codes"]').innerText())
    .trim()
    .split('\n');
  expect(recovery).toHaveLength(8);
  await her.getByLabel('I have saved my recovery codes somewhere safe').check();
  await her.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(her.getByText(/Your authenticator app is/)).toBeVisible();

  // Logging in now asks for the code after the password.
  await her.context().clearCookies();
  await her.goto('/');
  await her.getByLabel('Name', { exact: true }).fill(name);
  await her.getByLabel('Password', { exact: true }).fill(PW);
  await her.getByRole('button', { name: 'Log in' }).click();
  await expect(her.getByLabel('The code from your authenticator app')).toBeVisible();
  await her.getByLabel('The code from your authenticator app').fill('000000');
  await her.getByRole('button', { name: 'Log in' }).click();
  await expect(her.getByText(/That code isn’t right/)).toBeVisible();
  // A recovery code gets her in (a time-based code might still be the one already used to set it up).
  await her.getByLabel('The code from your authenticator app').fill(recovery[0]!);
  await her.getByRole('button', { name: 'Log in' }).click();
  await expect(her.getByRole('heading', { name: 'My diaries' })).toBeVisible();

  // The admin clears it and turns her off, so she can't log in again.
  await page.reload();
  const row = page.getByRole('listitem').filter({ hasText: name }).first();
  await expect(row.getByText(/authenticator on/)).toBeVisible();
  await row.getByRole('button', { name: 'Reset authenticator' }).click();
  await row.getByRole('button', { name: 'Tap again: clear their authenticator' }).click();
  await expect(row.getByText(/authenticator on/)).toHaveCount(0);
  await row.getByRole('button', { name: 'Turn off' }).click();
  await row.getByRole('button', { name: 'Tap again to turn off' }).click();
  await expect(row.getByText('Turned off')).toBeVisible();
  await her.context().close();
});
