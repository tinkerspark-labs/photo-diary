import { guides, setGuides } from '../api/guides.js';
import { useVanilla } from './useStore.js';

export function usePrintGuides(): boolean {
  return useVanilla(guides, (s) => s.on);
}

/**
 * A tick-box above a preview: show where the printer leaves the edge blank, and where the binding goes (a coil on a
 * diary, staples on a wall calendar).
 */
export function GuidesToggle({ stapled = false }: { stapled?: boolean }) {
  const on = usePrintGuides();
  return (
    <label className="guides-toggle">
      <input type="checkbox" checked={on} onChange={(e) => setGuides(e.target.checked)} />
      <span>
        Show print guides
        <span className="hint">
          {' '}
          {stapled
            ? 'The printer leaves the edge blank, and the staples go along the middle.'
            : 'The printer leaves the edge blank, and the coil goes down the binding side.'}
        </span>
      </span>
    </label>
  );
}
