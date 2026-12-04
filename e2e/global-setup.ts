import fs from 'node:fs';
import path from 'node:path';
import { request } from '@playwright/test';
import { signInAdmin } from './helpers.js';
import { compose } from './stack.js';

export const AUTH_FILE = path.resolve(import.meta.dirname, '.auth', 'state.json');

export default async function setup(): Promise<void> {
  compose('up', '-d', '--build', '--wait');
  // Log in once; the tests share the cookie (the ones about logging in start without it).
  fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
  const ctx = await request.newContext({ baseURL: 'http://localhost:8088' });
  await signInAdmin(ctx);
  // Name the test browser's device, so the tests are never asked to.
  const me = (await (await ctx.get('/api/session')).json()) as { device: { id: string } };
  await ctx.patch(`/api/devices/${me.device.id}`, { data: { name: 'Test browser' } });
  await ctx.storageState({ path: AUTH_FILE });
  await ctx.dispose();
  // The first-run tour is for a new browser; the tests have already been shown around (the tour's own test clears this).
  const state = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8')) as { origins: unknown[] };
  state.origins = [
    {
      origin: 'http://localhost:8088',
      localStorage: [{ name: 'pd-tour-seen', value: '1' }],
    },
  ];
  fs.writeFileSync(AUTH_FILE, JSON.stringify(state));
}
