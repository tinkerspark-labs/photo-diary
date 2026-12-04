import { beforeEach, describe, expect, it } from 'vitest';
import { session } from './sessionStore.js';

describe('the session phase', () => {
  beforeEach(() => session.setState({ phase: 'unknown' }));
  it('is simply logged out when a 401 comes before the first check', () => {
    session.getState().markExpired();
    expect(session.getState().phase).toBe('out');
  });
  it('shows the login over the screen when a working session ends', () => {
    session.getState().markIn();
    session.getState().markExpired();
    expect(session.getState().phase).toBe('expired');
  });
  it('stays over the screen when more calls get a 401 (the screen is not thrown away)', () => {
    session.getState().markIn();
    session.getState().markExpired();
    session.getState().markExpired();
    expect(session.getState().phase).toBe('expired');
  });
  it('remembers who is logged in, and the device name once it is chosen', () => {
    session.getState().markIn({
      account: { id: 'a1', name: 'Ben', isAdmin: false, mustChangePassword: true },
      device: { id: 'v1', name: '' },
    });
    expect(session.getState().account?.name).toBe('Ben');
    session.getState().setDeviceName('Kitchen tablet');
    session.getState().setMustChange(false);
    expect(session.getState().device?.name).toBe('Kitchen tablet');
    expect(session.getState().account?.mustChangePassword).toBe(false);
  });
  it('keeps who it was when the session ends, so the login can say whose it was', () => {
    session.getState().markIn({
      account: { id: 'a1', name: 'Ben', isAdmin: false, mustChangePassword: false },
      device: { id: 'v1', name: 'Phone' },
    });
    session.getState().markExpired();
    expect(session.getState().account?.name).toBe('Ben');
  });
});
