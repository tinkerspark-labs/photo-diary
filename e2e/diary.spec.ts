import { expect, test, type Page } from '@playwright/test';
import {
  adminPassword,
  allBirthdays,
  allCalendars,
  deleteDiary,
  removeBirthdays,
  removeCalendars,
  jpeg,
  login,
  makeDiary,
} from './helpers.js';

// Each test makes its own diary (a far-off year, so it never touches real content) and deletes it afterwards.
let diaryId = '';
test.beforeEach(async ({ request }) => {
  diaryId = await makeDiary(request, { title: `E2E ${Date.now()}` });
});
test.afterEach(async ({ request }) => {
  await deleteDiary(request, diaryId);
});

const week = (n: number) => `/#/diary/${diaryId}/week/${n}`;

async function open(page: Page, n: number) {
  await login(page);
  await page.goto(week(n));
  await expect(page.getByRole('heading', { name: `Week ${n}` })).toBeVisible();
}

async function addPhotoToWeek(page: Page, file: Awaited<ReturnType<typeof jpeg>>) {
  await page.getByRole('button', { name: 'Choose a photo' }).click();
  await page.locator('input[type=file]').setInputFiles(file);
  await expect(page.getByText(/1 of 1 added/)).toBeVisible();
  // The library is shared by every test running at once, so pick this test's photo by its name.
  await page
    .getByRole('button', { name: new RegExp(`^${file.name}`) })
    .first()
    .click();
  await page.getByRole('button', { name: /^Use for week/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** Writes on a day: straight into its box on a laptop, through the day box on a phone. */
async function writeDay(page: Page, name: string, text: string) {
  const inline = page.getByLabel(new RegExp(`^${name} \\d+$`));
  if (await inline.isVisible()) {
    await inline.fill(text);
    return;
  }
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await page.getByLabel(/What’s happening on/).fill(text);
  await page.getByRole('button', { name: 'Done' }).click();
}

/** What is written on a day, whichever layout shows it. */
async function expectDay(page: Page, name: string, text: string) {
  const inline = page.getByLabel(new RegExp(`^${name} \\d+$`));
  const button = page.getByRole('button', { name: new RegExp(`^${name}`) });
  await expect(inline.or(button)).toBeVisible(); // the page may still be drawing after a reload
  if (await inline.isVisible()) await expect(inline).toHaveValue(text);
  else await expect(page.getByRole('button', { name: new RegExp(`^${name}`) })).toContainText(text);
}

/** How many pixels on the canvas are not paper white: proof that the real renderer drew something. */
const inkPixels = (page: Page) =>
  page
    .locator('.page-preview canvas')
    .first()
    .evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4)
        if (d[i]! < 235 || d[i + 1]! < 235 || d[i + 2]! < 235) n++;
      return n;
    });

test('add a photo to week 1, write on Monday, and it is still there after a reload', async ({
  page,
}) => {
  await open(page, 1);
  await addPhotoToWeek(page, await jpeg(1500, 2000, 'tall.jpg'));
  await writeDay(page, 'Mon', 'Dentist at 3');
  await expect(page.locator('.save-state')).toHaveText('Saved');
  await expect(page.locator('.page-preview canvas').first()).toBeVisible();
  await expect.poll(() => inkPixels(page)).toBeGreaterThan(1000);
  await page.reload();
  await expectDay(page, 'Mon', 'Dentist at 3');
  await expect(page.getByRole('img', { name: 'The photo for week 1' })).toBeVisible();
});

test('a wide photo on a tall page says so, and one tap fits the whole photo', async ({ page }) => {
  await open(page, 1);
  await addPhotoToWeek(page, await jpeg(3000, 2000, 'wide.jpg'));
  const notice = page.getByText(/is cut off\./).first();
  await expect(notice).toContainText('wide photo on a tall page');
  await page.getByRole('button', { name: 'Fit the whole photo' }).first().click();
  await expect(page.getByText(/wide photo on a tall page/)).toHaveCount(0);
});

test('photos go up five at a time, in order', async ({ page }) => {
  test.setTimeout(90_000); // the phone and laptop runs share one server, which takes two photos at a time
  await open(page, 1);
  const sizes: number[] = [];
  await page.route('**/api/images', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataBuffer()?.toString('latin1') ?? '';
      sizes.push((body.match(/name="file"/g) ?? []).length);
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Choose a photo' }).click();
  const files = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      jpeg(400 + i, 600, `IMG_${String(i + 1).padStart(3, '0')}.jpg`),
    ),
  );
  await page.locator('input[type=file]').setInputFiles(files);
  await expect(page.getByText(/12 of 12 added/)).toBeVisible({ timeout: 30_000 });
  expect(sizes).toEqual([5, 5, 2]);
});

