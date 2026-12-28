import { useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api, ApiError, errorMessage, type SalaryStructure } from '../../src/api';
import { formatMonth } from '../../src/lib/dates';
import { formatPaise } from '../../src/lib/format';
import { openPdf } from '../../src/lib/openPdf';
import { fyRange, fyShort } from '../../src/lib/payDocs';
import { sharePdf } from '../../src/lib/sharePdf';
import { colors, font, spacing } from '../../src/theme';
import { Button, Card, CHROME_FONT_SCALE, ComingSoon, EmptyState, ErrorState, FadeIn, Li, Row, Screen, SkeletonList, T } from '../../src/ui';
import { FeatureScreen } from '../../src/featureFlags';
import { Pressable, Text } from '../../src/ui/selectable';

const PAYSLIPS_KEY = ['payslips'] as const;
const SALARY_KEY = ['my-salary'] as const;
const STATEMENT_YEARS_KEY = ['salary-statement-years'] as const;

/**
 * My salary as HR set it (GET /hr/me/salary, newest row = the one in force).
 * Figures are the server's — the app adds nothing up. Hidden while HR has not
 * set one, or on an older server.
 */
function MySalary() {
  const q = useQuery({ queryKey: SALARY_KEY, queryFn: () => api.mySalary(), staleTime: 10 * 60_000 });
  if (q.isPending) return null;
  if (q.error) {
    if (q.error instanceof ApiError && q.error.notAvailable) return null;
    return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  }
  const current: SalaryStructure | undefined = q.data.items[0];
  if (!current) return null;
  const earnings = current.components.filter((c) => c.kind === 'earning');
  const deductions = current.components.filter((c) => c.kind === 'deduction');
  return (
    <Card style={{ paddingVertical: 4 }}>
      <Li>
        <View>
          <T kind="bodyBold">My salary</T>
          <T kind="small">From {formatMonth(current.effectiveFrom)} · per month</T>
        </View>
        <T kind="bodyBold">{formatPaise(current.grossMonthlyPaise)}</T>
      </Li>
      {[...earnings, ...deductions].map((c, i, all) => (
        <Li key={c.code} last={i === all.length - 1}>
          <T kind="small">{c.label}</T>
          <T kind="small">
            {c.kind === 'deduction' ? '− ' : ''}
            {formatPaise(c.monthlyPaise)}
          </T>
        </Li>
      ))}
      <T kind="caption" style={{ paddingVertical: 8 }}>
        Before PF, ESI, tax and attendance. Your payslip shows what was actually paid.
      </T>
    </Card>
  );
}

/**
 * Yearly salary statement (April–March) as a PDF, built by the server from my
 * released payslips only. Pick a year, then open it or share it (loan, rent,
 * tax). Hidden until there is at least one released payslip, or on an older
 * server without the route.
 */
function SalaryStatement({ version }: { version: string }) {
  const q = useQuery({ queryKey: STATEMENT_YEARS_KEY, queryFn: () => api.salaryStatementYears(), staleTime: 10 * 60_000 });
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState<'view' | 'share' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // View and Share reuse one download, until a payslip is released or the screen is pulled down.
  const files = useRef(new Map<string, string>());
  useEffect(() => files.current.clear(), [version]);

  if (q.isPending) return null;
  if (q.error) {
    if (q.error instanceof ApiError && (q.error.notAvailable || q.error.status === 404)) return null;
    return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  }
  const years = q.data;
  if (!years.length) return null;
  const fy = picked && years.includes(picked) ? picked : years[0];

  const run = async (what: 'view' | 'share') => {
    if (busy) return;
    setBusy(what);
    setError(null);
    try {
      let uri = files.current.get(fy);
      if (!uri) {
        uri = await api.salaryStatementPdf(fy);
        files.current.set(fy, uri);
      }
      const title = `Salary statement ${fyShort(fy)}`;
      if (what === 'view') await openPdf(uri, title);
      else await sharePdf(uri, title);
    } catch (err) {
      files.current.delete(fy);
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <View>
        <T kind="bodyBold">Yearly salary statement</T>
        <T kind="small">Month-by-month pay with totals, for loans, rent and tax.</T>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
        {years.map((y) => {
          const on = y === fy;
          return (
            <Pressable
              key={y}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${fyShort(y)}, ${fyRange(y)}`}
              onPress={() => { setPicked(y); setError(null); }}
              style={{
                paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1,
                borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : 'transparent',
              }}
            >
              <Text style={{ fontFamily: on ? font.bold : font.regular, color: on ? colors.green : colors.ink }} maxFontSizeMultiplier={CHROME_FONT_SCALE}>
                {fyShort(y)}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <T kind="caption">{fyRange(fy)} · released payslips only</T>
      {error ? <T style={{ color: colors.bad }}>{error}</T> : null}
      <Row>
        <Button label="View PDF" icon="document-text-outline" loading={busy === 'view'} disabled={busy === 'share'} onPress={() => void run('view')} style={{ flex: 1 }} />
        <Button label="Share" icon="share-social-outline" loading={busy === 'share'} disabled={busy === 'view'} onPress={() => void run('share')} style={{ flex: 1 }} />
      </Row>
    </Card>
  );
}

function PayslipsContent() {
  const qc = useQueryClient();
  // Keyset pages of 24: older payslips used to be unreachable past the first page.
  const q = useInfiniteQuery({
    queryKey: PAYSLIPS_KEY,
    queryFn: ({ pageParam }) => api.payslips(pageParam ?? undefined),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? null,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const [pulls, setPulls] = useState(0);
  const refresh = () => {
    setPulls((n) => n + 1);
    return Promise.all([q.refetch(), qc.refetchQueries({ queryKey: SALARY_KEY }), qc.refetchQueries({ queryKey: STATEMENT_YEARS_KEY })]);
  };
  return (
    <Screen onRefresh={refresh}>
      <T kind="h1">Pay</T>
      <MySalary />
      <SalaryStatement version={`${items[0]?.id ?? ''}-${pulls}`} />
      <T kind="h2">Payslips</T>
      {q.isPending ? (
        <SkeletonList rows={4} />
      ) : q.error && !q.data ? (
        (q.error as { notAvailable?: boolean }).notAvailable ? (
          <ComingSoon what="Your payslips" />
        ) : (
          <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        )
      ) : items.length ? (
        <FadeIn>
          <Card style={{ paddingVertical: 4 }}>
            {items.map((p, i) => (
              <Pressable key={p.id} onPress={() => router.push({ pathname: '/payslip/[id]', params: { id: p.id } })} accessibilityRole="button">
                <Li last={i === items.length - 1}>
                  <View>
                    <T kind="bodyBold">{formatMonth(p.month)}</T>
                    <T kind="small">{p.kind === 'final_settlement' ? 'Final settlement' : 'Monthly salary'}</T>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <T kind="bodyBold">{formatPaise(p.netPaise)}</T>
                    <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                  </View>
                </Li>
              </Pressable>
            ))}
          </Card>
          {q.hasNextPage ? (
            <Button label="Show older" variant="ghost" loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} />
          ) : null}
        </FadeIn>
      ) : (
        <Card>
          <EmptyState icon="document-text-outline" title="No payslips yet" message="They appear here once HR releases them." />
        </Card>
      )}
    </Screen>
  );
}

/** Feature switch "Payslips" (Developer head, staff panel → Feature switches). */
export default function Payslips() {
  return <FeatureScreen feature="payslips" name="Payslips"><PayslipsContent /></FeatureScreen>;
}
