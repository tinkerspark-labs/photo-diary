import { expect, test, type Page } from '@playwright/test';
import { deleteDiary, login, makeDiary } from './helpers.js';

/**
 * A plain accessibility sweep over every screen, at phone and laptop sizes: no sideways scrolling, every control
 * has a name a screen reader can say, and every control is at least 44 px to hit.
 */
let id = '';
test.beforeEach(async ({ request }) => {
  id = await makeDiary(request, { title: `E2E a11y ${Date.now()}` });
});
test.afterEach(async ({ request }) => {
  await deleteDiary(request, id);
});

const screens = (d: string): { name: string; hash: string; ready: string }[] => [
  { name: 'My diaries', hash: '#/', ready: 'My diaries' },
  { name: 'Page list', hash: `#/diary/${d}`, ready: 'Weeks' },
  { name: 'Week', hash: `#/diary/${d}/week/1`, ready: 'Week 1' },
  { name: 'Front cover', hash: `#/diary/${d}/cover`, ready: 'Front cover' },
  { name: 'Back cover', hash: `#/diary/${d}/back`, ready: 'Back cover' },
  { name: 'Belongs to', hash: `#/diary/${d}/front`, ready: 'Belongs to' },
  { name: 'Dates', hash: `#/diary/${d}/dates`, ready: 'Dates' },
  { name: 'School terms', hash: `#/diary/${d}/schools`, ready: 'School terms' },
  { name: 'Settings', hash: `#/diary/${d}/settings`, ready: 'Diary settings' },
  { name: 'Checklist', hash: `#/diary/${d}/checklist`, ready: 'Check before printing' },
  { name: 'Print', hash: `#/diary/${d}/export`, ready: 'Print' },
  { name: 'Backup', hash: '#/backup', ready: 'Backup and restore' },
  { name: 'My account', hash: '#/account', ready: 'My account' },
  { name: 'Manage accounts', hash: '#/admin', ready: 'Manage accounts' },
  { name: 'Help', hash: '#/help/print', ready: 'How to print at Officeworks' },
];

async function sweep(page: Page) {
  return page.evaluate(() => {
    const out: { problem: string; what: string }[] = [];
    let inspected = 0;
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    const nameOf = (el: Element): string => {
      const a = el.getAttribute('aria-label');
      if (a) return a.trim();
      const by = el.getAttribute('aria-labelledby');
      if (by)
        return by
          .split(' ')
          .map((i) => document.getElementById(i)?.textContent ?? '')
          .join(' ')
          .trim();
      const labels = (el as HTMLInputElement).labels;
      if (labels && labels.length)
        return [...labels]
          .map((l) => l.textContent ?? '')
          .join(' ')
          .trim();
      return (el.textContent ?? '').trim();
    };
    const desc = (el: Element) =>
      `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} "${nameOf(el).slice(0, 40)}"`;
    for (const el of document.querySelectorAll(
      'button, a[href], input, select, textarea, summary, [role=tab]',
    )) {
      if (!visible(el)) continue;
      if (el.closest('.visually-hidden')) continue;
      inspected++;
      if (!nameOf(el)) out.push({ problem: 'has no name', what: desc(el) });
      // A tick-box or radio is hit through its label row, so measure that.
      const target =
        el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')
          ? (el.closest('label') ?? el)
          : el;
      const r = target.getBoundingClientRect();
      const inline =
        el.tagName === 'A' &&
        !el.classList.contains('btn') &&
        getComputedStyle(el).display === 'inline';
      if (
        !inline &&
        (r.height < 43.5 || r.width < 43.5) &&
        !(el instanceof HTMLInputElement && el.type === 'file')
      )
        out.push({
          problem: `is too small to hit (${Math.round(r.width)}x${Math.round(r.height)})`,
          what: desc(el),
        });
    }
    for (const img of document.querySelectorAll('canvas[role=img], img')) {
      if (visible(img) && !nameOf(img) && img.getAttribute('alt') === null)
        out.push({ problem: 'picture has no description', what: desc(img) });
    }
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    if (overflow > 0) out.push({ problem: `scrolls sideways by ${overflow}px`, what: 'page' });
    return { out, inspected };
  });
}

