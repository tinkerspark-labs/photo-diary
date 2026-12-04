import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  NOTES_PAGES_MAX,
  NOTES_PAGES_MIN,
  actYear,
  actYearsAvailable,
  buildWeeks,
  isValidDate,
} from '@photo-diary/renderer';
import {
  binDiary,
  createDiary,
  getDiary,
  listDiaries,
  LockedError,
  patchDiary,
  restoreDiary,
  type Diary,
  type DiaryPatch,
} from '../db/diaries.js';
import {
  Conflict,
  currentSeq,
  getDoc,
  history,
  listChanged,
  putDoc,
  restoreDoc,
  MissingPhotos,
  revisionData,
} from '../db/docs.js';
import { allows, diaryRole, type Need } from '../db/access.js';
import { getAccount } from '../db/accounts.js';
import type { DbStore } from '../db/store.js';
import { labelOf } from './accounts.js';
import { guardDiary } from './guard.js';
import {
  canEditList,
  canReadList,
  effectiveLists,
  ensureDefaultLists,
  getList,
  listInfoFor,
  listRole,
} from '../db/lists.js';
import { MAX_DOC_BYTES, parseKey, validateContent, type ParsedKey } from './keys.js';

const bad = (reply: FastifyReply, code: number, message: string) =>
  reply.code(code).send({ error: message });

/** Which diary a key belongs to (null for the shared documents), after checking the diary exists and the week is in range. */
function owner(
  store: DbStore,
  req: FastifyRequest,
  p: ParsedKey,
  need: Need,
): { diaryId: string | null } | { error: string; code: number } {
  // A list (birthdays or school calendars) is the owner's, or shared; a diary that shows it lets its people look at it.
  if (p.kind === 'list') {
    const me = req.account!.id;
    if (!getList(store.db, p.listId) || !canReadList(store.db, me, p.listId))
      return { error: "That list isn't there.", code: 404 };
    if (need !== 'view' && !canEditList(store.db, me, p.listId))
      return {
        error: 'This list is shared with you to look at only, so it can’t be changed.',
        code: 403,
      };
    return { diaryId: null };
  }
  const d = getDiary(store.db, p.diaryId);
  const role = req.account ? diaryRole(store.db, req.account.id, p.diaryId) : undefined;
  if (!d || d.status === 'deleted' || !role) return { error: "That diary isn't there.", code: 404 };
  if (!allows(role, need))
    return {
      error: 'This diary is shared with you to look at only, so it can’t be changed.',
      code: 403,
    };
  // A diary has weeks and a wall calendar has months; each refuses the other's documents (DD-33).
  if (p.kind === 'week' && d.kind === 'calendar')
    return { error: 'A wall calendar has months, not weeks.', code: 400 };
  if (p.kind === 'month' && d.kind !== 'calendar')
    return { error: 'A diary has weeks, not months.', code: 400 };
  if (p.kind === 'week' && p.week > buildWeeks(d.year, d.startMonth).length)
    return { error: "That diary doesn't have that many weeks.", code: 400 };
  return { diaryId: p.diaryId };
}

const shiftYear = (date: string, to: number, from: number) => {
  const next = `${Number(date.slice(0, 4)) + (to - from)}${date.slice(4)}`;
  return isValidDate(next) ? next : undefined;
};

