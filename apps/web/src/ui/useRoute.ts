import { useEffect, useState } from 'react';
import { docs } from '../api/docs.js';
import { parseRoute, routeHash, type Route } from '../api/router.js';

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

/** Moves to another screen. Anything she typed is sent first, so leaving a page never loses it. */
export function navigate(r: Route, opts: { replace?: boolean } = {}) {
  void docs.flush();
  const hash = routeHash(r);
  if (opts.replace) window.location.replace(hash);
  else window.location.hash = hash;
}

export const hrefOf = (r: Route) => routeHash(r);
