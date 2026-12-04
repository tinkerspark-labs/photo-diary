import { expect, test } from '@playwright/test';
import { login } from './helpers.js';
import { compose } from './stack.js';

// Stops and starts the dev container, so these run one after the other and never in parallel.
test.describe.configure({ mode: 'serial' });

test('when the server stops the app becomes read-only with a plain banner, and recovers by itself', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await login(page);
  await expect(page.locator('main')).toHaveAttribute('data-editable', 'true');
  try {
    compose('stop');
    // The app checks again when the window is focused; otherwise it notices within about 20 seconds.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const banner = page.getByTestId('server-banner');
    await expect(banner).toBeVisible({ timeout: 30_000 });
    await expect(banner).toContainText('Can’t reach the diary.');
    await expect(banner).toContainText('Check you’re on home Wi-Fi.');
    await expect(banner).toContainText('nothing can be changed until it’s back');
    await expect(page.locator('main')).toHaveAttribute('data-editable', 'false');
    // Still readable: the page itself stays up.
    await expect(page.getByRole('heading', { name: 'My diaries' })).toBeVisible();
    // Anything that changes something is switched off (it stays visible, but can't be pressed).
    await expect(page.getByRole('button', { name: /^New/ })).toHaveCSS('pointer-events', 'none');
    // No horizontal scrolling with the banner showing, on a phone or a laptop.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    compose('up', '-d', '--wait');
  }
  await expect(page.getByTestId('server-banner')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator('main')).toHaveAttribute('data-editable', 'true');
});