export function registerRoutes(app: FastifyInstance, store: DbStore) {
  const device = labelOf;

  // ---- diaries
  app.get('/api/diaries', async (req) => ({
    diaries: listDiaries(store.db, req.account!.id),
    bin:
      (req.query as { bin?: string }).bin === '1'
        ? listDiaries(store.db, req.account!.id, { deleted: true })
        : undefined,
    seq: currentSeq(store.db),
  }));

  app.post('/api/diaries', async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const year = Number(b.year);
    const startMonth = b.startMonth === undefined ? 1 : Number(b.startMonth);
    if (!Number.isInteger(year) || year < 2020 || year > 2100)
      return bad(reply, 400, 'Choose a year between 2020 and 2100.');
    // A wall calendar always runs January to December, so it has no start month to check.
    if (
      b.kind !== 'calendar' &&
      (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12)
    )
      return bad(reply, 400, 'Choose a start month from 1 to 12.');
    const calendar = b.kind === 'calendar';
    if (b.kind !== undefined && b.kind !== 'diary' && !calendar)
      return bad(reply, 400, 'Choose a diary or a wall calendar.');
    // A wall calendar is printed on A4 or A3 sheets folded in half, so its pages are A5 or A4 (DD-33).
    const sheet = b.sheet === undefined ? 'A4' : b.sheet;
    if (calendar && sheet !== 'A4' && sheet !== 'A3')
      return bad(reply, 400, 'Choose A4 or A3 sheets for the wall calendar.');
    if (!calendar && b.orientation !== 'portrait' && b.orientation !== 'landscape')
      return bad(reply, 400, 'Choose portrait or landscape.');
    ensureDefaultLists(store.db, req.account!.id);
    const diary = createDiary(store.db, {
      year,
      startMonth,
      orientation: calendar ? 'landscape' : (b.orientation as 'portrait' | 'landscape'),
      kind: calendar ? 'calendar' : 'diary',
      paper: calendar && sheet === 'A3' ? 'A4' : 'A5',
      title:
        typeof b.title === 'string' && b.title.trim()
          ? b.title.trim().slice(0, 80)
          : calendar
            ? `Calendar ${year}`
            : `Diary ${year}`,
      themeId: typeof b.themeId === 'string' ? b.themeId : 'classic',
      ownerId: req.account!.id,
    });
    return reply.code(201).send(diary);
  });

  app.patch<{ Params: { id: string } }>('/api/diaries/:id', async (req, reply) => {
    // Archiving is the owner's call; everything else is for editors too.
    const asked = (req.body ?? {}) as DiaryPatch;
    const found = guardDiary(store, req, reply, req.params.id, asked.status ? 'owner' : 'edit');
    if (!found) return;
    // A wall calendar is always landscape, runs January to December and has its cover inside the booklet: say so
    // instead of answering "done" and changing nothing.
    if (
      found.kind === 'calendar' &&
      (asked.orientation !== undefined ||
        asked.startMonth !== undefined ||
        asked.coverMode !== undefined)
    )
      return bad(
        reply,
        400,
        'A wall calendar is always landscape, runs from January to December and has its cover inside.',
      );
    try {
      const p = (req.body ?? {}) as DiaryPatch;
      const clean: DiaryPatch = {};
      if (typeof p.title === 'string') clean.title = p.title.trim().slice(0, 80);
      if (p.status === 'active' || p.status === 'archived') clean.status = p.status;
      if (p.orientation === 'portrait' || p.orientation === 'landscape')
        clean.orientation = p.orientation;
      if (p.coverMode === 'combined' || p.coverMode === 'separate') clean.coverMode = p.coverMode;
      if (typeof p.themeId === 'string') clean.themeId = p.themeId;
      if (
        Number.isInteger(p.notesPages) &&
        p.notesPages! >= NOTES_PAGES_MIN &&
        p.notesPages! <= NOTES_PAGES_MAX
      )
        clean.notesPages = p.notesPages;
      if (p.paper === 'A5' || p.paper === 'A4') clean.paper = p.paper;
      if (Number.isInteger(p.year) && p.year! >= 2020 && p.year! <= 2100) clean.year = p.year;
      if (Number.isInteger(p.startMonth) && p.startMonth! >= 1 && p.startMonth! <= 12)
        clean.startMonth = p.startMonth;
      const d = patchDiary(store.db, req.params.id, clean);
      return d ?? bad(reply, 404, "That diary isn't there.");
    } catch (e) {
      if (e instanceof LockedError) return bad(reply, 409, e.message);
      throw e;
    }
  });

  app.delete<{ Params: { id: string } }>('/api/diaries/:id', async (req, reply) => {
    if (!guardDiary(store, req, reply, req.params.id, 'owner')) return;
    return binDiary(store.db, req.params.id)
      ? { ok: true }
      : bad(reply, 404, "That diary isn't there.");
  });
  app.post<{ Params: { id: string } }>('/api/diaries/:id/restore', async (req, reply) => {
    if (!guardDiary(store, req, reply, req.params.id, 'owner', { allowBinned: true })) return;
    return restoreDiary(store.db, req.params.id)
      ? getDiary(store.db, req.params.id)
      : bad(reply, 404, "That diary isn't in the bin.");
  });

  /** A new diary for another year: settings and events carry over (events shift to the new year); weeks start empty. */
  app.post<{ Params: { id: string } }>('/api/diaries/:id/duplicate', async (req, reply) => {
    // Anyone who can see a diary can make their own copy of it; the copy belongs to them.
    const src = guardDiary(store, req, reply, req.params.id, 'view');
    if (!src) return;
    const year = Number((req.body as { year?: unknown } | undefined)?.year);
    if (!Number.isInteger(year) || year < 2020 || year > 2100)
      return bad(reply, 400, 'Choose a year between 2020 and 2100.');
    let dropped = 0;
    const copy: Diary = store.db.transaction(() => {
      const d = createDiary(store.db, {
        year,
        startMonth: src.startMonth,
        orientation: src.orientation,
        kind: src.kind,
        paper: src.paper,
        title: src.title.replace(String(src.year), String(year)),
        themeId: src.themeId,
        coverMode: src.coverMode,
        notesPages: src.notesPages,
        ownerId: req.account!.id,
      });
      const settings = getDoc(store.db, `diary:${src.id}:settings`);
      if (settings) {
        const s = settings.data as {
          title?: string;
          hiddenHolidays?: string[];
          schoolCalendarIds?: string[];
        };
        const next = {
          ...s,
          ...(typeof s.title === 'string'
            ? { title: s.title.replace(String(src.year), String(year)) }
            : {}),
          ...(Array.isArray(s.hiddenHolidays)
            ? {
                hiddenHolidays: s.hiddenHolidays.flatMap((h) => shiftYear(h, year, src.year) ?? []),
              }
            : {}),
        };
        // The school calendars chosen for the old year don't exist in the new one (calendars belong to a year).
        delete next.schoolCalendarIds;
        // The copy keeps only the lists its maker owns or has been given; seeing a list through someone else's diary isn't enough.
        for (const k of ['birthdayListIds', 'schoolListIds'] as const) {
          const ids = (s as Record<string, unknown>)[k];
          if (Array.isArray(ids))
            (next as Record<string, unknown>)[k] = ids.filter(
              (id): id is string =>
                typeof id === 'string' && !!listRole(store.db, req.account!.id, id),
            );
        }
        putDoc(store.db, {
          key: `diary:${d.id}:settings`,
          diaryId: d.id,
          ifMatch: 0,
          data: next,
          deviceLabel: device(req),
        });
      }
      const events = getDoc(store.db, `diary:${src.id}:events`);
      if (events) {
        const all = (events.data as { items?: { date: string }[] }).items ?? [];
        const items = all.flatMap((e) => {
          const date = shiftYear(e.date, year, src.year);
          return date ? [{ ...e, date }] : [];
        });
        dropped = all.length - items.length;
        putDoc(store.db, {
          key: `diary:${d.id}:events`,
          diaryId: d.id,
          ifMatch: 0,
          data: { items },
          deviceLabel: device(req),
        });
      }
      return d;
    })();
    // droppedEvents: events on 29 Feb that the new year doesn't have.
    return reply.code(201).send({ ...copy, droppedEvents: dropped });
  });

  // ---- documents
  app.get<{ Params: { id: string }; Querystring: { since?: string } }>(
    '/api/diaries/:id/docs',
    async (req, reply) => {
      const d = guardDiary(store, req, reply, req.params.id, 'view');
      if (!d) return;
      const since = Number(req.query.since ?? 0);
      return {
        diary: {
          ...d,
          // What this person may do here, so the screens can switch editing off for "Can look".
          role: diaryRole(store.db, req.account!.id, d.id),
          ownerName: d.ownerId ? (getAccount(store.db, d.ownerId)?.name ?? null) : null,
        },
        docs: listChanged(store.db, { diaryId: d.id, since: Number.isFinite(since) ? since : 0 }),
        // Which lists this diary shows right now, so the screens know where birthdays and calendars are kept.
        lists: effectiveLists(store.db, d.id),
        listInfo: listInfoFor(store.db, req.account!.id, d.id),
        seq: currentSeq(store.db),
      };
    },
  );

  app.get<{ Params: { key: string } }>('/api/docs/:key', async (req, reply) => {
    const p = parseKey(req.params.key);
    if (!p) return bad(reply, 400, "That isn't a diary document.");
    const allowed = owner(store, req, p, 'view');
    if ('error' in allowed) return bad(reply, allowed.code, allowed.error);
    const d = getDoc(store.db, req.params.key);
    return d ? { rev: d.rev, data: d.data, seq: d.seq } : { rev: 0, data: null, seq: 0 };
  });

  app.put<{ Params: { key: string } }>(
    '/api/docs/:key',
    { bodyLimit: MAX_DOC_BYTES + 1000 },
    async (req, reply) => {
      const key = req.params.key;
      const p = parseKey(key);
      if (!p) return bad(reply, 400, "That isn't a diary document.");
      const header = req.headers['if-match'];
      if (typeof header !== 'string' || !/^\d+$/.test(header))
        return bad(
          reply,
          428,
          'This save is missing the version it started from, so it was not applied. Reload the page and try again.',
        );
      const o = owner(store, req, p, 'edit');
      if ('error' in o) return bad(reply, o.code, o.error);
      const data = (req.body as { data?: unknown } | undefined)?.data;
      if (data === undefined) return bad(reply, 400, 'There is nothing to save.');
      if (JSON.stringify(data).length > MAX_DOC_BYTES)
        return bad(reply, 413, 'That is too much to save in one go.');
      const { errors, warnings } = validateContent(p, data);
      if (errors.length) return reply.code(422).send({ error: errors[0], errors });
      if (p.kind === 'list') {
        const kind = getList(store.db, p.listId)?.kind;
        const d = data as { items?: unknown; calendars?: unknown };
        if (
          (kind === 'birthdays' && !Array.isArray(d.items)) ||
          (kind === 'schools' && !Array.isArray(d.calendars))
        )
          return bad(reply, 422, 'That doesn’t belong in this kind of list.');
      }
      if (p.kind === 'settings') {
        // A diary can only show lists its editor can read themselves.
        const s = data as { birthdayListIds?: string[]; schoolListIds?: string[] };
        for (const id of [...(s.birthdayListIds ?? []), ...(s.schoolListIds ?? [])])
          if (!canReadList(store.db, req.account!.id, id))
            return bad(reply, 422, 'One of the chosen lists isn’t one you can use.');
      }
      try {
        const r = putDoc(store.db, {
          key,
          diaryId: o.diaryId,
          ifMatch: Number(header),
          data,
          deviceLabel: device(req),
        });
        return { rev: r.rev, seq: r.seq, warnings };
      } catch (e) {
        if (e instanceof Conflict)
          return reply.code(409).send({ error: 'Updated on another device.', current: e.current });
        throw e;
      }
    },
  );

  app.get<{ Params: { key: string } }>('/api/docs/:key/history', async (req, reply) => {
    const p = parseKey(req.params.key);
    if (!p) return bad(reply, 400, "That isn't a diary document.");
    const allowed = owner(store, req, p, 'view');
    if ('error' in allowed) return bad(reply, allowed.code, allowed.error);
    return { versions: history(store.db, req.params.key) };
  });
  app.get<{ Params: { key: string; rev: string } }>(
    '/api/docs/:key/history/:rev',
    async (req, reply) => {
      const p = parseKey(req.params.key);
      if (!p) return bad(reply, 400, "That isn't a diary document.");
      const allowed = owner(store, req, p, 'view');
      if ('error' in allowed) return bad(reply, allowed.code, allowed.error);
      const data = revisionData(store.db, req.params.key, Number(req.params.rev));
      return data === undefined
        ? bad(reply, 404, "That version isn't there.")
        : { rev: Number(req.params.rev), data };
    },
  );
  app.post<{ Params: { key: string } }>('/api/docs/:key/restore', async (req, reply) => {
    const p = parseKey(req.params.key);
    if (!p) return bad(reply, 400, "That isn't a diary document.");
    const o = owner(store, req, p, 'edit');
    if ('error' in o) return bad(reply, o.code, o.error);
    const b = (req.body ?? {}) as { rev?: number; baseRev?: number };
    if (!Number.isInteger(b.rev) || !Number.isInteger(b.baseRev))
      return bad(reply, 400, 'Say which version to bring back.');
    try {
      const r = restoreDoc(store.db, {
        key: req.params.key,
        diaryId: o.diaryId,
        rev: b.rev!,
        baseRev: b.baseRev!,
        deviceLabel: device(req),
      });
      return r ? { rev: r.rev, seq: r.seq } : bad(reply, 404, "That version isn't there.");
    } catch (e) {
      if (e instanceof Conflict)
        return reply.code(409).send({ error: 'Updated on another device.', current: e.current });
      if (e instanceof MissingPhotos)
        return bad(
          reply,
          422,
          e.count === 1
            ? "That version uses a photo that has since been removed, so it can't be brought back."
            : `That version uses ${e.count} photos that have since been removed, so it can't be brought back.`,
        );
      throw e;
    }
  });

  // ---- built-in dates
  app.get<{ Params: { year: string } }>('/api/dates/act/:year', async (req, reply) => {
    const year = Number(req.params.year);
    const data = actYear(year);
    if (!data)
      return reply
        .code(404)
        .send({ error: `No holiday data for ${req.params.year}`, available: actYearsAvailable() });
    return data;
  });
}
