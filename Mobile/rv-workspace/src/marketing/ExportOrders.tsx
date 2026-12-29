/**
 * "Export" on the marketing Orders list: choose the days and Excel or CSV; the
 * file opens in the phone's own app (or the share sheet). It holds customers'
 * names and phones, so the screen says so. Reads only.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { errorMessage, siteOrdersApi } from '../api';
import { istDate } from '../lib/dates';
import { openDocument } from '../lib/openPdf';
import { EXPORT_MIME, exportFileName, exportProblem, QUICK_RANGES, quickRange, type ExportFormat } from '../lib/ordersExport';
import { colors, spacing } from '../theme';
import { Button, Card, Segmented, T } from '../ui';
import { DateField } from '../ui/DateField';
import { ChipRow, FilterChip } from '../ui/premium';

export function ExportOrders({ onClose }: { onClose: () => void }) {
  const [range, setRange] = useState(() => quickRange('last30'));
  const [format, setFormat] = useState<ExportFormat>('xlsx');
  const problem = exportProblem(range);
  const today = istDate();
  const run = useMutation({
    meta: { haptic: true },
    mutationFn: async () => openDocument(await siteOrdersApi.exportFile(range, format), exportFileName(range, format), EXPORT_MIME[format]),
  });
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="bodyBold">Export orders</T>
      <T kind="small">Every order placed in these dates (India time), one row each, with payment, delivery, refunds, returns and extras. The filters on the list are not used.</T>
      <ChipRow>
        {QUICK_RANGES.map((q) => {
          const r = quickRange(q.value, today);
          return <FilterChip key={q.value} label={q.label} on={r.from === range.from && r.to === range.to} onPress={() => setRange(r)} />;
        })}
      </ChipRow>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><DateField label="From" value={range.from} max={today} onChange={(from) => setRange((r) => ({ ...r, from }))} /></View>
        <View style={{ flex: 1 }}><DateField label="To" value={range.to} max={today} onChange={(to) => setRange((r) => ({ ...r, to }))} /></View>
      </View>
      <Segmented value={format} onChange={setFormat} options={[{ value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }]} />
      <T kind="caption">The file has customers’ names and phone numbers. Share it only inside the company.</T>
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {run.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(run.error)}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Close" onPress={onClose} disabled={run.isPending} style={{ flex: 1 }} />
        <Button label="Export" variant="primary" icon="download-outline" loading={run.isPending} disabled={!!problem} onPress={() => run.mutate()} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}
