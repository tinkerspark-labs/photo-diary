import { useEffect, useRef, type ReactNode } from 'react';
import { panels } from '../api/panelsInstance.js';
import { useVanilla } from './useStore.js';

/**
 * A panel over the screen: a bottom sheet on the phone and a side panel on the laptop. Opening it adds a history
 * entry, so the phone's Back button closes it before leaving the screen. Escape closes it too.
 */
export function Sheet({
  id,
  title,
  children,
  footer,
}: {
  id: string;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const open = useVanilla(panels.store, (s) => s.open.includes(id));
  const top = useVanilla(panels.store, (s) => s.open.at(-1) === id);
  // A panel opened from another panel sits above it, whatever order they are written in the page.
  const order = useVanilla(panels.store, (s) => s.open.indexOf(id));
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    returnTo.current = document.activeElement;
    closeRef.current?.focus();
    return () => {
      (returnTo.current as HTMLElement | null)?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!top) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') panels.close(id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [top, id]);

  if (!open) return null;
  return (
    <>
      <div
        className="sheet-backdrop"
        style={{ zIndex: 40 + order * 2 }}
        onClick={() => panels.close(id)}
      />
      <section
        className="sheet"
        style={{ zIndex: 41 + order * 2 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
      >
        <div className="sheet__head">
          <h2 id={`${id}-title`}>{title}</h2>
          <button
            ref={closeRef}
            type="button"
            className="btn btn--quiet"
            onClick={() => panels.close(id)}
          >
            Close
          </button>
        </div>
        <div className="sheet__body">{children}</div>
        {footer && <div className="sheet__foot">{footer}</div>}
      </section>
    </>
  );
}

export const openSheet = (id: string) => panels.open(id);
export const closeSheet = (id: string) => panels.close(id);
