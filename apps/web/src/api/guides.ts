import { createStore } from 'zustand/vanilla';

/**
 * Whether the preview draws the print guides (the dashed print limit, the coil-binding strip, the safe line).
 * They are for looking at only and never print (G-02). The choice is kept on this device as a convenience.
 */
const KEY = 'pd-print-guides';
const read = (): boolean => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
};

export const guides = createStore<{ on: boolean }>(() => ({ on: read() }));

export function setGuides(on: boolean) {
  guides.setState({ on });
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    // A private window can refuse storage; the choice just lasts until the page is closed.
  }
}
