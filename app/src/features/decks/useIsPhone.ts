import { useEffect, useState } from 'react';

const PHONE = '(max-width: 760px)';

/** Where there is no `matchMedia` (a test DOM), nothing is a phone. */
function query(): MediaQueryList | undefined {
  return typeof window.matchMedia === 'function' ? window.matchMedia(PHONE) : undefined;
}

/** True on a phone-width screen. The banner art is only fetched there. */
export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() => query()?.matches ?? false);
  useEffect(() => {
    const list = query();
    if (!list) return;
    const update = () => setPhone(list.matches);
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, []);
  return phone;
}
