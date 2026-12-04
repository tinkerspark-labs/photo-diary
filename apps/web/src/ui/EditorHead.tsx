import { HistoryButton } from './HistoryPanel.js';

/** An arrow that doesn't depend on a font's glyph; `flip` points it forwards. */
function Chevron({ flip }: { flip?: boolean }) {
  return (
    <svg
      className={`editor-head__chevron${flip ? ' editor-head__chevron--flip' : ''}`}
      viewBox="0 0 24 24"
      width="22"
      height="22"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M15 5l-7 7 7 7"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface Step {
  /** "Previous week": said by a screen reader on every size, and shown beside the arrow on a laptop. */
  label: string;
  disabled: boolean;
  onClick: () => void;
}

/**
 * The top of the week and month editors: what page this is, the way to the one before and after, and Undo and
 * History. On a phone the steps are arrows either side of the title and Undo and History sit quietly below; on a
 * laptop everything is on one line. Tab order follows what she sees: the steps, then Undo and History.
 */
export function EditorHead({
  title,
  subtitle,
  prev,
  next,
  docKey,
  undo,
}: {
  title: string;
  subtitle: string;
  prev: Step;
  next: Step;
  docKey: string;
  undo: { disabled: boolean; onClick: () => void };
}) {
  return (
    <div className="editor-head">
      <div className="editor-head__title">
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      <button
        type="button"
        className="btn editor-head__prev"
        disabled={prev.disabled}
        onClick={prev.onClick}
      >
        <Chevron />
        <span className="editor-head__word">{prev.label}</span>
      </button>
      <button
        type="button"
        className="btn btn--primary editor-head__next"
        disabled={next.disabled}
        onClick={next.onClick}
      >
        <span className="editor-head__word">{next.label}</span>
        <Chevron flip />
      </button>
      <div className="editor-head__tools">
        <button
          type="button"
          className="btn needs-edit"
          disabled={undo.disabled}
          onClick={undo.onClick}
        >
          Undo
        </button>
        <HistoryButton docKey={docKey} />
      </div>
    </div>
  );
}