test('the Back button closes the day box before it leaves the page', async ({ page }) => {
  await open(page, 1);
  test.skip(
    await page.getByLabel(/^Tue \d+$/).isVisible(),
    'On a laptop the days are written in place, with no day box.',
  );
  await page.getByRole('button', { name: /^Tue/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Week 1' })).toBeVisible();
});

test('two devices: the second save gets "Updated on another device", and Reapply keeps both changes', async ({
  page,
  browser,
}) => {
  await open(page, 1);
  const other = await browser.newContext();
  const phone = await other.newPage();
  await open(phone, 1);
  // Device one writes a caption and it saves.
  await page.getByLabel('Caption under the photo').fill('From the laptop');
  await expect(page.locator('.save-state')).toHaveText('Saved');
  // Device two (still on the old version) writes on Monday.
  await writeDay(phone, 'Mon', 'From the phone');
  await expect(
    phone.getByRole('alert').filter({ hasText: 'Updated on another device' }),
  ).toBeVisible({ timeout: 10_000 });
  await phone.getByRole('button', { name: 'Reapply my change' }).click();
  await expect(phone.locator('.save-state')).toHaveText('Saved');
  // Both changes are there, for anyone who loads it.
  await page.reload();
  await expect(page.getByLabel('Caption under the photo')).toHaveValue('From the laptop');
  await expectDay(page, 'Mon', 'From the phone');
  await other.close();
});

test('when the login runs out mid-edit nothing typed is lost', async ({ page, context }) => {
  await open(page, 1);
  // Keep a copy of the shared cookie's state out of this test: only this browser's cookie is cleared.
  await context.clearCookies(); // the session ends
  await page.getByLabel('Caption under the photo').fill('Typed after the session ended');
  await expect(page.getByRole('dialog', { name: 'Log in again' })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByLabel('Caption under the photo')).toHaveValue(
    'Typed after the session ended',
  );
  await page.getByLabel('Password').fill(adminPassword());
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.locator('.save-state')).toHaveText('Saved', { timeout: 10_000 });
  await page.reload();
  await expect(page.getByLabel('Caption under the photo')).toHaveValue(
    'Typed after the session ended',
  );
});

test('the week screen does not scroll sideways', async ({ page }) => {
  await open(page, 1);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('choose a look and the weekend layout, and they stay chosen', async ({ page }) => {
  await login(page);
  await page.goto(`/#/diary/${diaryId}/settings`);
  await expect(page.getByRole('heading', { name: 'Diary settings' })).toBeVisible();
  // Each look is shown, not just named.
  await expect(page.locator('.look canvas')).toHaveCount(32 + 2); // 16 looks x (cover + page) + 2 weekend layouts
  await page.getByRole('radio', { name: 'Blush' }).check();
  await page.getByRole('radio', { name: /Saturday and Sunday side by side/ }).check();
  await expect(page.locator('.save-state')).toHaveText('Saved');
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Blush' })).toBeChecked();
  await expect(page.getByRole('radio', { name: /Saturday and Sunday side by side/ })).toBeChecked();
});

test('the new diary form shows every look before it is chosen', async ({ page }) => {
  await login(page);
  await page.getByRole('button', { name: /^New/ }).click();
  await page.getByRole('button', { name: 'New weekly diary' }).click();
  await expect(page.getByRole('dialog').locator('.look canvas')).toHaveCount(32);
  await expect(page.getByRole('dialog').getByText('Classic')).toBeVisible();
});

test('on a laptop the days are written in place, with the page staying in view', async ({
  page,
}) => {
  await open(page, 1);
  test.skip(!(await page.getByLabel(/^Tue \d+$/).isVisible()), 'Laptop layout only.');
  const box = await page.locator('.editor-grid > :first-child').boundingBox();
  const day = await page.getByLabel(/^Sun \d+$/).boundingBox();
  // Sunday's box is reachable without scrolling the whole page, and beside the preview, not below it.
  expect(day!.y + day!.height).toBeLessThan(900);
  expect(day!.x).toBeGreaterThan(box!.x + box!.width - 1);
});

test('add a small photo to a day, make it square, and it stays after a reload', async ({
  page,
}) => {
  await open(page, 1);
  const wide = await page.getByLabel(/^Mon \d+$/).isVisible();
  if (wide) {
    await page.getByRole('button', { name: /Add a small photo to Mon/ }).click();
  } else {
    await page.getByRole('button', { name: /^Mon/ }).click();
    await page.getByRole('button', { name: /Add a small photo to Monday/ }).click();
  }
  await expect(page.getByRole('dialog', { name: /Photo for Mon/ })).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(await jpeg(800, 800, 'face.jpg'));
  await expect(page.getByText(/1 of 1 added/)).toBeVisible();
  await page
    .getByRole('button', { name: /^face\.jpg/ })
    .first()
    .click();
  await page.getByRole('button', { name: /^Use for Mon/ }).click();
  await expect(page.getByRole('dialog', { name: /Photo for Mon/ })).toHaveCount(0);
  const thumb = page.getByRole('img', { name: /small photo 1 on/ });
  await expect(thumb).toBeVisible();
  // Round to start with; choose square.
  await expect(page.getByRole('radio', { name: 'Round' })).toBeChecked();
  await page.getByRole('radio', { name: 'Square' }).check();
  await expect(page.locator('.save-state')).toHaveText('Saved');
  await expect(thumb).toHaveClass(/--square/);
  // What was saved: one small photo on Monday, square, with the middle in view.
  const saved = await page.request.get(
    `/api/docs/${encodeURIComponent(`diary:${diaryId}:week:1`)}`,
  );
  const week = (
    (await saved.json()) as {
      data: { days: Record<string, { stickers: { shape: string; focus: object }[] }> };
    }
  ).data;
  expect(week.days['0']!.stickers).toHaveLength(1);
  expect(week.days['0']!.stickers[0]).toMatchObject({ shape: 'square', focus: { x: 50, y: 50 } });
  await page.reload();
  if (!wide) await page.getByRole('button', { name: /^Mon/ }).click();
  await expect(page.getByRole('img', { name: /small photo 1 on/ })).toHaveClass(/--square/);
  // The library now chooses for the week again, not for the day (a bug caught here once).
  if (!wide) {
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Choose a photo' }).click();
  await expect(page.getByRole('dialog', { name: /Photo for week 1/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  if (!wide) await page.getByRole('button', { name: /^Mon/ }).click();
  // Take it off again.
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('img', { name: /small photo 1 on/ })).toHaveCount(0);
  await expect(page.locator('.save-state')).toHaveText('Saved');
});

test('the front cover: choose a layout, write the title, add a photo, and it stays', async ({
  page,
}) => {
  await login(page);
  await page.goto(`/#/diary/${diaryId}/cover`);
  await expect(page.getByRole('heading', { name: 'Front cover' })).toBeVisible();
  await expect(page.locator('.page-preview canvas')).toBeVisible();
  await page.getByRole('radio', { name: 'Photo in a frame' }).check();
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Our Year at the Lake');
  await page.getByRole('textbox', { name: 'Under the title' }).fill('2031');
  await page.getByRole('button', { name: 'Choose a photo' }).click();
  await page.locator('input[type=file]').setInputFiles(await jpeg(3000, 2000, 'cover-wide.jpg'));
  await expect(page.getByText(/1 of 1 added/)).toBeVisible();
  await page
    .getByRole('button', { name: /^cover-wide\.jpg/ })
    .first()
    .click();
  await page.getByRole('button', { name: /^Use for the cover/ }).click();
  await expect(page.getByRole('img', { name: 'The cover photo' })).toBeVisible();
  await expect(page.locator('.save-state')).toHaveText('Saved');
  const saved = await page.request.get(
    `/api/docs/${encodeURIComponent(`diary:${diaryId}:settings`)}`,
  );
  const settings = (
    (await saved.json()) as {
      data: { title: string; subtitle: string; cover: { layout: string; photo: { fit: string } } };
    }
  ).data;
  expect(settings).toMatchObject({
    title: 'Our Year at the Lake',
    subtitle: '2031',
    cover: { layout: 'framed', photo: { fit: 'fill' } },
  });
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
    'Our Year at the Lake',
  );
  await expect(page.getByRole('radio', { name: 'Photo in a frame' })).toBeChecked();
  // With no photo wanted, the photo controls go away.
  await page.getByRole('radio', { name: 'Title only' }).check();
  await expect(page.getByRole('heading', { name: 'Cover photo' })).toHaveCount(0);
  // The diary's name on My diaries follows the title once she has finished typing it.
  const list = await page.request.get('/api/diaries');
  const mine = ((await list.json()) as { diaries: { id: string; title: string }[] }).diaries.find(
    (d) => d.id === diaryId,
  );
  expect(mine!.title).toBe('Our Year at the Lake');
});

test('the back cover: a message and a photo, and it stays', async ({ page }) => {
  await login(page);
  await page.goto(`/#/diary/${diaryId}/back`);
  await expect(page.getByRole('heading', { name: 'Back cover', exact: true })).toBeVisible();
  await page
    .getByRole('textbox', { name: 'What the back cover says' })
    .fill('Made with love, 2031');
  await page.getByRole('radio', { name: 'Photo and words' }).check();
  await page.getByRole('button', { name: 'Choose a photo' }).click();
  await page.locator('input[type=file]').setInputFiles(await jpeg(2000, 3000, 'back-tall.jpg'));
  await expect(page.getByText(/1 of 1 added/)).toBeVisible();
  await page
    .getByRole('button', { name: /^back-tall\.jpg/ })
    .first()
    .click();
  await page.getByRole('button', { name: /^Use for the back cover/ }).click();
  await expect(page.getByRole('img', { name: 'The back cover photo' })).toBeVisible();
  await expect(page.locator('.save-state')).toHaveText('Saved');
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'What the back cover says' })).toHaveValue(
    'Made with love, 2031',
  );
  await expect(page.getByRole('radio', { name: 'Photo and words' })).toBeChecked();
});

test('belongs to: name, phone and address are saved and drawn', async ({ page }) => {
  await login(page);
  await page.goto(`/#/diary/${diaryId}/front`);
  await expect(page.getByRole('heading', { name: 'Belongs to' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Name' }).fill('Jess Morgan');
  await page.getByRole('textbox', { name: 'Phone' }).fill('0400 000 000');
  await page.getByRole('textbox', { name: 'Address' }).fill('12 Example Street\nCanberra ACT');
  await page.getByRole('spinbutton', { name: 'How many contact lines' }).fill('6');
  await expect(page.locator('.save-state')).toHaveText('Saved');
  const saved = await page.request.get(
    `/api/docs/${encodeURIComponent(`diary:${diaryId}:settings`)}`,
  );
  const fm = ((await saved.json()) as { data: { frontMatter: object } }).data.frontMatter;
  expect(fm).toEqual({
    owner: 'Jess Morgan',
    phone: '0400 000 000',
    address: ['12 Example Street', 'Canberra ACT'],
    contactLines: 6,
  });
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Address' })).toHaveValue(
    '12 Example Street\nCanberra ACT',
  );
});

test('print guides can be switched on above any preview, and stay on', async ({ page }) => {
  await open(page, 1);
  const box = page.getByRole('checkbox', { name: /Show print guides/ });
  await expect(box).not.toBeChecked();
  const before = await page
    .locator('.page-preview canvas')
    .first()
    .evaluate((c: HTMLCanvasElement) => c.toDataURL());
  await box.check();
  await expect
    .poll(() =>
      page
        .locator('.page-preview canvas')
        .first()
        .evaluate((c: HTMLCanvasElement) => c.toDataURL()),
    )
    .not.toBe(before);
  await page.goto(`/#/diary/${diaryId}/cover`);
  await expect(page.getByRole('checkbox', { name: /Show print guides/ })).toBeChecked();
  await page.getByRole('checkbox', { name: /Show print guides/ }).uncheck();
});

test('settings: cover on its own, notes pages, and the shape of the pages', async ({ page }) => {
  await login(page);
  await page.goto(`/#/diary/${diaryId}/settings`);
  await page.getByRole('radio', { name: 'Cover printed on its own' }).check();
  await page.getByRole('spinbutton', { name: /How many/ }).fill('6');
  await page.getByRole('radio', { name: 'Wide' }).check();
  await expect
    .poll(async () => {
      const r = await page.request.get('/api/diaries');
      const d = (
        (await r.json()) as {
          diaries: { id: string; coverMode: string; notesPages: number; orientation: string }[];
        }
      ).diaries.find((x) => x.id === diaryId)!;
      return `${d.coverMode} ${d.notesPages} ${d.orientation}`;
    })
    .toBe('separate 6 landscape');
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Cover printed on its own' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Wide' })).toBeChecked();
  // The cover editor finds the cover in the separate cover file.
  await page.goto(`/#/diary/${diaryId}/cover`);
  await expect(page.locator('.page-preview canvas')).toBeVisible();
});

/**
 * Waits until everything is saved. Birthdays are shared by every diary, and the phone and laptop runs edit them
 * at the same moment, so a save can meet "Updated on another device": press Reapply, as a person would.
 */
async function savedEventually(page: Page) {
  await expect(async () => {
    const reapply = page.getByRole('button', { name: 'Reapply my change' });
    if (await reapply.isVisible()) await reapply.click();
    await expect(page.locator('.save-state')).toHaveText('Saved', { timeout: 2000 });
    await expect(reapply).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 20_000 });
}

test.describe('dates', () => {
  const dates = (id: string) => `/#/diary/${id}/dates`;
  const LEAP = () => `Leap ${diaryId.slice(-6)}`; // birthdays are shared, so each test uses its own name
  test.afterEach(async ({ request }) => {
    await removeBirthdays(request, 'Leap ');
  });

  test('add a birthday (including 29 February) and an event, and they are saved', async ({
    page,
  }) => {
    await login(page);
    await page.goto(dates(diaryId));
    await expect(page.getByRole('heading', { name: 'Dates', exact: true })).toBeVisible();
    // 30 February is refused in plain words; 29 February is a real birthday.
    await page.locator('#b-name').fill(LEAP());
    await page.locator('#b-month').selectOption('2');
    await page.locator('#b-day').fill('30');
    await expect(page.getByText('February doesn’t have a day 30.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add birthday' })).toBeDisabled();
    await page.locator('#b-day').fill('29');
    await page.getByRole('button', { name: 'Add birthday' }).click();
    await expect
      .poll(() =>
        page
          .locator('input[id^=bn-]')
          .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)),
      )
      .toContain(LEAP());
    // The day box can be cleared and retyped (it does not snap back while she types).
    const mineRow = page.locator('.item-card', { has: page.locator(`input[value="${LEAP()}"]`) });
    await mineRow.locator('input[id^=bd-]').fill('');
    await mineRow.locator('input[id^=bd-]').fill('28');
    await expect(mineRow.locator('input[id^=bd-]')).toHaveValue('28');
    await page.getByRole('tab', { name: 'Events' }).click();
    await page.locator('#e-date').fill('2031-03-20');
    await page.getByRole('textbox', { name: 'What’s on' }).first().fill('School fair');
    await page.getByRole('button', { name: 'Add event' }).click();
    await savedEventually(page);
    // The birthday list saves a moment after the events do: wait for it rather than reading once.
    await expect
      .poll(async () => (await allBirthdays(page.request)).find((x) => x.name === LEAP())?.day)
      .toBe(28);
    const items = await allBirthdays(page.request);
    const mine = items.find((x) => x.name === LEAP())!;
    expect(mine).toMatchObject({ month: 2, day: 28 });
    expect(mine.id).toMatch(/^b_[a-f0-9]{12}$/); // the server made the id (G-16)
    const e = await page.request.get(`/api/docs/${encodeURIComponent(`diary:${diaryId}:events`)}`);
    const events = (
      (await e.json()) as { data: { items: { date: string; text: string; id: string }[] } }
    ).data.items;
    expect(events).toEqual([expect.objectContaining({ date: '2031-03-20', text: 'School fair' })]);
    expect(events[0]!.id).toMatch(/^e_/);
    // Tidy up: this birthday is shared by every diary, so it must not stay behind.
    await page.getByRole('tab', { name: 'Birthdays' }).click();
    await page.getByRole('button', { name: `Remove ${LEAP()}` }).click();
    await page.getByRole('button', { name: `Yes, remove ${LEAP()}` }).click();
    await savedEventually(page);
    const left = await allBirthdays(page.request);
    expect(left.some((x) => x.name === LEAP())).toBe(false);
  });

  test('the holidays note says when the data was checked in an Australian date', async ({
    page,
    request,
  }) => {
    const id2027 = await makeDiary(request, { title: `Holidays ${Date.now()}`, year: 2027 });
    try {
      await login(page);
      await page.goto(dates(id2027));
      await page.getByRole('tab', { name: 'Holidays' }).click();
      await expect(page.getByText(/checked on \d{1,2} [A-Z][a-z]{2} \d{4}\./)).toBeVisible();
    } finally {
      await deleteDiary(request, id2027);
    }
  });

  test('a holiday can be left off a diary', async ({ page }) => {
    await login(page);
    await page.goto(dates(diaryId));
    await page.getByRole('tab', { name: 'Holidays' }).click();
    // Diary years with no built-in data say so rather than guessing (G-12).
    await expect(page.getByText('No holiday data for 2031.')).toBeVisible();
    await page.getByRole('checkbox', { name: 'Show daylight saving changes' }).uncheck();
    await savedEventually(page);
    const s = await page.request.get(
      `/api/docs/${encodeURIComponent(`diary:${diaryId}:settings`)}`,
    );
    expect(((await s.json()) as { data: { showDst: boolean } }).data.showDst).toBe(false);
  });

  test('the dates file: problems are listed and nothing is added; a good file is previewed, then added', async ({
    page,
  }) => {
    await login(page);
    await page.goto(dates(diaryId));
    await page.getByRole('tab', { name: 'Dates file' }).click();
    const chooser = page.getByLabel('Add dates from a file');
    await chooser.setInputFiles({
      name: 'bad.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('type,date,text,extra\nevent,2031-02-30,Impossible day,\n'),
    });
    await expect(page.getByText('The file has problems, so nothing will be added.')).toBeVisible();
    await expect(page.getByText(/Line 2/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add these dates' })).toHaveCount(0);
    await chooser.setInputFiles({
      name: 'good.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'type,date,text,extra\nevent,2031-05-01,Picnic,\nevent,2031-06-01,Concert,\nowner,,Jess Morgan,\n',
      ),
    });
    await expect(page.getByText('This will add 0 birthdays and 2 events.')).toBeVisible();
    await page.getByRole('button', { name: 'Add these dates' }).click();
    await expect(page.getByText('Added 0 birthdays and 2 events.')).toBeVisible();
    await page.getByRole('tab', { name: 'Events' }).click();
    await expect(page.getByRole('textbox', { name: 'What’s on' }).nth(1)).toHaveValue('Picnic');
    const csv = await page.request.get(`/api/diaries/${diaryId}/dates.csv`);
    expect(await csv.text()).toContain('Concert');
  });
});

