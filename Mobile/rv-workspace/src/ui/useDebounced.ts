import { useEffect, useState } from 'react';

/** The value, once typing has paused — so a search box asks the server once, not per key. */
export function useDebounced<V>(value: V, ms = 400): V {
  const [late, setLate] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setLate(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return late;
}
