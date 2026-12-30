/** The calendar opens the way this person left it: the view and the hidden types, kept on the phone. */
import { useEffect, useState } from 'react';
import { fileStore } from '../punch/storage';
import { DEFAULT_PREFS, parsePrefs, type CalendarPrefs } from './model';

const KEY = 'calendar.v1';
let kept: CalendarPrefs | null = null;

export function useCalendarPrefs(): [CalendarPrefs, (patch: Partial<CalendarPrefs>) => void] {
  const [prefs, setPrefs] = useState(kept ?? DEFAULT_PREFS);
  useEffect(() => {
    if (kept) return;
    // A choice made while the file was being read wins.
    void fileStore.read<unknown>(KEY).catch(() => null).then((raw) => { if (!kept) { kept = parsePrefs(raw); setPrefs(kept); } });
  }, []);
  const save = (patch: Partial<CalendarPrefs>) => {
    kept = { ...prefs, ...patch };
    setPrefs(kept);
    // Not being able to keep a view is not worth an error on the calendar.
    void fileStore.write(KEY, kept).catch(() => undefined);
  };
  return [prefs, save];
}
