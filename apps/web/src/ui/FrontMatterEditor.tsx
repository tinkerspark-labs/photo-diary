import { useMemo, useState } from 'react';
import { defaultSettings, type DiarySettings, type LayoutWarning } from '@photo-diary/renderer';
import { docs } from '../api/docs.js';
import { bookOf, findDiaryPage, spreadOf } from '../api/spreads.js';
import { GuidesToggle } from './GuidesToggle.js';
import { SpreadPreview } from './SpreadPreview.js';
import { sameWarnings } from '../api/warnings.js';
import { HistoryButton, HistoryPanel } from './HistoryPanel.js';
import { useDiary } from './useDiary.js';
import { hrefOf } from './useRoute.js';

/** "Belongs to": the name, phone and address on the first page, and how many contact lines follow. */
export function FrontMatterEditor({ id }: { id: string }) {
  const { diary, doc, status } = useDiary(id);
  const [warnings, setWarnings] = useState<LayoutWarning[]>([]);
  const spread = useMemo(() => {
    if (!doc) return undefined;
    const page = findDiaryPage(doc, 'belongs') ?? findDiaryPage(doc, 'belongs-birthdays');
    return page ? spreadOf(bookOf(doc).inside, page) : undefined;
  }, [doc]);

  if (status === 'missing')
    return (
      <p className="error">
        That diary isn’t there. <a href={hrefOf({ name: 'diaries' })}>Back to My diaries</a>
      </p>
    );
  if (!diary || !doc || !spread) return <p>Loading the diary…</p>;

  const fm = doc.settings.frontMatter;
  const set = (patch: Partial<DiarySettings['frontMatter']>) =>
    docs.edit(`diary:${id}:settings`, (cur) => {
      const s = (cur as DiarySettings | null) ?? defaultSettings(diary.title);
      return { ...s, frontMatter: { ...s.frontMatter, ...patch } };
    });

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Belongs to</h1>
        <div className="row">
          <HistoryButton docKey={`diary:${id}:settings`} />
          <a className="btn" href={hrefOf({ name: 'diary', id })}>
            All weeks
          </a>
        </div>
      </div>
      <HistoryPanel docKey={`diary:${id}:settings`} title="History of the diary’s settings" />
      <div className="editor-grid" style={{ marginTop: '1rem' }}>
        <div>
          <GuidesToggle />
          <SpreadPreview
            doc={doc}
            spread={spread}
            labels={['Belongs to', 'Birthdays and key dates']}
            startOn="left"
            onReport={(_s, r) =>
              setWarnings((prev) => (sameWarnings(prev, r.warnings) ? prev : r.warnings))
            }
          />
          {warnings.length > 0 && (
            <div className="notice" role="status">
              <div>
                <p>
                  <strong>Take a look</strong>
                </p>
                <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                  {warnings.map((w, i) => (
                    <li key={i}>{w.message}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
        <div className="editor-grid__side">
          <section className="panel">
            <h2>Whose diary is it?</h2>
            <div className="field">
              <label htmlFor="fm-owner">Name</label>
              <input
                id="fm-owner"
                type="text"
                className="needs-edit"
                value={fm.owner}
                onChange={(e) => {
                  const owner = e.target.value;
                  set({ owner });
                }}
              />
            </div>
            <div className="field">
              <label htmlFor="fm-phone">Phone</label>
              <input
                id="fm-phone"
                type="text"
                inputMode="tel"
                className="needs-edit"
                value={fm.phone}
                onChange={(e) => {
                  const phone = e.target.value;
                  set({ phone });
                }}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="fm-address">Address</label>
              <textarea
                id="fm-address"
                className="needs-edit"
                rows={3}
                value={fm.address.join('\n')}
                onChange={(e) => {
                  // One line of the address per line typed here.
                  const address = e.target.value.split('\n');
                  set({ address });
                }}
              />
              <span className="hint">One line of the address on each line.</span>
            </div>
          </section>
          <section className="panel">
            <h2>Contact lines</h2>
            <p>
              Lines for writing down important phone numbers, under the address. The page keeps at
              least four lines for notes whatever you choose.
            </p>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="fm-lines">How many contact lines</label>
              <input
                id="fm-lines"
                type="number"
                min={0}
                max={12}
                className="needs-edit"
                value={fm.contactLines}
                onChange={(e) => {
                  const contactLines = Math.max(
                    0,
                    Math.min(12, Math.round(Number(e.target.value) || 0)),
                  );
                  set({ contactLines });
                }}
              />
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
