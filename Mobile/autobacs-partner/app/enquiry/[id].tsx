/**
 * One enquiry: what procurement needs, and the supplier's reply — per item
 * "have it / some / no", price per unit (their price to us), GST, dispatch days.
 * Nothing here is optimistic: the screen shows the reply the SERVER saved.
 */
import { useMemo, useState } from 'react';
import { RefreshControl, StyleSheet, Switch, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import { ReplyDeadline } from '../../src/features/ReplyDeadline';
import { replyByText } from '../../src/lib/replyDeadline';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { api, errorMessage, type Enquiry, type ReplyInput } from '../../src/api';
import { closedText } from '../../src/lib/enquiryReply';
import { ENQUIRY_STATE, enquiryKey, refreshEnquiries, shortDate, unitSingular } from '../../src/features/enquiry';
import { buildReply, cannotSupply, formFromReply, type Answer, type ItemForm } from '../../src/lib/enquiryReply';
import { formatPaise, GST_RATES } from '../../src/lib/money';
import { confirm } from '../../src/lib/dialog';
import { colors, radius, spacing, themed } from '../../src/theme';
import { Banner, Button, Card, Chips, Divider, ErrorState, Field, Loading, T } from '../../src/ui';

const ANSWERS: { value: Answer; label: string }[] = [
  { value: 'yes', label: 'Have it' },
  { value: 'partial', label: 'Some' },
  { value: 'no', label: "Don't have" },
];
const GST_OPTIONS = GST_RATES.map((r) => ({ value: r as number, label: `${r}%` }));

export default function EnquiryDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: enquiryKey(id), queryFn: () => api.getEnquiry(id) });

  const save = useMutation({
    mutationFn: (body: ReplyInput) => api.replyEnquiry(id, body),
    meta: { haptic: true },
    onSuccess: async (e) => {
      qc.setQueryData(enquiryKey(id), e);
      await refreshEnquiries(qc);
    },
  });

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  // Keyed on what the server saved: a new saved reply (ours, or a refresh) restarts the
  // form from it; a refetch that changed nothing keeps what the supplier is typing.
  const savedKey = `${q.data.state}:${JSON.stringify(q.data.reply)}`;
  return <Detail key={savedKey} e={q.data} refreshing={q.isRefetching} onRefresh={() => void q.refetch()} save={save} />;
}

