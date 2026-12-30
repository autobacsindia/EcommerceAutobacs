/**
 * "Ask for explanation" on a Meta lead (RV web ExplanationBox): a head or the admin
 * asks, the person following up answers. Who may do which is the server's answer
 * (`canReview`, `explanation.canAnswer`); it refuses a second open question.
 */
import { useState } from 'react';
import { View } from 'react-native';
import type { MetaLead } from '../api';
import { formatWhen } from '../lib/dates';
import { MOVE_REASON_MAX, moveReasonOk } from '../lib/leads';
import { mayAsk } from '../lib/metaLead';
import { colors, spacing } from '../theme';
import { Button, Card, Field, T } from '../ui';

type Write = { isPending: boolean; mutate: (text: string, o?: { onSuccess?: () => void }) => void; message: { text: string; bad: boolean } | null };

export function Explanation({ lead, canReview, ask, answer }: { lead: MetaLead; canReview: boolean; ask: Write; answer: Write }) {
  const [asking, setAsking] = useState(false);
  const [text, setText] = useState('');
  const e = lead.explanation;
  const offer = mayAsk(lead, canReview);
  const ready = moveReasonOk(text);
  const msg = ask.message ?? answer.message;
  const done = () => { setText(''); setAsking(false); };
  if (!e && !offer && !msg) return null;
  return (
    <Card style={{ gap: spacing.sm, ...(e?.open ? { borderWidth: 1, borderColor: colors.warn } : {}) }}>
      <T kind="label">Explanation</T>
      {e ? (
        <>
          <T><T kind="bodyBold">{e.askedBy} asked</T> ({formatWhen(e.askedAt)}): {e.question}</T>
          {e.answeredAt ? <T><T kind="bodyBold">Answer</T> ({formatWhen(e.answeredAt)}): {e.answer}</T> : null}
          {e.open && !e.canAnswer ? <T kind="small">Waiting for {lead.followingUp?.name ?? 'the person following up'} to answer.</T> : null}
        </>
      ) : null}
      {e?.canAnswer ? (
        <>
          <Field label="Your explanation (required)" value={text} onChangeText={setText} multiline maxLength={MOVE_REASON_MAX} />
          <Button label="Send explanation" variant="primary" disabled={!ready} loading={answer.isPending} onPress={() => answer.mutate(text, { onSuccess: done })} />
        </>
      ) : null}
      {offer && !asking ? <Button label="Ask for explanation" icon="help-circle-outline" onPress={() => { setText(''); setAsking(true); }} /> : null}
      {offer && asking ? (
        <>
          <Field label={`Your question to ${lead.followingUp?.name ?? 'them'}`} placeholder="e.g. Why was this not followed up yesterday?" value={text} onChangeText={setText} multiline maxLength={MOVE_REASON_MAX} />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Cancel" style={{ flex: 1 }} disabled={ask.isPending} onPress={done} />
            <Button label="Ask" variant="primary" style={{ flex: 1 }} disabled={!ready} loading={ask.isPending} onPress={() => ask.mutate(text, { onSuccess: done })} />
          </View>
        </>
      ) : null}
      {msg ? <T kind="small" style={{ color: msg.bad ? colors.bad : colors.warn }}>{msg.text}</T> : null}
    </Card>
  );
}
