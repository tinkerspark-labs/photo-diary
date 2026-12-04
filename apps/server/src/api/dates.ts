import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  defaultSettings,
  type Birthday,
  type DiaryEvent,
  type DiarySettings,
} from '@photo-diary/renderer';
import { parseDatesCsv, writeDatesCsv } from '../dates/csv.js';
import { planImport } from '../dates/importPlan.js';
import { guardDiary } from './guard.js';
import { getDoc, putDoc } from '../db/docs.js';
import type { DbStore } from '../db/store.js';
import { labelOf } from './accounts.js';
import { canEditList, createList, effectiveLists, listKey } from '../db/lists.js';

const newId = (p: string) => `${p}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

export function registerDatesRoutes(app: FastifyInstance, store: DbStore) {
  const items = <T>(key: string) =>
    ((getDoc(store.db, key)?.data as { items?: T[] } | undefined)?.items ?? []) as T[];
  /** Every birthday the diary shows, from all the lists it ticks. */
  const shownBirthdays = (diaryId: string) =>
    effectiveLists(store.db, diaryId).birthdays.flatMap((id) => items<Birthday>(listKey(id)));

  /** Reads the CSV text from a file upload or from `{text}` in JSON. */
  async function readText(req: FastifyRequest): Promise<string | undefined> {
    if (req.isMultipart()) {
      for await (const part of req.parts({ limits: { fileSize: 1_000_000, files: 1 } }))
        if (part.type === 'file') return (await part.toBuffer()).toString('utf8');
      return undefined;
    }
    const t = (req.body as { text?: unknown } | undefined)?.text;
    return typeof t === 'string' ? t : undefined;
  }

  /**
   * Without ?apply=1 this is a preview and changes nothing. With it, the new birthdays and events are added
   * and blank details are filled in, as ordinary saves with their own revisions, so each can be undone (G-11).
   * A file with any problem is not applied at all.
   */
  app.post<{ Params: { id: string }; Querystring: { apply?: string } }>(
    '/api/diaries/:id/dates/import',
    async (req, reply) => {
      // Looking at what an import would do needs view; adding it needs edit.
      const diary = guardDiary(
        store,
        req,
        reply,
        req.params.id,
        req.query.apply === '1' ? 'edit' : 'view',
      );
      if (!diary) return;
      const text = await readText(req);
      if (text === undefined) return reply.code(400).send({ error: 'Choose a dates file to add.' });
      const file = parseDatesCsv(text);
      const settingsKey = `diary:${diary.id}:settings`;
      const settingsDoc = getDoc(store.db, settingsKey);
      const settings = settingsDoc?.data as DiarySettings | undefined;
      const plan = planImport(file, {
        birthdays: shownBirthdays(diary.id),
        events: items<DiaryEvent>(`diary:${diary.id}:events`),
        settings,
        defaultTitle: diary.title,
      });
      const apply = req.query.apply === '1';
      if (!apply) return { applied: false, errors: file.errors, ...plan };
      if (file.errors.length)
        return reply.code(422).send({
          error: 'The file has problems, so nothing was added. Fix these and try again.',
          errors: file.errors,
        });

      // New birthdays go into the first birthday list this diary shows that the person can change.
      let target = effectiveLists(store.db, diary.id).birthdays.find((id) =>
        canEditList(store.db, req.account!.id, id),
      );
      // A diary's owner who has no birthday list yet gets one made, so the first import just works.
      if (
        !target &&
        plan.add.birthdays.length &&
        diary.ownerId === req.account!.id &&
        !Array.isArray(settings?.birthdayListIds)
      )
        target = createList(store.db, req.account!.id, 'birthdays', 'Birthdays');
      if (plan.add.birthdays.length && !target)
        return reply.code(422).send({
          error:
            "There's no birthday list you can add to. Make one under My lists, then choose it in this diary's settings.",
        });
      const label = labelOf(req);
      store.db.transaction(() => {
        if (plan.add.birthdays.length && target) {
          const tkey = listKey(target);
          const doc = getDoc(store.db, tkey);
          const next = [
            ...items<Birthday>(tkey),
            ...plan.add.birthdays.map((b) => ({ id: newId('b'), ...b })),
          ];
          putDoc(store.db, {
            key: tkey,
            diaryId: null,
            ifMatch: doc?.rev ?? 0,
            data: { ...(doc?.data as object | undefined), items: next },
            deviceLabel: label,
          });
        }
        if (plan.add.events.length) {
          const key = `diary:${diary.id}:events`;
          const doc = getDoc(store.db, key);
          const next = [
            ...items<DiaryEvent>(key),
            ...plan.add.events.map((e) => ({ id: newId('e'), ...e })),
          ];
          putDoc(store.db, {
            key,
            diaryId: diary.id,
            ifMatch: doc?.rev ?? 0,
            data: { ...(doc?.data as object | undefined), items: next },
            deviceLabel: label,
          });
        }
        if (Object.keys(plan.set).length) {
          const base = settings ?? defaultSettings(diary.title);
          const next: DiarySettings = {
            ...base,
            title: plan.set.title ?? base.title,
            frontMatter: {
              ...base.frontMatter,
              owner: plan.set.owner ?? base.frontMatter.owner,
              phone: plan.set.phone ?? base.frontMatter.phone,
              address: plan.set.address ?? base.frontMatter.address,
            },
          };
          putDoc(store.db, {
            key: settingsKey,
            diaryId: diary.id,
            ifMatch: settingsDoc?.rev ?? 0,
            data: next,
            deviceLabel: label,
          });
        }
      })();
      return { applied: true, errors: [], ...plan };
    },
  );

  /** The diary's dates in the same format, so what was typed in the app can feed Plan B. */
  app.get<{ Params: { id: string } }>('/api/diaries/:id/dates.csv', async (req, reply) => {
    const diary = guardDiary(store, req, reply, req.params.id, 'view');
    if (!diary) return;
    const s = getDoc(store.db, `diary:${diary.id}:settings`)?.data as DiarySettings | undefined;
    const csv = writeDatesCsv({
      birthdays: shownBirthdays(diary.id),
      events: items<DiaryEvent>(`diary:${diary.id}:events`),
      title: s?.title,
      owner: s?.frontMatter.owner,
      phone: s?.frontMatter.phone,
      address: s?.frontMatter.address ?? [],
    });
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="Photo-Diary-${diary.year}-dates.csv"`)
      .send('﻿' + csv);
  });
}
