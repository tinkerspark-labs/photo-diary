import { useEffect, useState } from 'react';
import { defaultSettings, type DiarySettings } from '@photo-diary/renderer';
import { docs } from '../api/docs.js';
import { KIND_WORDS, loadLists, type ListKind, type ListRow } from '../api/listsApi.js';
import { hrefOf } from './useRoute.js';
import { useVanilla } from './useStore.js';

const MAX_SCHOOL_LISTS = 3;

/** Settings: which birthday lists and school calendar lists this diary shows. */
export function ListTicks({ diaryId, title }: { diaryId: string; title: string }) {
  const shown = useVanilla(docs.store, (s) => s.diaryLists[diaryId]);
  const [mine, setMine] = useState<ListRow[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    void loadLists().then((r) => (r.ok ? setMine(r.lists) : setError(r.message)));
  }, []);

  // Everything the person can pick: their own and shared lists, plus any this diary already shows.
  const all = new Map<string, { id: string; kind: ListKind; name: string; note: string }>();
  for (const l of mine)
    all.set(l.id, {
      id: l.id,
      kind: l.kind,
      name: l.name,
      note: l.role === 'owner' ? '' : `${l.ownerName}’s`,
    });
  for (const l of shown?.info ?? [])
    if (!all.has(l.id))
      all.set(l.id, {
        id: l.id,
        kind: l.kind,
        name: l.name,
        note: l.ownerName ? `${l.ownerName}’s` : '',
      });

  function choose(kind: ListKind, ids: string[]) {
    const field = kind === 'birthdays' ? 'birthdayListIds' : 'schoolListIds';
    // Ticking writes both choices down, so what the diary shows no longer changes when a new list is made.
    docs.edit(`diary:${diaryId}:settings`, (cur) => ({
      ...((cur as DiarySettings | null) ?? defaultSettings(title)),
      birthdayListIds: shown?.birthdays ?? [],
      schoolListIds: shown?.schools ?? [],
      [field]: ids,
    }));
  }

  return (
    <section className="panel" aria-labelledby="ticks-h">
      <h2 id="ticks-h">Birthday and school calendar lists</h2>
      <p>
        Choose which lists this diary shows. You make and share lists on{' '}
        <a href={hrefOf({ name: 'lists' })}>My lists</a>.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {(['birthdays', 'schools'] as const).map((kind) => {
        const choices = [...all.values()].filter((l) => l.kind === kind);
        const on = (kind === 'birthdays' ? shown?.birthdays : shown?.schools) ?? [];
        return (
          <fieldset key={kind} className="bare-fieldset needs-edit">
            <legend>
              <strong>{KIND_WORDS[kind]}</strong>
              {kind === 'schools' && ` (up to ${MAX_SCHOOL_LISTS})`}
            </legend>
            {choices.length === 0 && <p className="hint">None yet. Make one on My lists.</p>}
            {kind === 'schools' && on.length >= MAX_SCHOOL_LISTS && (
              <p className="hint">
                A diary can show up to {MAX_SCHOOL_LISTS}. Untick one to add another.
              </p>
            )}
            {choices.map((l) => (
              <label key={l.id} className="check-row">
                <input
                  type="checkbox"
                  checked={on.includes(l.id)}
                  disabled={
                    kind === 'schools' && !on.includes(l.id) && on.length >= MAX_SCHOOL_LISTS
                  }
                  onChange={(e) =>
                    choose(kind, e.target.checked ? [...on, l.id] : on.filter((x) => x !== l.id))
                  }
                />
                <span>
                  {l.name}
                  {l.note && <span className="hint"> {l.note}</span>}
                </span>
              </label>
            ))}
          </fieldset>
        );
      })}
    </section>
  );
}
