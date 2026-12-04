import { useEffect, useState } from 'react';

const query = '(min-width: 900px)';

/** True on a laptop-sized window, where the screens use the extra room instead of stacking. */
export function useWide(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}
