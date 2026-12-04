import { useState } from 'react';
import { docs, summarise } from '../api/docs.js';
import { renameMyDevice } from '../api/accountsApi.js';
import { session } from '../api/sessionStore.js';
import { useVanilla } from './useStore.js';

/** Conflicts ("Updated on another device") and failed saves, with the buttons that fix them (DD-06, G-08). */
export function Notices() {
  const entries = useVanilla(docs.store, (s) => s.docs);
  const conflicts = Object.values(entries).filter((e) => e.conflict);
  const failed = Object.values(entries).filter((e) => e.status === 'error');
  if (conflicts.length === 0 && failed.length === 0) return null;
  // Fixed at the top and above any open panel, so "Reapply my change" can always be reached (a panel's backdrop
  // would otherwise sit over it while she is typing in it).
  return (
    <div className="notices-float">
      {conflicts.map((e) => (
        <div key={e.key} className="notice" role="alert">
          <p>
            <strong>Updated on another device.</strong> What you see now is the newer version, and
            your last change wasn’t saved.
          </p>
          <button type="button" className="btn btn--primary" onClick={() => docs.reapply(e.key)}>
            Reapply my change
          </button>
          <button type="button" className="btn" onClick={() => docs.dismissConflict(e.key)}>
            Keep the newer version
          </button>
        </div>
      ))}
      {failed.length > 0 && (
        <div className="notice" role="alert">
          <p>{failed[0]!.error ?? 'Not saved.'}</p>
          <button
            type="button"
            className="btn"
            onClick={() => failed.forEach((f) => docs.retry(f.key))}
          >
            Try again
          </button>
        </div>
      )}
    </div>
  );
}

/** "Saved" / "Saving…" / "Not saved" for the top bar. */
export function SaveState() {
  const s = useVanilla(docs.store, summarise);
  return (
    <span
      className={`save-state ${s === 'failed' ? 'save-state--failed' : ''}`}
      role="status"
      aria-live="polite"
    >
      {s === 'saving' ? 'Saving…' : s === 'failed' ? 'Not saved' : 'Saved'}
    </span>
  );
}

const SKIPPED = 'pd-device-name-skipped';
/** "Not now" is remembered for this device only (by its id), so a different person or device is still asked. */
const skippedBefore = (deviceId: string | undefined) => {
  try {
    return !!deviceId && localStorage.getItem(SKIPPED) === deviceId;
  } catch {
    return false;
  }
};

/** Asked when a device has no name yet, so History and "My devices" can say which device is which. */
export function DeviceNamePrompt() {
  const device = useVanilla(session, (s) => s.device);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [skippedFor, setSkippedFor] = useState<string>();
  const skipped = skippedFor === device?.id || skippedBefore(device?.id);
  if (!device || device.name || skipped) return null;

  async function save(value: string) {
    const r = await renameMyDevice(device!.id, value.trim());
    if (r.ok) session.getState().setDeviceName(value.trim());
    else setError(r.message);
  }
  return (
    <form
      className="notice notice--info"
      aria-label="Name this device"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) void save(name);
      }}
    >
      <p>What should we call this device? It shows next to the changes you make.</p>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="device-name">Device name</label>
        <input
          id="device-name"
          type="text"
          maxLength={40}
          value={name}
          placeholder="For example, Kitchen laptop"
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="row device-prompt__row">
        {['Laptop', 'Phone', 'Tablet'].map((l) => (
          <button key={l} type="button" className="btn" onClick={() => setName(l)}>
            {l}
          </button>
        ))}
      </div>
      <div className="row device-prompt__row">
        <button type="submit" className="btn btn--primary" disabled={!name.trim()}>
          Save
        </button>
        <button
          type="button"
          className="btn btn--quiet"
          onClick={() => {
            try {
              localStorage.setItem(SKIPPED, device!.id);
            } catch {
              // A convenience only.
            }
            setSkippedFor(device!.id);
          }}
        >
          Not now
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
