import { useStore } from 'zustand';
import type { StoreApi } from 'zustand/vanilla';

/** Reads a part of a vanilla store and redraws when it changes. */
export function useVanilla<T, S>(store: StoreApi<T>, select: (s: T) => S): S {
  return useStore(store, select);
}
