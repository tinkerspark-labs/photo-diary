import { useStore } from 'zustand';
import { reachability } from '../api/reachability.js';

/** False while the server can't be reached: every control that changes something checks this and disables itself. */
export function useEditable(): boolean {
  return useStore(reachability, (s) => s.reachable);
}