test('every screen: no sideways scroll, every control named and big enough to hit', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await login(page);
  const problems: string[] = [];
  for (const s of screens(id)) {
    await page.goto(`/${s.hash}`);
    await expect(page.getByRole('heading', { name: s.ready }).first()).toBeVisible();
    await page.waitForTimeout(400);
    const { out, inspected } = await sweep(page);
    expect(inspected, `${s.name} has controls to check`).toBeGreaterThan(0);
    for (const p of out) problems.push(`${s.name}: ${p.what} ${p.problem}`);
  }
  expect(problems).toEqual([]);
});

test('the History, font and sticker panels: named, big enough, and no sideways scroll', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await login(page);
  const problems: string[] = [];
  const check = async (name: string) => {
    await page.waitForTimeout(400);
    const { out, inspected } = await sweep(page);
    expect(inspected, `${name} has controls to check`).toBeGreaterThan(0);
    for (const p of out) problems.push(`${name}: ${p.what} ${p.problem}`);
  };

  // History, over a week that has been saved once.
  await page.goto(`/#/diary/${id}/week/1`);
  await expect(page.getByRole('heading', { name: 'Week 1' })).toBeVisible();
  const inline = page.getByLabel(/^Mon \d+$/);
  if (await inline.isVisible()) await inline.fill('Hello');
  else {
    await page.getByRole('button', { name: /^Mon/ }).click();
    await page.getByLabel(/What’s happening on/).fill('Hello');
    await page.getByRole('button', { name: 'Done' }).click();
  }
  await expect(page.locator('.save-state')).toHaveText('Saved');
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.locator('.history__item').first()).toBeVisible();
  await page.locator('.history__item').first().click();
  await check('History');
  await page.getByRole('button', { name: 'Close' }).click();

  // The sticker picker.
  const add = page.getByRole('button', { name: /^Add a sticker to Mon \d+$/ });
  if (await add.isVisible()) await add.click();
  else {
    await page.getByRole('button', { name: /^Mon/ }).click();
    await page.getByRole('button', { name: /^Add a sticker to Monday/ }).click();
  }
  await expect(page.locator('.sticker-grid__item').first()).toBeVisible();
  await check('Stickers');

  // The font picker.
  await page.goto(`/#/diary/${id}/settings`);
  await page.getByRole('button', { name: /Change the font for what you type/ }).click();
  await expect(page.locator('.font-chooser__item').first()).toBeVisible();
  await page.locator('.font-chooser__item').first().click();
  await expect(page.locator('.font-chooser__sample')).toBeVisible();
  await check('Fonts');

  expect(problems).toEqual([]);
});

test('the tour and Recently deleted: named, big enough, and no sideways scroll', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const gone = await makeDiary(request, { title: `E2E a11y gone ${Date.now()}` });
  await deleteDiary(request, gone);
  try {
    await login(page);
    await page.evaluate(() => localStorage.removeItem('pd-tour-seen'));
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Welcome to your photo diary' })).toBeVisible();
    await page.getByRole('button', { name: /Show recently deleted diaries/ }).click();
    await expect(page.getByRole('button', { name: /^Bring back / }).first()).toBeVisible();
    await page.waitForTimeout(400);
    const { out, inspected } = await sweep(page);
    expect(inspected).toBeGreaterThan(0);
    expect(out.map((p) => `${p.what} ${p.problem}`)).toEqual([]);
    await page.getByRole('button', { name: 'Skip the tour' }).click();
  } finally {
    await page.evaluate(() => localStorage.setItem('pd-tour-seen', '1')).catch(() => undefined);
  }
});
