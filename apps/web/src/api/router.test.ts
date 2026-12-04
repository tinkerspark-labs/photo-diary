import { describe, expect, it } from 'vitest';
import { parseRoute, routeHash, type Route } from './router.js';

describe('router', () => {
  const routes: Route[] = [
    { name: 'diaries' },
    { name: 'diary', id: 'd_abc' },
    { name: 'week', id: 'd_abc', week: 12 },
    { name: 'month', id: 'd_abc', month: 12 },
    { name: 'cover', id: 'd_abc' },
    { name: 'dates', id: 'd_abc' },
    { name: 'schools', id: 'd_abc' },
    { name: 'export', id: 'd_abc' },
    { name: 'checklist', id: 'd_abc' },
    { name: 'app' },
    { name: 'backup' },
    { name: 'account' },
    { name: 'admin' },
    { name: 'help' },
    { name: 'help', topic: 'calendar' },
  ];
  it.each(routes)('round trips %o', (r) => expect(parseRoute(routeHash(r))).toEqual(r));
  it('sends rubbish home instead of showing a broken screen', () => {
    for (const h of [
      '#/diary/',
      '#/diary/a b',
      '#/nonsense',
      '#/diary/d1/week/0',
      '#/diary/d1/week/x',
      '#/diary/d1/month/0',
      '#/diary/d1/month/13',
      '#/diary/d1/month/x',
      '#/diary/d1/zzz',
    ])
      expect(['diaries', 'diary']).toContain(parseRoute(h).name);
  });
  it('treats no hash as the diaries list', () =>
    expect(parseRoute('')).toEqual({ name: 'diaries' }));
});