test('check before printing: lists what is missing and what is cut off, and each one leads to the fix', async ({
  page,
}) => {
  await open(page, 2);
  await addPhotoToWeek(page, await jpeg(3000, 2000, 'check-wide.jpg')); // wide photo, tall page
  await writeDay(page, 'Mon', 'An extremely long note. '.repeat(40));
  await expect(page.locator('.save-state')).toHaveText('Saved');
  await page.goto(`/#/diary/${diaryId}/checklist`);
  await expect(page.getByRole('heading', { name: 'Check before printing' })).toBeVisible();
  await expect(page.getByText(/things? to look at\./)).toBeVisible({ timeout: 30_000 });
  // Weeks with no photo, the cut-off photo, and the writing that doesn't fit are each listed.
  await expect(page.getByRole('heading', { name: /Pages with no photo/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Photos that are cut off/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Writing that doesn’t fit/ })).toBeVisible();
  // 2031 has no built-in holiday data, and the checklist says so rather than guessing (G-12).
  await expect(page.getByText(/no built-in holiday data for 2031/i)).toBeVisible();
  // A problem leads to the week where it is fixed.
  await page.getByRole('link', { name: /^Week 2 · .*the writing is too long/ }).click();
  await expect(page.getByRole('heading', { name: 'Week 2', exact: true })).toBeVisible();
});

