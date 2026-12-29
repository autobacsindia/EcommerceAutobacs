/**
 * Resolve / Open again, the same on website leads, Meta leads, WhatsApp and
 * Instagram chats (RV web components/staff/leads/ResolveControl). The server says who
 * may (canResolve) and which reasons there are. Never optimistic: after every answer
 * the record and its lists are read again.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, errorMessage, resolveApi, type ResolutionEntry, type Resolved, type ResolveKind } from '../api';
import { isChat } from '../api/resolve';
import { SALES_INBOX_KEY } from '../chats/keys';
import { formatWhen } from '../lib/dates';
import { resolvedLine, resolveMissing, stillOpen } from '../lib/resolve';
import { colors, spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';
import { FilterChip } from '../ui/premium';

export function ResolveCard({ kind, id, resolved, canResolve, log, lastInboundAt, refresh }: {
  kind: ResolveKind;
  id: string;
  resolved: Resolved | null | undefined;
  canResolve: boolean | undefined;
  /** Chats keep their own history of this; a lead's is in its History. */
  log?: ResolutionEntry[];
  lastInboundAt?: string | null;
  /** The record and its lists. */
  refresh: readonly (readonly unknown[])[];
}) {
  const qc = useQueryClient();
  const what = isChat(kind) ? 'chat' : 'lead';
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const close = () => { setOpen(false); setReason(''); setNote(''); };
  const reread = () => Promise.all([...refresh, SALES_INBOX_KEY].map((queryKey) => qc.invalidateQueries({ queryKey })));

  const info = useQuery({ queryKey: ['resolve-info', kind, id], queryFn: () => resolveApi.info(kind, id), enabled: open && !resolved, staleTime: 0, gcTime: 0 });
  const save = useMutation({
    mutationFn: (action: 'resolve' | 'reopen') => (action === 'resolve' ? resolveApi.resolve(kind, id, { reason, note, lastInboundAt }) : resolveApi.reopen(kind, id)),
    meta: { haptic: true },
    onMutate: () => setError(''),
    onSuccess: async () => { close(); await reread(); },
    onError: async (e) => {
      setError(errorMessage(e));
      // It changed meanwhile: show where it stands now. A dropped connection keeps the choice.
      if (e instanceof ApiError && e.status === 409) { close(); await reread(); }
    },
  });

  const earlier = (log ?? []).slice(resolved ? 1 : 0);
  if (!resolved && !canResolve && !earlier.length && !error) return null;
  const d = info.data;
  const chosen = d?.reasons.find((r) => r.key === reason);

  return (
    <Card style={{ gap: spacing.sm }}>
      {resolved ? (
        <>
          <T kind="bodyBold">{resolvedLine(resolved, formatWhen)}</T>
          {resolved.note ? <T>{resolved.note}</T> : null}
          {isChat(kind) ? <T kind="small">It comes back when the customer writes again.</T> : null}
          {canResolve ? <Button label="Open again" icon="refresh-outline" loading={save.isPending} onPress={() => save.mutate('reopen')} /> : null}
        </>
      ) : null}
      {!resolved && canResolve && !open ? (
        <Button label="Resolve" icon="checkmark-circle-outline" onPress={() => { setError(''); setOpen(true); }} />
      ) : null}
      {!resolved && canResolve && open ? (
        <>
          <T kind="bodyBold">Why are you resolving this {what}?</T>
          <T kind="small">
            {isChat(kind)
              ? 'It moves to Resolved. Nothing is deleted, and it comes back when the customer writes again.'
              : 'It moves to Resolved and nobody is reminded about it. Nothing is deleted, and you can open it again.'}
          </T>
          {info.isPending ? <T kind="caption">Loading…</T> : null}
          {info.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(info.error)}</T> : null}
          {d ? (
            <>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {d.reasons.map((r) => <FilterChip key={r.key} label={r.label} on={r.key === reason} onPress={() => setReason(r.key)} />)}
              </View>
              {chosen ? (
                <Field label={chosen.needsNote ? 'What happened? (required)' : 'Note (optional)'} value={note} onChangeText={setNote} maxLength={d.noteMax} multiline />
              ) : null}
              {stillOpen(what, d).map((line) => <T key={line} kind="small" style={{ color: colors.warn }}>{line}</T>)}
            </>
          ) : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Cancel" style={{ flex: 1 }} disabled={save.isPending} onPress={close} />
            <Button label={`Resolve ${what}`} variant="primary" style={{ flex: 1 }} disabled={resolveMissing(d, reason, note)} loading={save.isPending} onPress={() => save.mutate('resolve')} />
          </View>
        </>
      ) : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      {earlier.map((e, i) => <T key={`${e.at}-${i}`} kind="caption">{`${resolvedLine(e, formatWhen)}${e.note ? `. ${e.note}` : ''}`}</T>)}
    </Card>
  );
}
