/** Saving a company-wide HR setting: what to say, and reading everything open again. */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../api';

export function useSettingsChanged() {
  const qc = useQueryClient();
  return () => { void qc.invalidateQueries(); };
}

/**
 * The answer to a save, kept outside the form: the form is drawn afresh whenever the server's
 * version changes, both after a save and after "changed by someone else". `at` = which form.
 */
export type SaveNote = { at: string; ok: boolean; text: string };
export function useSaveNote() {
  const [note, setNote] = useState<SaveNote | null>(null);
  const changed = useSettingsChanged();
  return {
    note,
    clear: () => setNote(null),
    /** Pass to useSend: the answer is shown and the screen reads the server again. */
    answers: (at: string) => ({
      success: () => { setNote({ at, ok: true, text: 'Saved.' }); changed(); },
      error: (err: unknown) => { setNote({ at, ok: false, text: errorMessage(err) }); changed(); },
    }),
  };
}
export type SaveNotes = ReturnType<typeof useSaveNote>;
