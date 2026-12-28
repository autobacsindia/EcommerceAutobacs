/**
 * Print labels: pick products (or arrive with some from Receive stock / a
 * product page), choose the label size and copies, and the server makes a PDF
 * sheet with each product's barcode. The phone's browser opens it, where it can
 * be printed or shared — no printing module in the app.
 *
 * The code on a label is the product's barcode, else its SKU: exactly what the
 * app's scanner looks for, so a printed label scans straight back in.
 *
 * With a `units` param it prints one QR per UNIT instead: the QR is the unit's
 * serial number, so scanning it opens that exact unit.
 */
import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQueries, useQuery } from '@tanstack/react-query';
import { api, errorMessage, ApiError } from '../src/api';
import type { LabelCode, LabelFormat, LabelLink, LabelProblem } from '../src/api/types';
import {
  clampCopies, FORMATS, formatOf, LABEL_MAX_ITEMS, mergeRows, parseItemsParam, parseUnitsParam, rowsFor, sameRow, sheetCount, type LabelRow,
} from '../src/features/labels';
import { listingKey } from '../src/features/listingCache';
import { colors, radius, spacing, themed } from '../src/theme';
import { Banner, Button, Card, Chips, Field, T } from '../src/ui';
import { FeatureScreen } from '../src/featureFlags';
import { Pressable } from '../src/ui/selectable';

