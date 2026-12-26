/**
 * The Call button was pressed on a customer: tell the server, then re-read today's
 * target. "No response" counts as a follow-up only after a call or message the same
 * day, so every Call button on a lead must use this. A failed count never stops the call.
 */
import { useQueryClient } from '@tanstack/react-query';
import { gtmApi } from '../api';
import type { CallTapSource } from '../api/gtm';
import { SALES_ACTIVITY_KEY } from '../work/keys';

export function useNoteCall() {
  const qc = useQueryClient();
  return (source: CallTapSource, id: string): void => {
    gtmApi.noteCallTap(source, id).then(() => qc.invalidateQueries({ queryKey: SALES_ACTIVITY_KEY }), () => undefined);
  };
}