test.describe('school terms', () => {
  const NAME = () => `E2E school ${diaryId.slice(-6)}`;
  test.afterEach(async ({ request }) => {
    await removeCalendars(request, 2031, 'E2E school');
    await removeCalendars(request, 2027, 'E2E school');
  });

  test('a blank calendar: add a term, a mistake is explained in plain words, and fixing it saves', async ({
    page,
  }) => {
    await login(page);
    await page.goto(`/#/diary/${diaryId}/schools`);
    await expect(page.getByRole('heading', { name: 'School terms' })).toBeVisible();
    await page.getByText('Add a school calendar').click();
    await page.locator('#sc-name-2031').fill(NAME());
    await page.getByRole('button', { name: 'Start blank' }).click();
    // Other tests share this person's lists, so work in the card with this test's own name.
    const card = page.locator('.item-card', { hasText: NAME() });
    await card.getByRole('button', { name: 'Edit dates' }).click();
    await card.getByRole('button', { name: 'Add term 1' }).click();
    await card.locator('input[id^=te-]').first().fill('2031-01-30');
    await card.locator('input[id^=ts-]').first().fill('2031-02-03');
    await expect(page.getByText('Term 1 ends before it starts')).toBeVisible();
    await card.locator('input[id^=te-]').first().fill('2031-04-04');
    await expect(page.getByText('Term 1 ends before it starts')).toHaveCount(0);
    await savedEventually(page);
    const cals = await allCalendars(page.request);
    expect(cals.find((c) => c.name === NAME())!.terms).toEqual([
      expect.objectContaining({ start: '2031-02-03', end: '2031-04-04' }),
    ]);
    // It is shown in this diary.
    const s = await page.request.get(
      `/api/docs/${encodeURIComponent(`diary:${diaryId}:settings`)}`,
    );
    const settings = ((await s.json()) as { data: { schoolCalendarIds: string[] } }).data;
    expect(settings.schoolCalendarIds).toHaveLength(1);
  });

  test('from the ACT dates: a changed term is compared with ACT, and Reset puts it back', async ({
    page,
    request,
  }) => {
    const y27 = await makeDiary(request, { title: 'E2E 2027', year: 2027 });
    try {
      await login(page);
      await page.goto(`/#/diary/${y27}/schools`);
      await page.getByText('Add a school calendar').click();
      await page.locator('#sc-name-2027').fill(NAME());
      await page.getByRole('button', { name: 'Start from the ACT public school dates' }).click();
      await page.getByRole('button', { name: 'Edit dates' }).first().click();
      await expect(
        page.getByText('These are the same as the ACT public school dates.'),
      ).toBeVisible();
      const start = page.locator('input[id^=ts-]').first();
      const original = await start.inputValue();
      const later = new Date(`${original}T00:00:00Z`);
      later.setUTCDate(later.getUTCDate() + 1);
      await start.fill(later.toISOString().slice(0, 10));
      await expect(page.getByText(/Term 1 starts 1 day later than ACT public/)).toBeVisible();
      await page.getByRole('button', { name: 'Reset to the ACT dates' }).click();
      await page.getByRole('button', { name: /Yes, replace my changes/ }).click();
      await expect(
        page.getByText('These are the same as the ACT public school dates.'),
      ).toBeVisible();
      await expect(page.locator('input[id^=ts-]').first()).toHaveValue(original);
      await savedEventually(page);
    } finally {
      await deleteDiary(request, y27);
    }
  });
});

