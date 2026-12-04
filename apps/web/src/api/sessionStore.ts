import { createStore } from 'zustand/vanilla';

/**
 * Is she logged in? 'unknown' until the first check; 'out' when there is no session; 'expired' when a call that
 * worked before now gets a 401 (the screens show the login over the top and keep what she typed).
 */
export type SessionPhase = 'unknown' | 'in' | 'out' | 'expired';

export interface AccountInfo {
  id: string;
  name: string;
  isAdmin: boolean;
  mustChangePassword: boolean;
  /** Has an authenticator app set up. */
  mfaEnabled?: boolean;
  /** Through the tunnel with no authenticator yet: nothing else works until it is set up (G-30). */
  mfaSetupRequired?: boolean;
}
export interface DeviceInfo {
  id: string;
  name: string;
}
export interface Identity {
  account: AccountInfo;
  device: DeviceInfo;
}

export interface SessionState {
  phase: SessionPhase;
  /** Who is signed in on this device. Kept after a session ends, so the login can say whose it was. */
  account?: AccountInfo;
  device?: DeviceInfo;
  markIn(who?: Identity): void;
  markOut(): void;
  markExpired(): void;
  setDeviceName(name: string): void;
  setMustChange(must: boolean): void;
  setMfa(enabled: boolean): void;
}

export const session = createStore<SessionState>((set, get) => ({
  phase: 'unknown',
  markIn: (who) =>
    set({ phase: 'in', ...(who ? { account: who.account, device: who.device } : {}) }),
  markOut: () => set({ phase: 'out' }),
  // Before the first check there's nothing to lose, so it's simply 'out'. A second 401 while the login is showing
  // over the screen must not swap the screen for the bare login page (that would throw away what she's looking at).
  markExpired: () => {
    const p = get().phase;
    set({ phase: p === 'in' || p === 'expired' ? 'expired' : 'out' });
  },
  setDeviceName: (name) => {
    const d = get().device;
    if (d) set({ device: { ...d, name } });
  },
  setMustChange: (must) => {
    const a = get().account;
    if (a) set({ account: { ...a, mustChangePassword: must } });
  },
  // Turning the authenticator on also ends the "set it up first" state.
  setMfa: (enabled) => {
    const a = get().account;
    if (a)
      set({
        account: {
          ...a,
          mfaEnabled: enabled,
          mfaSetupRequired: enabled ? false : a.mfaSetupRequired,
        },
      });
  },
}));
