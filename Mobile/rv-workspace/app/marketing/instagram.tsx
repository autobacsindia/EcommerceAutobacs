/**
 * Instagram auto-DM (RV web: /team/marketing/instagram-autodm —
 * components/staff/instagram/InstagramAutoDmPage). The marketing team and the
 * admin (the API's adminOrMarketing; a member and the head see the same).
 *   GET   /instagram-autodm/status                is it connected
 *   GET   /instagram-autodm/rules                 the keyword rules
 *   PATCH /instagram-autodm/rules/:id { active }  switch one on / off — after a yes
 *   GET   /instagram-autodm/log?status=&cursor=   every DM sent, failed or not sent
 * The server sends the DMs when someone comments; the phone only edits the
 * rules and reads the log. No delete (the server has none). New / Edit open
 * marketing/instagram-rule.
 */
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type IgLogRow, type IgLogStatus, type IgRule } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { IG_LOG_FILTERS, IG_LOG_LABEL, IG_LOG_TONE, igMissing, igRuleLine } from '../../src/lib/marketingOffers';
import { IG_LOG_KEY, IG_RULES_KEY, IG_STATUS_KEY } from '../../src/work/keys';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { Empty, ListSkeleton, PagedList, Section } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { Pressable } from '../../src/ui/selectable';

function SetupBanner() {
  const q = useQuery({ queryKey: IG_STATUS_KEY, queryFn: () => marketingApi.igStatus() });
  const s = q.data;
  if (!s) return null;
  if (s.ready) return <Chip label="Switched on and connected to Instagram" tone="ok" icon="checkmark-circle-outline" />;
  const missing = igMissing(s);
  return (
    <Card style={{ gap: 4, borderLeftWidth: 4, borderLeftColor: colors.warn }}>
      <T kind="bodyBold">{s.enabled ? 'Switched on, but not fully connected — no DMs go out yet.' : 'Switched off — no DMs go out yet.'}</T>
      <T kind="small">
        {missing.length ? `Missing on the server: ${missing.join(', ')}. ` : ''}
        You can set up rules now; they start working once the Meta setup is done.
      </T>
    </Card>
  );
}

function RuleCard({ r }: { r: IgRule }) {
  const qc = useQueryClient();
  const toggle = useMutation({
    meta: { haptic: true },
    mutationFn: () => marketingApi.setIgRuleActive(r.id, !r.active),
    // Never optimistic: the rules are read again whatever the server said.
    onSettled: () => qc.invalidateQueries({ queryKey: IG_RULES_KEY }),
  });
  return (
    <Card style={{ gap: spacing.sm, opacity: r.active ? 1 : 0.75 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <T kind="bodyBold">{r.name}</T>
        <Chip label={r.active ? 'On' : 'Off'} tone={r.active ? 'ok' : 'grey'} />
      </View>
      <T kind="small">{igRuleLine(r)}</T>
      <T kind="body" numberOfLines={3}>{r.message}{r.link ? `\n${r.link}` : ''}</T>
      {toggle.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(toggle.error)}</T> : null}
      <ConfirmButton
        label={r.active ? 'Switch off' : 'Switch on'}
        variant={r.active ? 'outline' : 'primary'}
        question={r.active
          ? `Switch “${r.name}” off? Comments with these keywords stop getting a DM, starting now.`
          : `Switch “${r.name}” on? Everyone who comments these keywords gets this DM automatically.`}
        confirmLabel={r.active ? 'Yes, switch off' : 'Yes, switch on'}
        loading={toggle.isPending}
        onConfirm={() => toggle.mutate()}
      />
      <Button label="Edit" icon="create-outline" disabled={toggle.isPending} onPress={() => router.push({ pathname: '/marketing/instagram-rule', params: { id: r.id } })} />
    </Card>
  );
}

function LogRow({ row }: { row: IgLogRow }) {
  return (
    <Card style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        {row.username ? (
          <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(`https://www.instagram.com/${encodeURIComponent(row.username ?? '')}/`)}>
            <T kind="bodyBold" style={{ color: colors.green }}>@{row.username}</T>
          </Pressable>
        ) : <T kind="bodyBold">Unknown</T>}
        <Chip label={IG_LOG_LABEL[row.status]} tone={IG_LOG_TONE[row.status]} />
      </View>
      <T kind="body" numberOfLines={2}>“{row.comment}”</T>
      <T kind="caption">{[`“${row.keyword}”`, row.ruleName || null, formatWhen(row.at)].filter(Boolean).join(' · ')}</T>
      {row.reason ? <T kind="small">{row.reason}{row.errorCode ? ` (code ${row.errorCode})` : ''}</T> : null}
      {row.leadId ? <T kind="small" style={{ color: colors.green }}>Added to GTM leads</T>
        : row.leadError ? <T kind="small" style={{ color: colors.bad }}>{row.leadError}</T> : null}
    </Card>
  );
}

export default function InstagramAutoDm() {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: IG_RULES_KEY, queryFn: () => marketingApi.igRules() });
  const [status, setStatus] = useState<IgLogStatus | ''>('');
  const logQ = useInfiniteQuery({
    queryKey: [...IG_LOG_KEY, status],
    queryFn: ({ pageParam }) => marketingApi.igLog(status, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const counts = logQ.data?.pages[0]?.counts;
  const pull = usePullRefresh(() => Promise.all([
    qc.invalidateQueries({ queryKey: IG_STATUS_KEY }), qc.invalidateQueries({ queryKey: IG_RULES_KEY }), qc.invalidateQueries({ queryKey: IG_LOG_KEY }),
  ]));

  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Instagram auto-DM' }} />
      <T kind="small">
        When someone comments a keyword (for example PRICE) under our reel or post, Instagram sends them your message and link
        automatically — once per comment — and they are added to the GTM leads sheet. The message is exactly what you type; nothing is written by AI.
      </T>
      <SetupBanner />

      <Section title="Keyword rules">
        <View style={{ gap: spacing.sm }}>
          <Button label="New rule" icon="add-circle-outline" variant="primary" onPress={() => router.push('/marketing/instagram-rule')} />
          {rules.isPending ? <ListSkeleton rows={2} /> : null}
          {rules.error && !rules.data ? <ErrorState message={errorMessage(rules.error)} onRetry={() => void rules.refetch()} /> : null}
          {rules.error && rules.data ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(rules.error)}</T> : null}
          {rules.data && !rules.data.length ? <Empty icon="logo-instagram" title="No rules yet" hint="Add one: the keyword people comment, and the message they get." /> : null}
          {rules.data?.map((r) => <RuleCard key={r.id} r={r} />)}
        </View>
      </Section>

      <Section title="DMs sent">
        <View style={{ gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityRole="radiogroup">
            {IG_LOG_FILTERS.map((s) => {
              const on = status === s;
              return (
                <Pressable
                  key={s || 'all'}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  onPress={() => setStatus(s)}
                  style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.pill, borderWidth: 1, borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card }}
                >
                  <T kind="label" style={on ? { color: colors.green } : undefined}>
                    {s ? `${IG_LOG_LABEL[s]}${counts && !status ? ` (${counts[s] ?? 0})` : ''}` : 'All'}
                  </T>
                </Pressable>
              );
            })}
          </View>
          <PagedList
            query={logQ}
            what="Instagram auto-DM"
            rowsOf={(p) => p.rows}
            empty={<Empty icon="paper-plane-outline" title="No DMs yet" />}
            render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((r) => <LogRow key={r.id} row={r} />)}</View>}
          />
        </View>
      </Section>
    </Screen>
  );
}
