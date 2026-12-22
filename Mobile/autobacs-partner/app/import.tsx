/**
 * Add or update many products from a CSV file. Step 1 checks the file on the
 * server and shows every row (add / update / problem) — nothing is saved. Step 2
 * saves, row by row, through the same rules as the product form.
 */
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { whilePicking } from '../src/settings/lockRules';
import { api, errorMessage, type ImportResult, type ImportRow } from '../src/api';
import { refreshLists } from '../src/features/listingCache';
import { colors, radius, spacing, themed } from '../src/theme';
import { Banner, Button, Card, T } from '../src/ui';
import { FeatureScreen } from '../src/featureFlags';

const TEMPLATE = 'sku,title,brand,part_number,cost,gst,mrp,hsn,barcode,warranty_months,weight_grams,stock,low_stock_at,description';
const EXAMPLE = 'BP-CITY-F,Brake pads front,Bosch,0986AB1234,1800,28,3499,8708,8901234567890,12,1200,10,3,Front pads for Honda City';
const MAX_BYTES = 400 * 1024; // the server's limit

function ImportScreenContent() {
  const qc = useQueryClient();
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [pickError, setPickError] = useState('');

  const preview = useMutation({ mutationFn: (csv: string) => api.importListings(csv, false) });
  const apply = useMutation({
    mutationFn: (csv: string) => api.importListings(csv, true),
    meta: { haptic: true },
    onSuccess: () => void refreshLists(qc),
  });

  const pick = async () => {
    setPickError('');
    const res = await whilePicking(() => DocumentPicker.getDocumentAsync({
      type: ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'text/plain'],
      copyToCacheDirectory: true,
    }));
    if (res.canceled || !res.assets?.[0]) return;
    const a = res.assets[0];
    if (a.size && a.size > MAX_BYTES) { setPickError('This file is too big. Split it into files of up to 500 products.'); return; }
    try {
      const csv = a.file ? await a.file.text() : await (await fetch(a.uri)).text();
      setFile({ name: a.name, csv });
      apply.reset();
      preview.mutate(csv);
    } catch {
      setPickError('Could not read that file. Save it as CSV (comma separated) and try again.');
    }
  };

  const p = preview.data;
  const done = apply.data;
  const canApply = !!p && p.summary.withErrors === 0 && p.summary.rows > 0 && !done;

  return (
    <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }}>
      <T kind="body">Add many products at once, or update the ones you have. Each row is found by its SKU: a new SKU adds a draft, a known SKU updates that product.</T>
      <Card style={{ gap: 6 }}>
        <T kind="label">Columns (first row of the file)</T>
        <T kind="caption" selectable style={styles.mono}>{TEMPLATE}</T>
        <T kind="label" style={{ marginTop: 6 }}>Example row</T>
        <T kind="caption" selectable style={styles.mono}>{EXAMPLE}</T>
        <T kind="caption">cost = your price to us in rupees, without GST. Leave a cell empty to keep what is saved. stock = how many you have now.</T>
      </Card>

      <Button label={file ? 'Choose another file' : 'Choose CSV file'} icon="document-attach-outline" variant={file ? 'outline' : 'primary'} onPress={() => void pick()} loading={preview.isPending} />
      {pickError ? <Banner tone="error">{pickError}</Banner> : null}
      {preview.isError ? <Banner tone="error">{errorMessage(preview.error)}</Banner> : null}

      {done ? (
        <Result r={done} />
      ) : p ? (
        <>
          <T kind="h2">{file?.name}</T>
          <Banner tone={p.summary.withErrors ? 'warn' : 'success'}>
            {p.summary.withErrors
              ? `${p.summary.withErrors} of ${p.summary.rows} rows have a problem. Fix them in the file and choose it again — nothing is saved until every row is OK.`
              : `${p.summary.create} new, ${p.summary.update} to update. Nothing is saved yet.`}
          </Banner>
          {apply.isError ? <Banner tone="error">{errorMessage(apply.error)}</Banner> : null}
          {canApply ? <Button label={`Save ${p.summary.rows} product${p.summary.rows === 1 ? '' : 's'}`} onPress={() => file && apply.mutate(file.csv)} loading={apply.isPending} /> : null}
          {[...p.rows].sort((a, b) => Number(!!b.errors?.length) - Number(!!a.errors?.length) || a.line - b.line).map((r) => <RowCard key={r.line} r={r} />)}
        </>
      ) : null}
    </ScrollView>
  );
}

function Result({ r }: { r: ImportResult }) {
  return (
    <View style={{ gap: spacing.md }}>
      <Banner tone={r.summary.failed ? 'warn' : 'success'} title={`${r.summary.saved} saved${r.summary.failed ? `, ${r.summary.failed} not saved` : ''}`}>
        New products are drafts: open each one, add photos and send it for review.
      </Banner>
      <Button label="Back to my products" onPress={() => router.back()} />
      {r.rows.filter((x) => !x.saved).map((x) => <RowCard key={x.line} r={{ ...x, errors: [x.error || 'Not saved'] }} />)}
    </View>
  );
}

function RowCard({ r }: { r: ImportRow }) {
  const bad = !!r.errors?.length;
  return (
    <View style={[styles.row, bad && { borderColor: colors.red, backgroundColor: colors.redSoft }]}>
      <View style={styles.rowTop}>
        <T kind="bodyBold" numberOfLines={1} style={{ flex: 1 }}>{r.title || r.sku || `Line ${r.line}`}</T>
        <T kind="caption" style={{ color: bad ? colors.red : r.action === 'create' ? colors.green : colors.blue }}>
          {bad ? 'Problem' : r.action === 'create' ? 'New' : 'Update'}
        </T>
      </View>
      <T kind="caption">{`Line ${r.line}${r.sku ? ` · SKU ${r.sku}` : ''}${r.stock != null ? ` · stock ${r.stock}` : ''}`}</T>
      {r.errors?.map((e) => <T key={e} kind="small" style={{ color: colors.red }}>{e}</T>)}
    </View>
  );
}

const styles = themed(() => ({
  mono: { fontFamily: 'Courier', color: colors.ink },
  row: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.md, gap: 2 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
}));

/** Feature switch "Import" (Developer head, staff panel → Feature switches). */
export default function ImportScreen() {
  return <FeatureScreen feature="import" name="Import"><ImportScreenContent /></FeatureScreen>;
}
