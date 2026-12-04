import { useEffect, useRef } from 'react';
import { logout } from '../api/session.js';
import { session } from '../api/sessionStore.js';
import { hrefOf, useRoute } from './useRoute.js';
import { useVanilla } from './useStore.js';

/** Who is logged in, with the way to their devices and password, the admin's screens, and log out. */
export function AccountMenu() {
  const account = useVanilla(session, (s) => s.account);
  const route = useRoute();
  const ref = useRef<HTMLDetailsElement>(null);
  // The menu closes when she goes somewhere.
  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [route]);
  if (!account) return null;
  return (
    <details className="account-menu" ref={ref}>
      <summary className="btn btn--quiet">{account.name}</summary>
      <div className="account-menu__list">
        {!account.isAdmin && <a href={hrefOf({ name: 'gallery' })}>My gallery</a>}
        {!account.isAdmin && <a href={hrefOf({ name: 'lists' })}>My lists</a>}
        <a href={hrefOf({ name: 'account' })}>My account and devices</a>
        {account.isAdmin && <a href={hrefOf({ name: 'admin' })}>Manage accounts</a>}
        {account.isAdmin && <a href={hrefOf({ name: 'backup' })}>Backup and restore</a>}
        <button type="button" onClick={() => void logout()}>
          Log out
        </button>
      </div>
    </details>
  );
}
