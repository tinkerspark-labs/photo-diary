import { buildWeeks } from './calendar.js';
import type { DiaryDoc } from './model.js';
import { shapeOf, type Shape } from './layout/photo.js';

/** What the proof's week chooser needs to know about a week. */
export interface WeekFacts {
  week: number;
  hasPhoto: boolean;
  /** How much is on the page: typed characters, plus a weight for each small picture and event. */
  busyness: number;
  /** The week photo's shape, when it has one and its size is known. */
  shape?: Shape;
}

/** A small picture or an event takes about this many characters' worth of room on a day. */
const PICTURE_WEIGHT = 40;
const EVENT_WEIGHT = 20;

/**
 * The facts about every week of a diary. `photoSize` gives a photo's size in pixels (the browser reads it from the
 * photo library); a photo whose size isn't known has no shape.
 */
export function weekFacts(
  doc: DiaryDoc,
  photoSize: (imageId: string) => { width: number; height: number } | undefined,
): WeekFacts[] {
  return buildWeeks(doc.year, doc.startMonth).map((w) => {
    const c = doc.weeks[w.n];
    let busyness = (c?.caption ?? '').length;
    for (const d of Object.values(c?.days ?? {})) {
      busyness +=
        (d?.text ?? '').length +
        ((d?.stickers?.length ?? 0) + (d?.marks?.length ?? 0)) * PICTURE_WEIGHT;
    }
    busyness += doc.events.filter((e) => w.days.includes(e.date)).length * EVENT_WEIGHT;
    // Birthdays on these days, and their small photos, fill a day too.
    for (const b of doc.birthdays) {
      const on = w.days.some(
        (d) => Number(d.slice(5, 7)) === b.month && Number(d.slice(8, 10)) === b.day,
      );
      if (on)
        busyness +=
          EVENT_WEIGHT + (b.photo && doc.settings.showBirthdayPhotos ? PICTURE_WEIGHT : 0);
    }
    const size = c?.photo ? photoSize(c.photo.imageId) : undefined;
    return {
      week: w.n,
      hasPhoto: !!c?.photo,
      busyness,
      shape: size ? shapeOf(size.width, size.height) : undefined,
    };
  });
}

/**
 * Which weeks go in a proof (DD-17), `slots` of them (1 to 3), in week order. First week 1, so the start of the
 * diary is always seen; then the busiest week, to see a full page of writing; then a week whose photo is a
 * different shape from week 1's, to see both kinds of photo page. Any slots left are filled with the next
 * weeks that have a photo, then the next weeks of all.
 */
export function suggestProofWeeks(facts: readonly WeekFacts[], slots: number): number[] {
  const n = Math.max(0, Math.min(3, Math.floor(slots)));
  if (n === 0 || facts.length === 0) return [];
  const chosen: number[] = [];
  const take = (w: WeekFacts | undefined) => {
    if (w && chosen.length < n && !chosen.includes(w.week)) chosen.push(w.week);
  };
  const first = facts[0]!;
  take(first);
  const busiest = [...facts]
    .filter((f) => f.busyness > 0)
    .sort((a, b) => b.busyness - a.busyness || a.week - b.week)[0];
  take(busiest);
  const baseShape = first.shape ?? facts.find((f) => f.shape)?.shape;
  if (baseShape)
    take(facts.find((f) => f.shape && f.shape !== baseShape && !chosen.includes(f.week)));
  for (const f of facts) if (f.hasPhoto) take(f);
  for (const f of facts) take(f);
  return chosen.sort((a, b) => a - b);
}
