/**
 * Which library photos does a document use? Walks the document's JSON for the places a photo id can
 * sit, so "is this photo in use?" (G-10) is a query, not a guess. Only ids are ever stored in
 * documents, never picture data (G-09).
 */
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function extractImageIds(data: unknown): string[] {
  const ids = new Set<string>();
  const add = (v: unknown) => {
    if (isObj(v) && typeof v.imageId === 'string' && v.imageId) ids.add(v.imageId);
  };
  if (!isObj(data)) return [];
  // Week: the photo, and the pictures in each day.
  add(data.photo);
  if (isObj(data.days)) {
    for (const day of Object.values(data.days)) {
      if (isObj(day) && Array.isArray(day.stickers)) day.stickers.forEach(add);
    }
  }
  // Settings: cover and back-cover photos.
  if (isObj(data.cover)) add(data.cover.photo);
  if (isObj(data.back)) add(data.back.photo);
  // Birthdays: the photo of each person.
  if (Array.isArray(data.items)) {
    for (const item of data.items) if (isObj(item)) add(item.photo);
  }
  return [...ids];
}
