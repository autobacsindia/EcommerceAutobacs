/** Which kinds are hidden, remembered on this phone only. Storage failing just means "show all". */
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { parseHidden, type CalendarCategory } from '../lib/calendar';

const KEY = 'rv-workspace.calendar-hidden';

export function useHiddenKinds(): [Set<CalendarCategory>, (c: CalendarCategory) => void] {
  const [hidden, setHidden] = useState<Set<CalendarCategory>>(new Set());
  useEffect(() => {
    let alive = true;
    const read = async () => (Platform.OS === 'web' ? globalThis.localStorage?.getItem(KEY) : SecureStore.getItemAsync(KEY));
    read().then((raw) => { if (alive) setHidden(parseHidden(raw)); }, () => undefined);
    return () => { alive = false; };
  }, []);
  const toggle = (c: CalendarCategory) => {
    const next = new Set(hidden);
    if (!next.delete(c)) next.add(c);
    setHidden(next);
    const raw = JSON.stringify([...next]);
    if (Platform.OS === 'web') globalThis.localStorage?.setItem(KEY, raw);
    else SecureStore.setItemAsync(KEY, raw).catch(() => undefined);
  };
  return [hidden, toggle];
}
