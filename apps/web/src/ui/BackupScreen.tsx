import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { docs } from '../api/docs.js';
import { hrefOf } from './useRoute.js';

/** The word she types to confirm a restore (G-11): it replaces everything, so a tap is not enough. */
const CONFIRM_WORD = 'restore';

/**
 * Keeping her diary safe: download a copy of everything, put a copy back, and undo a restore. A restore replaces
 * everything and never merges; what was there is kept as one undo copy until the next restore.
 */
export function BackupScreen() {
  const [file, setFile] = useState<File>();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [undoable, setUndoable] = useState(false);
  const [confirmUndo, setConfirmUndo] = useState(false);

  async function checkUndo() {
    try {
      const res = await api('/api/restore/undo');
      if (res.ok) setUndoable(((await res.json()) as { available: boolean }).available);
    } catch {
      // The banner says the diary can't be reached.
    }
  }
  useEffect(() => {
    void checkUndo();
  }, []);

  /** Everything has changed underneath the app: forget what it held and start again from the server. */
  function startAgain() {
    docs.reset();
    window.location.hash = '#/';
    window.location.reload();
  }

  async function restore() {
    if (!file) return;
    setBusy(true);
    setError('');
    setDone('');
    try {
      await docs.flush(); // anything she just typed is saved first, so it is in the undo copy
      const form = new FormData();
      form.append('confirm', 'I-understand');
      form.append('file', file, file.name);
      const res = await api('/api/restore', { method: 'POST', body: form });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok)
        throw new Error(body.error ?? 'The backup couldn’t be restored. Nothing was changed.');
      setDone('Restored. The diary will reload now.');
      setTimeout(startAgain, 1200);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    setBusy(true);
    setError('');
    try {
      const res = await api('/api/restore/undo', { method: 'POST' });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? 'The restore couldn’t be undone.');
      setDone('Put back what was here before. The diary will reload now.');
      setTimeout(startAgain, 1200);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setConfirmUndo(false);
    }
  }

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Backup and restore</h1>
        <a className="btn" href={hrefOf({ name: 'diaries' })}>
          My diaries
        </a>
      </div>
      {error && (
        <p className="notice" role="alert" style={{ marginTop: '1rem' }}>
          {error}
        </p>
      )}
      {done && (
        <p className="notice notice--info" role="status" style={{ marginTop: '1rem' }}>
          {done}
        </p>
      )}
      <div className="settings-grid" style={{ marginTop: '1rem' }}>
        <section className="panel">
          <h2>Download a backup</h2>
          <p>
            One file with every diary, every photo and everything you’ve typed. Keep a copy
            somewhere other than the NAS, such as a USB stick or another computer.
          </p>
          <a className="btn btn--primary" href="/api/backup" download>
            Download a backup
          </a>
          <p className="hint" style={{ marginTop: '0.75rem' }}>
            With a lot of photos the file can be large, and it can take a minute to start
            downloading.
          </p>
        </section>

        <section className="panel">
          <h2>Restore from a backup</h2>
          <p>
            This <strong>replaces everything</strong> in the diary with what’s in the backup file:
            all diaries, photos and writing. It doesn’t merge. What’s here now is kept as one undo
            copy until the next restore.
          </p>
          <div className="field">
            <label htmlFor="backup-file">Backup file</label>
            <input
              id="backup-file"
              type="file"
              accept=".zip,application/zip"
              className="needs-edit"
              onChange={(e) => {
                setFile(e.target.files?.[0]);
                setTyped('');
                setError('');
              }}
            />
            {file && (
              <span className="hint">
                {file.name} ({Math.max(1, Math.round(file.size / 1_048_576))} MB)
              </span>
            )}
          </div>
          {file && (
            <div className="field">
              <label htmlFor="restore-confirm">
                To go ahead, type the word <strong>{CONFIRM_WORD}</strong>
              </label>
              <input
                id="restore-confirm"
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                className="needs-edit"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
            </div>
          )}
          <button
            type="button"
            className="btn btn--danger needs-edit"
            disabled={!file || typed.trim().toLowerCase() !== CONFIRM_WORD || busy}
            onClick={() => void restore()}
          >
            {busy ? 'Restoring… this can take a minute' : 'Replace everything with this backup'}
          </button>
        </section>

        {undoable && (
          <section className="panel">
            <h2>Undo the last restore</h2>
            <p>
              Puts back everything that was here before the last restore, and replaces what’s here
              now.
            </p>
            {!confirmUndo ? (
              <button type="button" className="btn needs-edit" onClick={() => setConfirmUndo(true)}>
                Undo the restore
              </button>
            ) : (
              <div className="row">
                <button
                  type="button"
                  className="btn btn--danger needs-edit"
                  disabled={busy}
                  onClick={() => void undo()}
                >
                  Yes, put the old diary back
                </button>
                <button type="button" className="btn" onClick={() => setConfirmUndo(false)}>
                  Keep what’s here now
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </>
  );
}
