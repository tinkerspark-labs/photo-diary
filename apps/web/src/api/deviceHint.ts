const KEY = 'pd-device-id';

/**
 * The id of this browser's device, kept on this device only (a convenience, like the tour flag, never the only
 * copy of anything). Sent when logging in so the same browser gets its device back, name and all, instead of a new one.
 */
export function getDeviceHint(): string | undefined {
  try {
    return localStorage.getItem(KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function setDeviceHint(id: string): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Private windows can refuse storage; the browser just gets a new device next time.
  }
}
