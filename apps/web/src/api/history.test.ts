import { describe, expect, it } from 'vitest';
import { previousVersion, whenLabel } from './history.js';

const v = (rev: number) => ({ rev, savedAt: '2026-11-18T05:00:00.000Z', device: null });

describe('previousVersion', () => {
  it('is the one just before the current revision', () => {
    expect(previousVersion([v(3), v(2), v(1)], 3)?.rev).toBe(2);
    expect(previousVersion([v(3), v(2), v(1)], 2)?.rev).toBe(1);
  });
  it('is nothing when there is no earlier version', () => {
    expect(previousVersion([v(1)], 1)).toBeUndefined();
    expect(previousVersion([], 0)).toBeUndefined();
    expect(previousVersion([v(2), v(1)], 9)).toBeUndefined();
  });
});

describe('whenLabel', () => {
  it('says Today for the same day', () => {
    const now = new Date('2026-11-18T06:00:00.000Z');
    expect(whenLabel('2026-11-18T05:00:00.000Z', now)).toMatch(/^Today, /);
  });
  it('names the day otherwise', () => {
    const now = new Date('2026-12-01T06:00:00.000Z');
    expect(whenLabel('2026-11-18T05:00:00.000Z', now)).toMatch(/Nov/);
  });
});
