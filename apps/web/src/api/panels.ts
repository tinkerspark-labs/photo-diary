import { createStore } from 'zustand/vanilla';

/**
 * The Back button closes a panel first, and only then goes back a screen (owner's change 7). Each open panel adds
 * one history entry that remembers how many panels are open; going back to an entry with fewer panels closes
 * them. A screen change is an ordinary entry that remembers none, so it closes any panel too.
 */
export interface PanelWindow {
  history: Pick<History, 'pushState' | 'back' | 'state'>;
  addEventListener(type: 'popstate', fn: (e: PopStateEvent) => void): void;
  removeEventListener(type: 'popstate', fn: (e: PopStateEvent) => void): void;
}

export function createPanels(win: PanelWindow = window) {
  const store = createStore<{ open: string[] }>(() => ({ open: [] }));
  // History entries outlive a reload, but the panels don't: entries made before a reload belong to another
  // session and count as "no panels open", so Back after a reload still closes the panel she just opened.
  const sessionId = Math.random().toString(36).slice(2);
  // True from the moment Back is asked for until the browser has gone back, so a double tap on Close can't go
  // back twice (the second would leave the screen).
  let goingBack = false;
  const onPop = (e: PopStateEvent) => {
    goingBack = false;
    const st = e.state as { pdPanels?: number; pdSession?: string } | null;
    const depth = st?.pdSession === sessionId ? (st.pdPanels ?? 0) : 0;
    const open = store.getState().open;
    if (open.length > depth) store.setState({ open: open.slice(0, depth) });
  };
  win.addEventListener('popstate', onPop);

  return {
    store,
    open(id: string) {
      const open = store.getState().open;
      if (open.includes(id)) return;
      win.history.pushState({ pdPanels: open.length + 1, pdSession: sessionId }, '');
      store.setState({ open: [...open, id] });
    },
    /** Closes the panel the way Back would, so history and screen stay in step. */
    close(id: string) {
      const open = store.getState().open;
      if (open[open.length - 1] === id) {
        if (goingBack) return;
        goingBack = true;
        win.history.back();
      } else if (open.includes(id)) store.setState({ open: open.filter((p) => p !== id) });
    },
    isOpen: (id: string) => store.getState().open.includes(id),
    topPanel: () => store.getState().open.at(-1),
    destroy: () => win.removeEventListener('popstate', onPop),
  };
}
