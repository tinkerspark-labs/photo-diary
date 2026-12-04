import { describe, expect, it } from 'vitest';
import type { PageRef } from '@photo-diary/renderer';
import { groupFindings, whereOf } from './checklist.js';

const page = (kind: string, week?: number, n = 2): PageRef =>
  ({ number: n, side: 'verso', page: { kind, ...(week ? { week } : {}) } }) as unknown as PageRef;

describe('the checklist', () => {
  it('groups problems by what is wrong, in a steady order, each pointing at where to fix it', () => {
    const groups = groupFindings(
      [
        {
          ref: page('week-planner', 3),
          warnings: [
            {
              kind: 'text-truncated',
              message: 'Mon 4 Jan: the writing is too long for the space, so the end is cut off',
            },
          ],
        },
        {
          ref: page('week-photo', 2),
          warnings: [{ kind: 'missing-photo', message: 'Week 2 has no photo yet' }],
        },
        {
          ref: page('cover'),
          warnings: [
            {
              kind: 'orientation-mismatch',
              message:
                'Cover: this photo is wide and the page is tall, so about 54% of it is cut off. Drag to reposition, or tap Fit.',
            },
          ],
        },
      ],
      'd1',
    );
    expect(groups.map((g) => g.id)).toEqual(['no-photo', 'shape', 'writing']);
    expect(groups[0]!.items[0]).toMatchObject({
      where: 'Week 2',
      route: { name: 'week', id: 'd1', week: 2 },
    });
    expect(groups[1]!.items[0]).toMatchObject({
      where: 'Front cover',
      route: { name: 'cover', id: 'd1' },
    });
    expect(groups[2]!.items[0]!.message).toBe(
      'Mon 4 Jan: the writing is too long for the space, so the end is cut off',
    );
  });

  it('keeps the day in the words, so two days of one week are two items', () => {
    const w = (d: string) => ({
      kind: 'text-truncated' as const,
      message: `${d}: the writing is too long for the space, so the end is cut off`,
    });
    const groups = groupFindings(
      [{ ref: page('week-planner', 3), warnings: [w('Mon 4 Jan'), w('Wed 6 Jan')] }],
      'd1',
    );
    expect(groups[0]!.items.map((i) => i.message)).toEqual([
      'Mon 4 Jan: the writing is too long for the space, so the end is cut off',
      'Wed 6 Jan: the writing is too long for the space, so the end is cut off',
    ]);
  });

  it('lists a problem once even when two pages of the same week report it', () => {
    const w = {
      kind: 'low-resolution' as const,
      message: 'Week 4: this photo is small for the page, so it may print soft.',
    };
    const groups = groupFindings(
      [
        { ref: page('week-photo', 4), warnings: [w] },
        { ref: page('week-photo', 4), warnings: [w] },
      ],
      'd1',
    );
    expect(groups[0]!.items).toHaveLength(1);
  });

  it('is empty when nothing is wrong', () => {
    expect(groupFindings([{ ref: page('notes'), warnings: [] }], 'd1')).toEqual([]);
  });

  it('sends the pages with no editor of their own to a sensible place', () => {
    expect(whereOf(page('year-glance'), 'd1').route).toEqual({ name: 'dates', id: 'd1' });
    expect(whereOf(page('notes'), 'd1').route).toEqual({ name: 'diary', id: 'd1' });
  });
});