function LabelsScreenContent() {
  const params = useLocalSearchParams<{ items?: string; units?: string; count?: string }>();
  const param = params.items;
  const units = parseUnitsParam(params.units);
  const unitCount = Number(params.count) > 0 ? Number(params.count) : null; // null = the server counts them
  const [wanted] = useState(() => parseItemsParam(param));
  const [rows, setRows] = useState<LabelRow[]>([]);
  const [format, setFormat] = useState<LabelFormat>('a4-24');
  const [code, setCode] = useState<LabelCode>('bar');
  const [skip, setSkip] = useState(0);
  const [mrp, setMrp] = useState<'yes' | 'no'>('yes');
  const [q, setQ] = useState('');
  const [problems, setProblems] = useState<LabelProblem[]>([]);
  const [ready, setReady] = useState<LabelLink | null>(null);

  // Products passed in by another screen: load each once, then make rows.
  const ids = [...new Set(wanted.map((w) => w.listingId))];
  const loaded = useQueries({ queries: ids.map((id) => ({ queryKey: listingKey(id), queryFn: () => api.getListing(id) })) });
  const seeded = useRef(false);
  const allLoaded = loaded.every((r) => !r.isPending);
  useEffect(() => {
    if (seeded.current || !allLoaded) return;
    seeded.current = true;
    let next: LabelRow[] = [];
    for (const w of wanted) {
      const l = loaded.find((r) => r.data?.id === w.listingId)?.data;
      if (l) next = mergeRows(next, rowsFor(l, w.copies, w.variantId));
    }
    setRows(next);
  }, [allLoaded, loaded, wanted]);

  const term = q.trim();
  const search = useQuery({
    queryKey: ['label-search', term],
    queryFn: () => api.listListings({ q: term, limit: 8 }),
    enabled: term.length >= 2,
  });

  const per = formatOf(format).perSheet;
  const count = sheetCount(units ? (unitCount ? [{ copies: unitCount }] : []) : rows, format, skip);
  const changed = () => { setReady(null); setProblems([]); };
  const update = (next: LabelRow[]) => { setRows(next); changed(); };
  const missing = rows.filter((r) => !r.code).length;

  const make = useMutation({
    mutationFn: () => api.labelsLink({
      format, skip: per > 1 ? skip : 0, mrp: mrp === 'yes',
      ...(units ? { units } : { code, items: rows.map(({ listingId, variantId, copies }) => ({ listingId, variantId, copies })) }),
    }),
    onMutate: changed,
    onSuccess: (link) => {
      setReady(link);
      // A phone opens the browser straight away; the web waits for a tap (pop-up blockers).
      if (link.url && Platform.OS !== 'web') void Linking.openURL(link.url);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'LABELS_NOT_READY') setProblems((e.extra.problems as LabelProblem[]) ?? []);
    },
  });

  const problemFor = (r: LabelRow) => problems.find((p) => sameRow(p, r));

  return (
    <KeyboardAwareScrollView bottomOffset={spacing.xl} contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }} keyboardShouldPersistTaps="handled">
      {units ? (
        <Banner tone="info" title={unitCount === 1 ? 'QR label for 1 unit' : unitCount ? `QR labels for ${unitCount} units` : 'QR labels for every unit in stock'}>
          One label per unit. Scan it later to open that exact unit.
        </Banner>
      ) : null}
      <Card style={{ gap: spacing.sm }}>
        {!units ? (
          <>
            <T kind="label">Code on the label</T>
            <Chips value={code} onChange={(v) => { setCode(v); changed(); }} options={[{ value: 'bar', label: 'Barcode' }, { value: 'qr', label: 'QR code' }]} />
          </>
        ) : null}
        <T kind="label">Label size</T>
        <Chips scroll value={format} onChange={(f) => { setFormat(f); setSkip(0); changed(); }} options={FORMATS.map(({ value, label }) => ({ value, label }))} />
        <T kind="small">{formatOf(format).hint}</T>
        {per > 1 ? (
          <View style={styles.row}>
            <T style={{ flex: 1 }}>Labels already used on the sheet</T>
            <Stepper value={skip} min={0} max={per - 1} label="labels already used" onChange={(n) => { setSkip(n); changed(); }} />
          </View>
        ) : null}
        <Chips value={mrp} onChange={(v) => { setMrp(v); changed(); }} options={[{ value: 'yes', label: 'Print MRP' }, { value: 'no', label: 'No MRP' }]} />
        {mrp === 'yes' ? <T kind="caption">MRP prints only on products without sizes or colours, from the MRP on the product.</T> : null}
      </Card>

      {!units ? <Card style={{ gap: spacing.sm }}>
        <T kind="label">Products{rows.length ? ` · ${rows.length}` : ''}</T>
        {!allLoaded ? <T kind="small">Loading the products…</T> : null}
        {rows.map((r) => {
          const p = problemFor(r);
          return (
            <View key={`${r.listingId}:${r.variantId ?? ''}`} style={styles.item}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T kind="bodyBold" numberOfLines={1}>{r.title}{r.variantName ? ` · ${r.variantName}` : ''}</T>
                {r.code ? <T kind="caption" numberOfLines={1}>{r.code}</T> : (
                  <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/listing/[id]/edit', params: { id: r.listingId } })}>
                    <T kind="caption" style={{ color: colors.red }}>No barcode or SKU · add one</T>
                  </Pressable>
                )}
                {p ? <T kind="caption" style={{ color: colors.red }}>{p.message}</T> : null}
              </View>
              <Stepper value={r.copies} min={1} max={200} label={`copies of ${r.title}`}
                onChange={(n) => update(rows.map((x) => (sameRow(x, r) ? { ...x, copies: clampCopies(n) } : x)))} />
              <Pressable hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${r.title}`}
                onPress={() => update(rows.filter((x) => !sameRow(x, r)))} style={styles.iconBtn}>
                <Ionicons name="close" size={20} color={colors.muted} />
              </Pressable>
            </View>
          );
        })}
        {rows.length < LABEL_MAX_ITEMS ? (
          <Field label="Add a product" placeholder="Name, SKU, part no. or barcode" value={q} onChangeText={setQ}
            autoCapitalize="none" autoCorrect={false} containerStyle={{ marginBottom: 0 }} />
        ) : <T kind="small">{`Up to ${LABEL_MAX_ITEMS} products at a time.`}</T>}
        {term.length >= 2 && search.data ? (
          search.data.items.length ? search.data.items.map((l) => (
            <Pressable key={l.id} style={styles.result} accessibilityRole="button" accessibilityLabel={`Add ${l.title}`}
              onPress={() => { update(mergeRows(rows, rowsFor(l, 1))); setQ(''); }}>
              <Ionicons name="add-circle-outline" size={20} color={colors.green} />
              <T numberOfLines={1} style={{ flex: 1 }}>{l.title}</T>
              <T kind="caption">{l.variants.length ? `${l.variants.length} sizes` : l.barcode || l.sku}</T>
            </Pressable>
          )) : <T kind="small">No product matches “{term}”.</T>
        ) : null}
        {search.isError ? <Banner tone="error">{errorMessage(search.error)}</Banner> : null}
      </Card> : null}

      {make.isError && !problems.length ? <Banner tone="error">{errorMessage(make.error)}</Banner> : null}
      {problems.length > 1 ? <Banner tone="error">{`${problems.length} products cannot be printed yet. See the red notes above.`}</Banner> : null}
      {missing ? <Banner tone="warn">{`${missing === 1 ? 'One product has' : `${missing} products have`} no barcode or SKU. Add one, or remove it here.`}</Banner> : null}

      {ready ? (
        <Banner tone="info" title={`${ready.labels} label${ready.labels === 1 ? '' : 's'} on ${ready.pages} ${per > 1 ? 'sheet' : 'page'}${ready.pages === 1 ? '' : 's'}`}>
          {ready.url
            ? 'Print at 100% / "Actual size", not "Fit to page", or the labels will not line up. The link works for 10 minutes.'
            : 'Demo mode: the real app opens the label PDF here.'}
        </Banner>
      ) : null}
      {ready?.url ? <Button label="Open labels PDF" icon="open-outline" variant="outline" onPress={() => void Linking.openURL(ready.url as string)} /> : null}

      <Button label={count.labels ? `Make ${count.labels} label${count.labels === 1 ? '' : 's'} · ${count.pages} ${per > 1 ? 'sheet' : 'page'}${count.pages === 1 ? '' : 's'}` : 'Make labels'}
        icon="barcode-outline" loading={make.isPending} disabled={(!units && (!rows.length || missing > 0)) || count.labels > 1000} onPress={() => make.mutate()} />
      {count.labels > 1000 ? <T kind="small" style={{ color: colors.red }}>Up to 1,000 labels at a time.</T> : null}
    </KeyboardAwareScrollView>
  );
}

function Stepper({ value, min, max, label, onChange }: { value: number; min: number; max: number; label: string; onChange: (n: number) => void }) {
  return (
    <View style={styles.stepper}>
      <Pressable hitSlop={6} style={styles.iconBtn} disabled={value <= min} accessibilityRole="button" accessibilityLabel={`Fewer ${label}`} onPress={() => onChange(value - 1)}>
        <Ionicons name="remove" size={18} color={value <= min ? colors.line : colors.green} />
      </Pressable>
      <T kind="bodyBold" style={{ minWidth: 28, textAlign: 'center' }}>{value}</T>
      <Pressable hitSlop={6} style={styles.iconBtn} disabled={value >= max} accessibilityRole="button" accessibilityLabel={`More ${label}`} onPress={() => onChange(value + 1)}>
        <Ionicons name="add" size={18} color={value >= max ? colors.line : colors.green} />
      </Pressable>
    </View>
  );
}

const styles = themed(() => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.line },
  result: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 8 },
  stepper: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: radius.md },
  iconBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
}));

/** Feature switch "Labels" (Developer head, staff panel → Feature switches). */
export default function LabelsScreen() {
  return <FeatureScreen feature="labels" name="Labels"><LabelsScreenContent /></FeatureScreen>;
}
