/**
 * The invited customers of an "invited only" campaign (RV web MemberRosterPanel
 * and MemberImportPanel).
 *   GET  /campaigns/:id/members?status=&q=&cursor=     keyset
 *   POST /campaigns/:id/members { members: [{ email, name }] }   adds, or updates a name; never touches who signed in or used it
 * The CSV is made from the same pages and handed to the phone's share sheet.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type CampaignDetail, type MemberStatus } from '../api';
import { shareCsv } from '../files/shareText';
import { allMembers, MAX_IMPORT, MEMBER_STATUS, membersCsv, membersOf } from '../lib/campaignTiers';
import { formatWhen, istDate } from '../lib/dates';
import { rupees } from '../lib/format';
import { colors, spacing } from '../theme';
import { Button, Card, Chip, Field, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { FilterSelect } from '../ui/FilterSelect';
import { Empty, PagedList, Section } from '../ui/kit';
import { useDebounced } from '../ui/useDebounced';
import { campaignKey } from '../work/keys';

function Import({ c }: { c: CampaignDetail }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const { members, skipped } = membersOf(text);
  const run = useMutation({
    meta: { haptic: true },
    mutationFn: () => marketingApi.importMembers(c._id, members),
    onSuccess: () => setText(''),
    onSettled: () => qc.invalidateQueries({ queryKey: campaignKey(c.slug) }),
  });
  const many = members.length > MAX_IMPORT;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">Add invited customers</T>
      <T kind="caption">One on each line, as an email or as Name,email. Adding someone again updates the name only, never who signed in or used it.</T>
      <Field label="People" placeholder={'Asha Nair,asha@example.com\nanother@example.com'} value={text} onChangeText={(t) => { setText(t); run.reset(); }} multiline autoCapitalize="none" autoCorrect={false} editable={!run.isPending} />
      {skipped.length ? <T kind="small" style={{ color: colors.warn }}>{skipped.length} line{skipped.length === 1 ? ' has' : 's have'} no email and will be left out: {skipped.slice(0, 3).join(' / ')}</T> : null}
      {many ? <T kind="small" style={{ color: colors.bad }}>At most {MAX_IMPORT} people at a time.</T> : null}
      <ConfirmButton
        label="Add to the list" confirmLabel="Yes, add" disabled={!members.length || many || run.isPending} loading={run.isPending} onConfirm={() => run.mutate()}
        question={`Add ${members.length} ${members.length === 1 ? 'person' : 'people'} to the invited list of “${c.name}”? They can use its discount${c.status === 'live' ? ' now' : ' once it is live'}.`}
      />
      {run.data ? <T kind="small">{run.data.inserted} added, {run.data.updated} updated.</T> : null}
      {run.data?.rejected.map((r, i) => <T key={i} kind="small" style={{ color: colors.bad }}>{r.email || '(blank)'}: {r.reason}</T>)}
      {run.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(run.error)}</T> : null}
    </Card>
  );
}

export function Members({ c }: { c: CampaignDetail }) {
  const [text, setText] = useState('');
  const [status, setStatus] = useState<MemberStatus | ''>('');
  const q = useDebounced(text.trim());
  const query = useInfiniteQuery({
    queryKey: [...campaignKey(c.slug), 'members', status, q], queryFn: ({ pageParam }) => marketingApi.campaignMembers(c._id, { status, q, cursor: pageParam }),
    initialPageParam: null as string | null, getNextPageParam: (last) => last.nextCursor,
  });
  const share = useMutation({
    mutationFn: async () => shareCsv(membersCsv(await allMembers((cursor) => marketingApi.campaignMembers(c._id, { status, q, cursor, limit: 100 }))), `campaign-members-${istDate(new Date())}.csv`),
  });
  const counts = query.data?.pages[0]?.counts;
  return (
    <Section title="Invited customers">
      {counts ? <T kind="caption">{counts.total} people</T> : null}
      <Field label="Search" placeholder="Name or email" value={text} onChangeText={setText} autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
      <FilterSelect
        label="Status" allLabel="All" value={status} onChange={(v) => setStatus(v as MemberStatus | '')}
        options={(Object.keys(MEMBER_STATUS) as MemberStatus[]).map((s) => ({ value: s, label: `${MEMBER_STATUS[s].label}${counts ? ` (${counts[s]})` : ''}` }))}
      />
      <Button label="Share this list as a CSV file" icon="share-outline" loading={share.isPending} disabled={share.isPending} onPress={() => share.mutate()} />
      {share.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(share.error)}</T> : null}
      <PagedList
        query={query} what="Invited customers" rowsOf={(p) => p.members}
        empty={<Empty icon="people-outline" title={q || status ? 'Nobody matches that' : 'Nobody has been added yet'} />}
        render={(rows) => (
          <View style={{ gap: spacing.sm }}>
            {rows.map((m) => (
              <Card key={m._id} style={{ gap: 2 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  <T kind="bodyBold">{m.name || m.email}</T>
                  <Chip label={MEMBER_STATUS[m.status].label} tone={MEMBER_STATUS[m.status].tone} />
                </View>
                {m.name ? <T kind="caption">{m.email}</T> : null}
                <T kind="small">{m.address ? [m.address, m.pincode, m.state, m.phone].filter(Boolean).join(', ') : 'No address on file'}</T>
                {m.reviewNote ? <T kind="small" style={{ color: colors.warn }}>{m.reviewNote}</T> : null}
                <T kind="caption">
                  {[MEMBER_STATUS[m.status].help, m.claimedAt ? `signed in ${formatWhen(m.claimedAt)}` : '', m.discountRupees > 0 ? `saved ${rupees(m.discountRupees)}` : ''].filter(Boolean).join(' · ')}
                </T>
              </Card>
            ))}
          </View>
        )}
      />
      <Import c={c} />
    </Section>
  );
}
