/**
 * Is this screen the one in front? A stacked screen stays mounted under the one
 * opened on top of it, so its polling would keep running. Screens poll only
 * while focused (`refetchInterval: focused ? ms : false`) and `onFocus` runs
 * each time the screen comes back to the front (not on the first show), so a
 * list is fresh after reading a chat.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';

export function useScreenFocused(onFocus?: () => void): boolean {
  const [focused, setFocused] = useState(true);
  const first = useRef(true);
  const cb = useRef(onFocus);
  useEffect(() => { cb.current = onFocus; });
  useFocusEffect(useCallback(() => {
    setFocused(true);
    if (first.current) first.current = false;
    else cb.current?.();
    return () => setFocused(false);
  }, []));
  return focused;
}