test('an idle week editor does not keep redrawing the page', async ({ page }) => {
  await open(page, 1);
  const preview = page.locator('.page-preview').first();
  await expect(preview).toHaveAttribute('data-draws', /\d+/);
  await page.waitForTimeout(2000); // let the fonts and first drawing settle
  const before = await preview.getAttribute('data-draws');
  await page.waitForTimeout(1500);
  expect(await preview.getAttribute('data-draws')).toBe(before);
});

test('a photo added elsewhere still gets its crop controls here (the library is read again)', async ({
  page,
  request,
}) => {
  await open(page, 1);
  // Another device uploads a photo and puts it on week 1.
  const up = await request.post('/api/images', {
    multipart: { file: await jpeg(3000, 2000, 'elsewhere.jpg') },
  });
  const { results } = (await up.json()) as { results: { id: string }[] };
  const week = await request.get(`/api/docs/${encodeURIComponent(`diary:${diaryId}:week:1`)}`);
  const cur = (await week.json()) as { rev: number };
  const put = await request.put(`/api/docs/${encodeURIComponent(`diary:${diaryId}:week:1`)}`, {
    headers: { 'If-Match': String(cur.rev) },
    data: { data: { photo: { imageId: results[0]!.id, fit: 'fill', focus: { x: 50, y: 50 } } } },
  });
  expect(put.ok()).toBe(true);
  // This device picks it up on its next refresh (the window gets focus) and knows the photo's size.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('img', { name: 'The photo for week 1' })).toBeVisible();
  await expect(page.getByText(/wide photo on a tall page/)).toBeVisible();
});