function Detail({
  e,
  refreshing,
  onRefresh,
  save,
}: {
  e: Enquiry;
  refreshing: boolean;
  onRefresh: () => void;
  save: UseMutationResult<Enquiry, Error, ReplyInput>;
}) {
  const s = ENQUIRY_STATE[e.state];
  const closed = e.state === 'closed';
  const itemIds = useMemo(() => e.items.map((i) => i.id), [e.items]);
  const [editing, setEditing] = useState(e.state === 'waiting');
  const [forms, setForms] = useState<ItemForm[]>(() => formFromReply(itemIds, e.reply.quotes));
  const [note, setNote] = useState(e.reply.note);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();

  const patch = (itemId: string, change: Partial<ItemForm>) => {
    setForms((fs) => fs.map((f) => (f.itemId === itemId ? { ...f, ...change } : f)));
    setErrors((er) => ({ ...er, [itemId]: '' }));
  };

  const send = () => {
    const r = buildReply(forms, note);
    if (!r.ok) {
      setErrors(r.errors);
      setFormError(r.message);
      return;
    }
    setFormError(undefined);
    save.mutate(r.body, { onSuccess: () => setEditing(false) });
  };

  const sendNone = async () => {
    const yes = await confirm({
      title: "Can't supply any of these?",
      message: 'We will tell our team you do not have these parts right now.',
      ok: "Can't supply",
    });
    if (yes) save.mutate(cannotSupply(itemIds), { onSuccess: () => setEditing(false) });
  };

  const footer = closed ? null : editing ? (
    <View style={{ gap: spacing.sm }}>
      <Button label={e.state === 'replied' ? 'Update my reply' : 'Send my prices'} onPress={send} loading={save.isPending} />
      <Button label="Can't supply any" variant="ghost" onPress={() => void sendNone()} disabled={save.isPending} />
    </View>
  ) : (
    <Button label="Change my reply" variant="outline" onPress={() => setEditing(true)} />
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['bottom']}>
      <Stack.Screen options={{ title: e.ref }} />
      <KeyboardAwareScrollView bottomOffset={spacing.xl}
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.green} />}
      >
        <View style={[styles.chip, { backgroundColor: s.bg }]}>
          <T kind="caption" style={{ color: s.fg }}>
            {s.label}
            {e.repliedAt && e.state === 'replied' ? ` · ${shortDate(e.repliedAt)}` : ''}
          </T>
        </View>
        <ReplyDeadline e={e} />
        {closed ? <Banner tone="info">{closedText(e)}</Banner> : null}
        {save.isError ? <Banner tone="error">{errorMessage(save.error)}</Banner> : null}
        {save.isSuccess && e.state === 'replied' && !editing ? <Banner tone="success">Sent. Our team can see your prices now.</Banner> : null}

        <Card>
          <Line label="Asked on" value={shortDate(e.createdAt)} />
          {e.state === 'waiting' && replyByText(e) ? <Line label="Reply by" value={replyByText(e)} /> : null}
          {e.neededBy ? <Line label="Needed by" value={shortDate(e.neededBy)} /> : null}
          {e.deliverTo ? <Line label="Deliver to" value={e.deliverTo} /> : null}
          {e.contactName ? <Line label="Contact" value={e.contactName} /> : null}
          {e.notes ? (
            <>
              <Divider />
              <T style={{ color: colors.ink }}>{e.notes}</T>
            </>
          ) : null}
        </Card>

        {e.items.map((item) => {
          const f = forms.find((x) => x.itemId === item.id)!;
          const saved = e.reply.quotes.find((x) => x.itemId === item.id);
          return (
            <Card key={item.id}>
              <View style={{ flexDirection: 'row', gap: spacing.md }}>
                {item.image ? <Image source={{ uri: item.image }} style={styles.thumb} contentFit="cover" /> : null}
                <View style={{ flex: 1 }}>
                  <T kind="bodyBold">{item.name}</T>
                  <T kind="small">
                    {item.qty} {item.unit}
                    {item.brand ? ` · ${item.brand}` : ''}
                    {item.partNo ? ` · ${item.partNo}` : ''}
                  </T>
                  {item.fitment ? <T kind="small">Fits: {item.fitment}</T> : null}
                  {item.note ? <T kind="small">{item.note}</T> : null}
                  {item.targetPaise ? <T kind="caption" style={{ color: colors.ink2 }}>Our target: {formatPaise(item.targetPaise)} + GST per {unitSingular(item.unit)}</T> : null}
                </View>
              </View>

              {editing && !closed ? (
                <View style={{ marginTop: spacing.md }}>
                  <Chips options={ANSWERS} value={f.available as Answer} onChange={(v) => patch(item.id, { available: v })} />
                  {f.available === 'yes' || f.available === 'partial' ? (
                    <View style={{ marginTop: spacing.md }}>
                      <Field
                        label={`Your price per ${unitSingular(item.unit)}`}
                        prefix="₹"
                        value={f.price}
                        onChangeText={(v) => patch(item.id, { price: v })}
                        keyboardType="decimal-pad"
                        error={errors[item.id] || undefined}
                      />
                      <T kind="label" style={{ marginBottom: 6 }}>GST</T>
                      <Chips options={GST_OPTIONS} value={f.gstRate ?? 18} onChange={(v) => patch(item.id, { gstRate: v })} />
                      <View style={styles.switchRow}>
                        <T style={{ flex: 1, color: colors.ink }}>Price already includes GST</T>
                        <Switch value={f.gstIncluded} onValueChange={(v) => patch(item.id, { gstIncluded: v })} />
                      </View>
                      <Field label="Ready to send in (days)" value={f.dispatchDays} onChangeText={(v) => patch(item.id, { dispatchDays: v.replace(/\D/g, '').slice(0, 3) })} keyboardType="number-pad" />
                    </View>
                  ) : null}
                  {f.available ? (
                    <Field label="Note (optional)" value={f.note} onChangeText={(v) => patch(item.id, { note: v })} maxLength={300} />
                  ) : null}
                </View>
              ) : saved ? (
                <View style={styles.answer}>
                  <T kind="bodyBold" style={{ color: saved.available === 'no' ? colors.red : colors.green }}>
                    {ANSWERS.find((a) => a.value === saved.available)?.label ?? '—'}
                  </T>
                  {saved.unitPaise != null ? (
                    <T style={{ color: colors.ink }}>
                      {formatPaise(saved.unitPaise)} {saved.gstIncluded ? 'incl. GST' : `+ ${saved.gstRate ?? 0}% GST`} per {unitSingular(item.unit)}
                      {saved.dispatchDays != null ? ` · ready in ${saved.dispatchDays} day${saved.dispatchDays === 1 ? '' : 's'}` : ''}
                    </T>
                  ) : null}
                  {saved.note ? <T kind="small">{saved.note}</T> : null}
                </View>
              ) : (
                <T kind="small" style={{ marginTop: spacing.sm }}>
                  Not answered
                </T>
              )}
            </Card>
          );
        })}

        {editing && !closed ? (
          <Field label="Message to our team (optional)" value={note} onChangeText={setNote} multiline maxLength={500} />
        ) : e.reply.note ? (
          <Card>
            <T kind="label">Your message</T>
            <T style={{ color: colors.ink }}>{e.reply.note}</T>
          </Card>
        ) : null}
        {formError ? <Banner tone="error">{formError}</Banner> : null}
        {footer}
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', paddingVertical: 4 }}>
      <T kind="small" style={{ width: 90 }}>
        {label}
      </T>
      <T style={{ flex: 1, color: colors.ink }}>{value}</T>
    </View>
  );
}

const styles = themed(() => ({
  chip: { alignSelf: 'flex-start', borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3 },
  thumb: { width: 56, height: 56, borderRadius: radius.md, backgroundColor: colors.page },
  switchRow: { flexDirection: 'row', alignItems: 'center', marginVertical: spacing.md },
  answer: { marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, gap: 2 },
}));
