import { describe, expect, it } from 'vitest';
import { createPanels, type PanelWindow } from './panels.js';

/** A tiny browser history: entries, an index, and a popstate that fires when Back moves. */
function fakeWindow() {
  const entries: ({ pdPanels?: number } | null)[] = [null];
  let at = 0;
  const listeners = new Set<(e: PopStateEvent) => void>();
  const fire = () => listeners.forEach((l) => l({ state: entries[at] } as PopStateEvent));
  const win: PanelWindow = {
    history: {
      pushState: (s: unknown) => {
        entries.splice(at + 1);
        entries.push(s as { pdPanels?: number });
        at++;
      },
      back: () => {
        if (at > 0) {
          at--;
          fire();
        }
      },
      get state() {
        return entries[at];
      },
    },
    addEventListener: (_t, fn) => void listeners.add(fn),
    removeEventListener: (_t, fn) => void listeners.delete(fn),
  };
  return {
    win,
    /** The Back button on the phone. */
    back: () => win.history.back(),
    /** She goes to another screen: an ordinary entry that remembers no panels. */
    navigate: () => {
      entries.splice(at + 1);
      entries.push(null);
      at++;
      fire();
    },
    index: () => at,
  };
}

describe('the Back button and panels', () => {
  it('still closes a panel after a reload, even though history remembers panels from before it', () => {
    const f = fakeWindow();
    const before = createPanels(f.win);
    before.open('day'); // the page is reloaded now: a new panel stack, the same history
    before.destroy();
    const p = createPanels(f.win);
    p.open('day');
    expect(p.isOpen('day')).toBe(true);
    f.back(); // lands on the entry the old session made
    expect(p.isOpen('day')).toBe(false);
  });

  it('closes a panel before it leaves the screen', () => {
    const f = fakeWindow();
    const p = createPanels(f.win);
    f.navigate(); // on a week screen
    const screen = f.index();
    p.open('library');
    expect(p.isOpen('library')).toBe(true);
    f.back();
    expect(p.isOpen('library')).toBe(false);
    expect(f.index()).toBe(screen); // still on the same screen
    f.back(); // the next Back leaves the screen
    expect(f.index()).toBe(screen - 1);
  });

  it('closes panels one at a time, top first', () => {
    const f = fakeWindow();
    const p = createPanels(f.win);
    p.open('day');
    p.open('photo');
    expect(p.topPanel()).toBe('photo');
    f.back();
    expect(p.store.getState().open).toEqual(['day']);
    f.back();
    expect(p.store.getState().open).toEqual([]);
  });

  it('closing from a Done button leaves history and the stack in step', () => {
    const f = fakeWindow();
    const p = createPanels(f.win);
    p.open('day');
    p.close('day');
    expect(p.store.getState().open).toEqual([]);
    expect(f.index()).toBe(0);
  });

  it('a double tap on Close goes back once, so it does not leave the screen', () => {
    const f = fakeWindow();
    const p = createPanels(f.win);
    f.navigate();
    const screen = f.index();
    p.open('day');
    p.close('day');
    p.close('day'); // the second tap, before the browser has finished going back
    expect(f.index()).toBe(screen);
    expect(p.isOpen('day')).toBe(false);
  });

  it('closes every panel when she moves to another screen', () => {
    const f = fakeWindow();
    const p = createPanels(f.win);
    p.open('day');
    f.navigate();
    expect(p.store.getState().open).toEqual([]);
  });

  it('opening the same panel twice adds one entry', () => {
    const f = fakeWindow();
    const p = createPanels(f.win);
    p.open('day');
    p.open('day');
    expect(f.index()).toBe(1);
  });
});
