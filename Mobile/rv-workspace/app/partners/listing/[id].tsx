/**
 * One supplier product (RV web: /team/partners?tab=products&id=) — procurement
 * and the admin. Read: what the supplier listed, the server's pricing figures
 * (suggested price, margin rule, the current website price and its margin),
 * the website product it is tied to, and the supplier's own stock count.
 *   GET  /procurement/partners/listings/:id
 *   GET  …/stock-moves?after=                     the whole stock history
 *   POST …/request-changes | reject { note }      only while "Waiting for review"
 *   approve-link / approve-new                     src/partners/ApproveListing (carries the listing's `rev`)
 * The phone works out no price or margin; nothing changes before the server
 * answers; a refusal shows the server's words and re-reads.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, partnersApi, type PartnerStockMove } from '../../../src/api';
import { formatWhen } from '../../../src/lib/dates';
import { rupees } from '../../../src/lib/format';
import { AVAILABILITY_LABEL, LISTING_STATUS_LABEL, STOCK_LABEL, moveLabel, paiseText, pctText } from '../../../src/lib/partners';
import { AuthImage } from '../../../src/tasks/AuthImage';
import { ApproveListing } from '../../../src/partners/ApproveListing';
import { PARTNERS_KEY, partnerListingKey } from '../../../src/work/keys';
import { colors, spacing } from '../../../src/theme';
import { Button, Card, Chip, ErrorState, Screen, T } from '../../../src/ui';
import { DetailSkeleton, Empty, PagedList, ReasonBox, Section } from '../../../src/ui/kit';
import { usePullRefresh } from '../../../src/ui/usePullRefresh';

type Step = 'request-changes' | 'reject';
const STEP: Record<Step, { label: string; ask: string; placeholder: string; confirm: string }> = {
  'request-changes': { label: 'Ask to fix', ask: 'What should the supplier fix? (they see this in the app)', placeholder: 'e.g. Please add a photo of the box.', confirm: 'Send to the supplier' },
  reject: { label: 'Reject', ask: 'Why are we not listing this product? The supplier sees the reason.', placeholder: 'e.g. We already sell this from another supplier.', confirm: 'Reject the product' },
};

const Move = ({ m }: { m: PartnerStockMove }) => <T kind="caption">{[m.at ? formatWhen(m.at) : '', moveLabel(m), m.note].filter(Boolean).join(' · ')}</T>;

/** GET …/stock-moves: every change the supplier made to their own count, newest first. */
function AllMoves({ id }: { id: string }) {
  const query = useInfiniteQuery({
    queryKey: [...PARTNERS_KEY, 'stock-moves', id],
    queryFn: ({ pageParam }) => partnersApi.stockMoves(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <PagedList query={query} what="Stock history" rowsOf={(p) => p.items} empty={<Empty title="No stock history" />}
      render={(rows) => <Card style={{ gap: 6 }}>{rows.map((m) => <Move key={m.id} m={m} />)}</Card>} />
  );
}

export default function PartnerListingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const one = useQuery({ queryKey: partnerListingKey(id), queryFn: () => partnersApi.listing(id) });
  const [allMoves, setAllMoves] = useState(false);
  const [asking, setAsking] = useState<Step | null>(null);
  // The server's answer to an approval, kept on screen after the listing is read again.
  const [done, setDone] = useState('');
  const act = useMutation({
    meta: { haptic: true },
    mutationFn: ({ step, note }: { step: Step; note: string }) => partnersApi.listingAction(id, step, note),
    onSuccess: () => setAsking(null),
    // Either way the server's copy is read again (and the lists and counts).
    onSettled: () => qc.invalidateQueries({ queryKey: PARTNERS_KEY }),
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: partnerListingKey(id) }));
  const l = one.data;
  const p = l?.pricing;
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: l?.title ?? 'Supplier product' }} />
      {one.isPending ? <DetailSkeleton /> : null}
      {one.error && !l ? <ErrorState message={errorMessage(one.error)} onRetry={() => void one.refetch()} /> : null}
      {l ? (
        <>
          <Card style={{ gap: 6 }}>
            <T kind="bodyBold">{l.title}</T>
            <T kind="caption">{[l.supplier?.companyName ?? l.companyName, l.brand, l.partNumber].filter(Boolean).join(' · ')}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <Chip label={LISTING_STATUS_LABEL[l.status] ?? l.status} tone={l.status === 'live' ? 'ok' : l.status === 'submitted' ? 'warn' : 'grey'} />
              <Chip label={`Supplier says: ${AVAILABILITY_LABEL[l.availability] ?? l.availability}`} tone={l.availability === 'out' ? 'bad' : 'grey'} />
              {l.editedSinceLive ? <Chip label="Edited since live" tone="warn" /> : null}
            </View>
            {l.description ? <T kind="small">{l.description}</T> : null}
            {l.fits ? <T kind="small"><T kind="caption">Fits  </T>{l.fits}</T> : null}
            {l.categoryHint ? <T kind="small"><T kind="caption">Category hint  </T>{l.categoryHint}</T> : null}
            {(l.specs ?? []).map((s) => <T key={s.label} kind="small"><T kind="caption">{s.label}  </T>{s.value}</T>)}
            {(l.images ?? []).length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {(l.images ?? []).map((img) => <AuthImage key={img.index} url={partnersApi.listingImageUrl(l.id, img.index)} style={{ width: 84, height: 84 }} />)}
              </View>
            ) : null}
            <T kind="caption">{l.imageCount} photo{l.imageCount === 1 ? '' : 's'} · sends in {l.dispatchDays} day{l.dispatchDays === 1 ? '' : 's'}</T>
            {l.reviewNote ? <T kind="small"><T kind="caption">Our note  </T>{l.reviewNote}</T> : null}
          </Card>

          {p ? (
            <Section title="Price (the server’s figures)">
              <Card style={{ gap: 6 }}>
                <T kind="small">Supplier price {paiseText(p.costPaise)} + {p.gstPct}% GST</T>
                <T kind="small">Suggested website price {rupees(p.suggestedPrice)} (aim {pctText(p.rule?.targetBp)}, lowest {pctText(p.rule?.floorBp)})</T>
                {p.currentPrice != null ? (
                  <T kind="small">
                    Website price now {rupees(p.currentPrice)}{p.currentMarginBp != null ? ` — margin ${pctText(p.currentMarginBp)}` : ''}
                  </T>
                ) : null}
                {p.currentBelowCost ? <Chip label="Website price is below the supplier’s price" tone="bad" /> : p.currentBelowFloor ? <Chip label="Website price is below the lowest margin" tone="warn" /> : null}
              </Card>
            </Section>
          ) : null}

          {l.product ? (
            <Section title="On our website">
              <Card style={{ gap: 4 }}>
                <T kind="bodyBold">{l.product.name}</T>
                <T kind="caption">{[l.product.sku, rupees(l.product.price), l.product.isActive ? 'showing' : 'hidden'].filter(Boolean).join(' · ')}</T>
                <T kind="caption">{l.drivesStock ? 'This supplier’s stock sets the website’s in / low / out for it.' : 'The website’s in / low / out is set by hand.'}</T>
              </Card>
            </Section>
          ) : null}
          {!l.product && (l.duplicates ?? []).length ? (
            <Section title="Looks like one we already sell">
              <Card style={{ gap: 4 }}>
                {l.duplicates.map((d) => <T key={d.id} kind="small">{d.name} · {rupees(d.price)}</T>)}
              </Card>
            </Section>
          ) : null}

          <Section title="Supplier’s own stock (read only)">
            <Card style={{ gap: 4 }}>
              <T kind="small">{l.stock?.tracked ? `${l.stock.qty} · ${STOCK_LABEL[l.stock.state] ?? l.stock.state}` : 'Not counted in their app'}</T>
              {allMoves ? null : (l.recentMoves ?? []).map((m) => <Move key={m.id} m={m} />)}
            </Card>
            {allMoves ? <AllMoves id={l.id} /> : (l.recentMoves ?? []).length ? <Button label="Show all stock history" icon="time-outline" onPress={() => setAllMoves(true)} /> : null}
          </Section>

          {done ? <Card><T kind="small" style={{ color: colors.green }}>{done}</T></Card> : null}
          {/* Keyed on rev: a reload after the supplier edited starts the form from their new words. */}
          {l.status === 'submitted' && !asking ? <ApproveListing key={`${l.id}:${l.rev}`} listing={l} onApproved={setDone} /> : null}

          {act.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(act.error)}</T> : null}
          {l.status === 'submitted' ? (
            asking ? (
              <ReasonBox
                label={STEP[asking].ask}
                placeholder={STEP[asking].placeholder}
                confirmLabel={STEP[asking].confirm}
                busy={act.isPending}
                onCancel={() => setAsking(null)}
                onConfirm={(note) => act.mutate({ step: asking, note })}
              />
            ) : (
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <Button label={STEP['request-changes'].label} style={{ flex: 1 }} onPress={() => { act.reset(); setAsking('request-changes'); }} />
                <Button label={STEP.reject.label} variant="danger" style={{ flex: 1 }} onPress={() => { act.reset(); setAsking('reject'); }} />
              </View>
            )
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
