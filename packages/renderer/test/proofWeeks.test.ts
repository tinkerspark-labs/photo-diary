import { describe, expect, it } from 'vitest';
import {
  buildDemoDoc,
  buildWeeks,
  suggestProofWeeks,
  weekFacts,
  type WeekFacts,
} from '../src/index.js';

const f = (week: number, o: Partial<WeekFacts> = {}): WeekFacts => ({
  week,
  hasPhoto: false,
  busyness: 0,
  ...o,
});

describe('which weeks go in a proof', () => {
  it('always starts with week 1, then the busiest week, then a week with a different photo shape', () => {
    const facts = [
      f(1, { hasPhoto: true, shape: 'portrait', busyness: 10 }),
      f(2, { hasPhoto: true, shape: 'portrait', busyness: 30 }),
      f(3, { hasPhoto: true, shape: 'portrait', busyness: 400 }),
      f(4, { hasPhoto: true, shape: 'landscape', busyness: 20 }),
      f(5, { hasPhoto: true, shape: 'portrait' }),
    ];
    expect(suggestProofWeeks(facts, 3)).toEqual([1, 3, 4]);
    expect(suggestProofWeeks(facts, 2)).toEqual([1, 3]);
    expect(suggestProofWeeks(facts, 1)).toEqual([1]);
  });

  it('fills the slots with the next weeks that have photos when nothing stands out', () => {
    const facts = [f(1), f(2), f(3, { hasPhoto: true }), f(4), f(5, { hasPhoto: true })];
    expect(suggestProofWeeks(facts, 3)).toEqual([1, 3, 5]);
  });

  it('works for a diary with almost nothing in it, never repeating a week', () => {
    expect(suggestProofWeeks([f(1), f(2), f(3)], 3)).toEqual([1, 2, 3]);
    expect(suggestProofWeeks([f(1)], 3)).toEqual([1]);
    expect(suggestProofWeeks([], 3)).toEqual([]);
    expect(suggestProofWeeks([f(1), f(2)], 0)).toEqual([]);
  });

  it('when week 1 has no photo, a different shape is judged against the first photo that has one', () => {
    const facts = [
      f(1),
      f(2, { hasPhoto: true, shape: 'landscape' }),
      f(3, { hasPhoto: true, shape: 'portrait' }),
    ];
    expect(suggestProofWeeks(facts, 3)).toEqual([1, 2, 3]);
    expect(suggestProofWeeks(facts, 2)).toEqual([1, 3]);
  });

  it('never gives more than three, in week order', () => {
    const facts = Array.from({ length: 10 }, (_, i) =>
      f(i + 1, { hasPhoto: true, shape: 'portrait', busyness: i }),
    );
    const out = suggestProofWeeks(facts, 9);
    expect(out).toHaveLength(3);
    expect([...out].sort((a, b) => a - b)).toEqual(out);
  });
});

describe('birthdays count towards a busy week', () => {
  it('a week with a birthday and its photo is busier than an empty one', () => {
    const doc = buildDemoDoc();
    const plain = { ...doc, birthdays: [], events: [], weeks: {} };
    const day = buildWeeks(doc.year, doc.startMonth)[4]!.days[2]!;
    const withBirthday = {
      ...plain,
      birthdays: [
        {
          id: 'b1',
          name: 'Anna',
          month: Number(day.slice(5, 7)),
          day: Number(day.slice(8, 10)),
          photo: { imageId: 'i_x', shape: 'round' as const, focus: { x: 50, y: 50 } },
        },
      ],
    };
    const a = weekFacts(plain, () => undefined)[4]!.busyness;
    const b = weekFacts(withBirthday, () => undefined)[4]!.busyness;
    expect(b).toBeGreaterThan(a);
    expect(
      weekFacts(
        { ...withBirthday, settings: { ...withBirthday.settings, showBirthdayPhotos: false } },
        () => undefined,
      )[4]!.busyness,
    ).toBeLessThan(b);
  });
});

describe('the facts about a diary', () => {
  it('count typed words, small pictures and events, and read the photo shape from its size', () => {
    const doc = buildDemoDoc();
    const facts = weekFacts(doc, () => ({ width: 3000, height: 2000 }));
    expect(facts).toHaveLength(53);
    expect(facts[0]).toMatchObject({ week: 1, hasPhoto: true, shape: 'landscape' });
    expect(facts.find((x) => x.busyness > 100)).toBeTruthy(); // the demo week with typed days and a sticker
    expect(weekFacts(doc, () => undefined)[0]!.shape).toBeUndefined();
  });
});
