/**
 * Payslip detail. Every figure is the server's snapshot (paise); the app only
 * formats it. The PDF downloads with the same Bearer login and opens in the
 * phone's PDF viewer (src/lib/openPdf.ts). Each line may carry a note saying
 * how it was counted (the payroll `calc` text, e.g. "Late/early marks: 4 → ½ day
 * LOP"). Employer-only lines are not shown: they are not part of take-home.
 * "Share" sends the same downloaded PDF through the share sheet (WhatsApp, mail)
 * — staff need it for loans and rent. One download serves both buttons.
 */
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage, type PayslipAttendance, type PayslipLine } from '../../src/api';
import { formatMonth } from '../../src/lib/dates';
import { formatPaise } from '../../src/lib/format';
import { openPdf as showPdf } from '../../src/lib/openPdf';
import { sharePdf } from '../../src/lib/sharePdf';
import { colors, font, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Li, Loading, Row, Screen, T } from '../../src/ui';
import { FeatureScreen } from '../../src/featureFlags';
import { Text } from '../../src/ui/selectable';

function PayslipDetailContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useQuery({ queryKey: ['payslip', id], queryFn: () => api.payslip(id), enabled: !!id });
  const slip = q.data;
  const [busy, setBusy] = useState<'view' | 'share' | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  // The file downloaded for this payslip, reused by View and Share (a released
  // payslip never changes, so one download per visit is enough).
  const fileUri = useRef<string | null>(null);

  const withPdf = async (what: 'view' | 'share') => {
    if (!slip || busy) return;
    setBusy(what);
    setPdfError(null);
    try {
      fileUri.current ??= await api.payslipPdf(slip.id);
      const title = `Payslip ${formatMonth(slip.month)}`;
      if (what === 'view') await showPdf(fileUri.current, title);
      else await sharePdf(fileUri.current, title);
    } catch (err) {
      fileUri.current = null; // a half-written or deleted file: download again next time
      setPdfError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: slip ? formatMonth(slip.month) : 'Payslip' }} />
      {q.isPending ? (
        <Loading />
      ) : q.error && !q.data ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : !slip ? (
        <ErrorState message="This payslip is not available." />
      ) : (
        <>
          <View style={{ backgroundColor: colors.greenSoft, borderRadius: 14, padding: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <T kind="small">
                {formatMonth(slip.month)} {slip.kind === 'final_settlement' ? 'final settlement' : 'take-home'}
              </T>
              <T kind="small">Gross {formatPaise(slip.grossPaise)} · Deductions {formatPaise(slip.deductionsPaise)}</T>
            </View>
            <Text style={{ fontFamily: font.heading, fontSize: 22, color: colors.green, fontVariant: ['tabular-nums'] }}>{formatPaise(slip.netPaise)}</Text>
          </View>
          <Lines title="Earnings" lines={slip.earnings} />
          <Lines title="Deductions" lines={slip.deductions} negative />
          <T kind="small">{daysLine(slip.attendance)}Payslip {slip.number}</T>
          {pdfError ? <T style={{ color: colors.bad }}>{pdfError}</T> : null}
          <Row style={{ gap: spacing.sm }}>
            <Button label="View PDF" icon="document-attach-outline" loading={busy === 'view'} disabled={busy === 'share'} onPress={() => void withPdf('view')} style={{ flex: 1 }} />
            <Button label="Share" icon="share-social-outline" loading={busy === 'share'} disabled={busy === 'view'} onPress={() => void withPdf('share')} style={{ flex: 1 }} />
          </Row>
        </>
      )}
    </Screen>
  );
}

function Lines({ title, lines, negative }: { title: string; lines: PayslipLine[]; negative?: boolean }) {
  if (!lines.length) return null;
  return (
    <Card style={{ paddingVertical: 6, gap: 0 }}>
      <T kind="label" style={{ marginTop: 6, marginBottom: spacing.xs }}>
        {title}
      </T>
      {lines.map((l, i) => (
        <Li key={`${l.label}-${i}`} last={i === lines.length - 1}>
          <View style={{ flex: 1, paddingRight: spacing.md }}>
            <T>{l.label}</T>
            {l.note ? <T kind="caption">{l.note}</T> : null}
          </View>
          <T kind="bodyBold">{negative ? formatPaise(-l.amountPaise) : formatPaise(l.amountPaise)}</T>
        </Li>
      ))}
    </Card>
  );
}

function daysLine(a: PayslipAttendance): string {
  const parts: string[] = [];
  if (a.daysInMonth != null) parts.push(`Days in month ${a.daysInMonth}`);
  if (a.paidDays != null) parts.push(`Paid days ${a.paidDays}`);
  if (a.marks) parts.push(`Marks ${a.marks}`);
  return parts.length ? `${parts.join(' · ')} · ` : '';
}

/** Feature switch "Payslips" (Developer head, staff panel → Feature switches). */
export default function PayslipDetail() {
  return <FeatureScreen feature="payslips" name="Payslips"><PayslipDetailContent /></FeatureScreen>;
}
