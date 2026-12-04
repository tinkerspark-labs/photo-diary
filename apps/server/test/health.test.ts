import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

describe('/healthz', () => {
  it('answers ok without a login', async () => {
    process.env.NODE_ENV = 'test';
    const app = await buildApp();
    const res = await app.inject({ url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    await app.close();
  });
});
