import { useEditable } from './useEditable.js';

/** Shown only while the server can't be reached. Plain words, nothing technical (G-23). */
export function ServerBanner() {
  const editable = useEditable();
  if (editable) return null;
  return (
    <div className="server-banner" role="status" aria-live="polite" data-testid="server-banner">
      <strong>Can’t reach the diary.</strong> Check you’re on home Wi-Fi. You can look around, but
      nothing can be changed until it’s back.
    </div>
  );
}
