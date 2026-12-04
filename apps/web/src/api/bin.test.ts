import { describe, expect, it } from 'vitest';
import { binWording } from './bin.js';

const now = new Date('2026-12-10T10:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000 - 1000).toISOString();

describe('binWording', () => {
  it('says today, yesterday and days ago, with the days left', () => {
    expect(binWording(ago(0), now)).toBe('Deleted today. It can be brought back for 30 more days.');
    expect(binWording(ago(1), now)).toBe(
      'Deleted yesterday. It can be brought back for 29 more days.',
    );
    expect(binWording(ago(12), now)).toBe(
      'Deleted 12 days ago. It can be brought back for 18 more days.',
    );
  });
  it('says one more day, and never counts below zero', () => {
    expect(binWording(ago(29), now)).toContain('for 1 more day.');
    expect(binWording(ago(45), now)).toBe('Deleted 45 days ago. It will be removed soon.');
  });
  it('is empty without a date', () => {
    expect(binWording(null, now)).toBe('');
  });
});
