/**
 * The address after the # says which screen is showing, so Back and Forward, reloads and a page opened from another
 * device all land in the right place. No library: there are only a handful of screens.
 */
export type Route =
  | { name: 'diaries' }
  | { name: 'diary'; id: string }
  | { name: 'week'; id: string; week: number }
  /** A wall calendar's month, 1 to 12 (DD-33). */
  | { name: 'month'; id: string; month: number }
  | { name: 'cover'; id: string }
  | { name: 'back'; id: string }
  | { name: 'front'; id: string }
  | { name: 'dates'; id: string }
  | { name: 'schools'; id: string }
  | { name: 'export'; id: string }
  | { name: 'settings'; id: string }
  | { name: 'checklist'; id: string }
  | { name: 'app' }
  | { name: 'backup' }
  | { name: 'account' }
  | { name: 'lists' }
  | { name: 'gallery'; album?: string }
  | { name: 'admin' }
  /** `topic: 'calendar'` is how to print a wall calendar (DD-33); without it, the diary. */
  | { name: 'help'; topic?: 'calendar' }
  | { name: 'debug' };

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts.length === 0) return { name: 'diaries' };
  if (parts[0] === 'app') return { name: 'app' };
  if (parts[0] === 'debug') return { name: 'debug' };
  if (parts[0] === 'backup') return { name: 'backup' };
  if (parts[0] === 'account') return { name: 'account' };
  if (parts[0] === 'admin') return { name: 'admin' };
  if (parts[0] === 'lists') return { name: 'lists' };
  if (parts[0] === 'gallery') {
    if (parts[1] === 'album' && parts[2] && ID.test(parts[2]))
      return { name: 'gallery', album: parts[2] };
    return { name: 'gallery' };
  }
  if (parts[0] === 'help')
    return parts[1] === 'calendar' ? { name: 'help', topic: 'calendar' } : { name: 'help' };
  if (parts[0] === 'diary' && parts[1] && ID.test(parts[1])) {
    const id = parts[1];
    const sub = parts[2];
    if (!sub) return { name: 'diary', id };
    if (sub === 'week') {
      const week = Number(parts[3]);
      if (Number.isInteger(week) && week >= 1 && week <= 60) return { name: 'week', id, week };
      return { name: 'diary', id };
    }
    if (sub === 'month') {
      const month = Number(parts[3]);
      if (Number.isInteger(month) && month >= 1 && month <= 12) return { name: 'month', id, month };
      return { name: 'diary', id };
    }
    if (
      sub === 'cover' ||
      sub === 'back' ||
      sub === 'front' ||
      sub === 'dates' ||
      sub === 'schools' ||
      sub === 'export' ||
      sub === 'settings' ||
      sub === 'checklist'
    )
      return { name: sub, id };
    return { name: 'diary', id };
  }
  return { name: 'diaries' };
}

export function routeHash(r: Route): string {
  switch (r.name) {
    case 'diaries':
      return '#/';
    case 'app':
      return '#/app';
    case 'debug':
      return '#/debug';
    case 'backup':
      return '#/backup';
    case 'account':
      return '#/account';
    case 'admin':
      return '#/admin';
    case 'lists':
      return '#/lists';
    case 'gallery':
      return r.album ? `#/gallery/album/${r.album}` : '#/gallery';
    case 'help':
      return r.topic === 'calendar' ? '#/help/calendar' : '#/help/print';
    case 'diary':
      return `#/diary/${r.id}`;
    case 'week':
      return `#/diary/${r.id}/week/${r.week}`;
    case 'month':
      return `#/diary/${r.id}/month/${r.month}`;
    default:
      return `#/diary/${r.id}/${r.name}`;
  }
}

export const diaryIdOf = (r: Route): string | undefined => ('id' in r ? r.id : undefined);
