import fs from 'node:fs';
import path from 'node:path';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import sharp from 'sharp';

/** The test password lives in .env.dev (git-ignored), as the dev stack's own settings do. */
export function appPassword(): string {
  if (process.env.APP_PASSWORD) return process.env.APP_PASSWORD;
  const file = path.resolve(import.meta.dirname, '..', '.env.dev');
  const line = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .find((l) => l.startsWith('APP_PASSWORD='));
  if (!line) throw new Error('APP_PASSWORD is not set in .env.dev.');
  return line.slice('APP_PASSWORD='.length).trim();
}

/** The test admin. Its password is made up from the dev password at run time, so nothing new is kept in a file. */
export const E2E_ADMIN = 'Admin';
export function adminPassword(): string {
  return process.env.E2E_ADMIN_PASSWORD ?? `${appPassword()}-e2e`;
}

/**
 * Signs a request context in as the test admin. On a data folder with no accounts yet it makes the admin first,
 * using the old shared password once (exactly what a real first start does).
 */
export async function signInAdmin(request: APIRequestContext): Promise<void> {
  const state = (await (await request.get('/api/setup-state')).json()) as { needsSetup: boolean };
  const res = state.needsSetup
    ? await request.post('/api/setup', {
        data: { bootstrapPassword: appPassword(), name: E2E_ADMIN, password: adminPassword() },
      })
    : await request.post('/api/login', {
        data: { name: E2E_ADMIN, password: adminPassword() },
      });
  expect(res.ok(), `signing in as ${E2E_ADMIN} (${res.status()})`).toBe(true);
}

/** Opens the app. Tests share one login (see global-setup); with no cookie this types the name and password instead. */
export async function login(page: Page): Promise<void> {
  await page.goto('/');
  const password = page.getByLabel('Password', { exact: true });
  const heading = page.getByRole('heading', { name: 'My diaries' });
  await expect(password.or(heading)).toBeVisible();
  if (await password.isVisible()) {
    await page.getByLabel('Name', { exact: true }).fill(E2E_ADMIN);
    await password.fill(adminPassword());
    await page.getByRole('button', { name: 'Log in' }).click();
  }
  await expect(heading).toBeVisible();
  // A new device is asked for a name once; the tests don't need one.
  const notNow = page.getByRole('button', { name: 'Not now' });
  if (await notNow.isVisible()) await notNow.click();
}

/** A logged-in request context for setting up and cleaning up through the API. */
export async function apiLogin(request: APIRequestContext): Promise<void> {
  await signInAdmin(request);
}

export async function makeDiary(
  request: APIRequestContext,
  o: { title: string; year?: number; orientation?: 'portrait' | 'landscape' },
): Promise<string> {
  const res = await request.post('/api/diaries', {
    data: {
      year: o.year ?? 2031,
      startMonth: 1,
      orientation: o.orientation ?? 'portrait',
      title: o.title,
      themeId: 'classic',
    },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

export async function deleteDiary(request: APIRequestContext, id: string): Promise<void> {
  await request.delete(`/api/diaries/${id}`);
}

/** A plain coloured JPEG of a given shape. */
export async function jpeg(width: number, height: number, name: string) {
  const buffer = await sharp({
    create: { width, height, channels: 3, background: { r: 120, g: 160, b: 130 } },
  })
    .jpeg()
    .toBuffer();
  return { name, mimeType: 'image/jpeg', buffer };
}

type ListDoc<T> = { id: string; rev: number; data: T | null };

/** The documents of this account's lists of one kind (birthdays or school calendars). */
async function listDocs<T>(
  request: APIRequestContext,
  kind: 'birthdays' | 'schools',
): Promise<ListDoc<T>[]> {
  const lists = (
    (await (await request.get('/api/lists')).json()) as { lists: { id: string; kind: string }[] }
  ).lists.filter((l) => l.kind === kind);
  const out: ListDoc<T>[] = [];
  for (const l of lists) {
    const d = (await (await request.get(`/api/docs/list:${l.id}`)).json()) as {
      rev: number;
      data: T | null;
    };
    out.push({ id: l.id, rev: d.rev, data: d.data });
  }
  return out;
}

/** Every birthday in this account's lists. */
export async function allBirthdays(
  request: APIRequestContext,
): Promise<{ name: string; month: number; day: number; id: string }[]> {
  type B = { name: string; month: number; day: number; id: string };
  return (await listDocs<{ items: B[] }>(request, 'birthdays')).flatMap((d) => d.data?.items ?? []);
}

/** Every school calendar in this account's lists. */
export async function allCalendars(
  request: APIRequestContext,
): Promise<{ name: string; year: number; terms: { start: string; end: string }[] }[]> {
  type C = { name: string; year: number; terms: { start: string; end: string }[] };
  return (await listDocs<{ calendars: C[] }>(request, 'schools')).flatMap(
    (d) => d.data?.calendars ?? [],
  );
}

/** A test removes the birthdays it made (their names start with `prefix`), so they don't pile up in the list. */
export async function removeBirthdays(request: APIRequestContext, prefix: string): Promise<void> {
  for (const d of await listDocs<{ items: { name: string }[] }>(request, 'birthdays')) {
    let doc = d;
    for (let tries = 0; tries < 5; tries++) {
      const items = doc.data?.items ?? [];
      const keep = items.filter((b) => !b.name.startsWith(prefix));
      if (keep.length === items.length) break;
      const put = await request.put(`/api/docs/list:${d.id}`, {
        headers: { 'If-Match': String(doc.rev) },
        data: { data: { ...doc.data, items: keep } },
      });
      if (put.ok()) break; // otherwise another test saved first: read again and retry
      const again = (await (await request.get(`/api/docs/list:${d.id}`)).json()) as {
        rev: number;
        data: typeof doc.data;
      };
      doc = { id: d.id, rev: again.rev, data: again.data };
    }
  }
}

/** A test removes the school calendars it made (names start with `prefix`). `year` is kept for older callers. */
export async function removeCalendars(
  request: APIRequestContext,
  _year: number,
  prefix: string,
): Promise<void> {
  for (const d of await listDocs<{ calendars: { name: string }[] }>(request, 'schools')) {
    let doc = d;
    for (let tries = 0; tries < 5; tries++) {
      const all = doc.data?.calendars ?? [];
      const keep = all.filter((c) => !c.name.startsWith(prefix));
      if (keep.length === all.length) break;
      const put = await request.put(`/api/docs/list:${d.id}`, {
        headers: { 'If-Match': String(doc.rev) },
        data: { data: { ...doc.data, calendars: keep } },
      });
      if (put.ok()) break;
      const again = (await (await request.get(`/api/docs/list:${d.id}`)).json()) as {
        rev: number;
        data: typeof doc.data;
      };
      doc = { id: d.id, rev: again.rev, data: again.data };
    }
  }
}

/** Makes a wall calendar through the API (DD-33): the sheets are A4 or A3, so its pages are A5 or A4 landscape. */
export async function makeCalendar(
  request: APIRequestContext,
  o: { title: string; year?: number; sheet?: 'A4' | 'A3' },
): Promise<string> {
  const res = await request.post('/api/diaries', {
    data: {
      kind: 'calendar',
      year: o.year ?? 2031,
      sheet: o.sheet ?? 'A4',
      title: o.title,
      themeId: 'classic',
    },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}
