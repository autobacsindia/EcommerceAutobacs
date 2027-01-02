/**
 * Approvals for team heads and HR: leave (with on-duty requests), fix-day requests, and
 * (HR only) clock-ins the face/location check held for a look.
 * The tab exists only when GET /hr/me/app says this login may approve
 * (app/(tabs)/_layout.tsx); each section only if allowed for that kind.
 *
 * Nothing here is optimistic: a card leaves the list only after the server
 * accepted the decision and the list was fetched again. "Someone else decided
 * first" (409) refreshes the list and says so.
 */
import { useRef, useState } from 'react';
import { Image } from 'react-native';
import { router, useIsFocused } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, errorMessage, type Decision } from '../../src/api';
import { canApproveAnything, useCapabilityState } from '../../src/auth/capabilities';
import { canSeeStaff } from '../../src/lib/staff';
import { formatDay, formatTime } from '../../src/lib/dates';
import { halfDaysToDays } from '../../src/lib/format';
import { conflictText, decisionError, reviewReasonText, SECTION_LABEL, visibleSections, type Section } from '../../src/lib/approvals';
import { earlyWhen } from '../../src/lib/earlyLeave';
import { AWAY_LABEL, awayKind, onDutyWhen } from '../../src/lib/onDutyForm';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ComingSoon, EmptyState, ErrorState, Field, Row, Screen, Segmented, SkeletonList, T } from '../../src/ui';
import { CertificateLink } from '../../src/ui/CertificateLink';
import { ShowMore } from '../../src/ui/ShowMore';
import { usePages } from '../../src/lib/usePages';
import { FeatureScreen } from '../../src/featureFlags';

/** HR and an admin may decide at the same time: while the list is on screen it is read again by itself. */
const LIVE_MS = 30_000;
const useLive = () => ({ refetchInterval: useIsFocused() ? LIVE_MS : undefined });

const KEY = (s: Section) => ['approvals', s] as const;

function ApprovalsContent() {
  const { caps, ready } = useCapabilityState();
  const sections = visibleSections(caps);
  const [picked, setPicked] = useState<Section | null>(null);
  const section = picked && sections.includes(picked) ? picked : sections[0];
  const qc = useQueryClient();
  // Pull down: fetch the open section again (others refresh when opened).
  const refresh = () => qc.refetchQueries({ queryKey: ['approvals'], type: 'active' });

  if (!ready) {
    return (
      <Screen>
        <T kind="h1">Approvals</T>
        <SkeletonList rows={3} />
      </Screen>
    );
  }
  if (!canApproveAnything(caps) || !section) {
    return (
      <Screen>
        <T kind="h1">Approvals</T>
        <Card>
          <T kind="small">Nothing for you to approve.</T>
        </Card>
      </Screen>
    );
  }
  return (
    <Screen onRefresh={refresh}>
      <T kind="h1">Approvals</T>
      {caps.canSeeToday ? <Button label="Today at work" icon="people-outline" onPress={() => router.push('/today')} /> : null}
      {canSeeStaff(caps) ? <Button label="All staff" icon="id-card-outline" onPress={() => router.push('/staff')} /> : null}
      {sections.length > 1 ? (
        <Segmented value={section} onChange={setPicked} options={sections.map((s) => ({ value: s, label: SECTION_LABEL[s] }))} />
      ) : null}
      {section === 'leave' ? (
        <>
          <EarlyLeaveInboxList />
          <OnDutyInboxList />
          <LeaveList />
        </>
      ) : section === 'fixDay' ? (
        <FixDayList />
      ) : (
        <FacePunchList />
      )}
    </Screen>
  );
}

// ── shared ────────────────────────────────────────────────────────────────────

/**
 * One decision in flight per card, each on its own. A card stays busy until the
 * list has been fetched again, so it cannot be pressed twice on the way out.
 */
function useDecide<T>(section: Section, idOf: (item: T) => string, fn: (item: T, decision: Decision, note: string, extra: number) => Promise<unknown>) {
  const qc = useQueryClient();
  const inFlight = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, unknown>>({});
  const m = useMutation({
    mutationFn: ({ item, decision, note, extra }: { item: T; decision: Decision; note: string; extra: number }) => fn(item, decision, note, extra),
    meta: { haptic: true },
    onSettled: () => qc.invalidateQueries({ queryKey: KEY(section) }),
  });
  const decide = async (item: T, decision: Decision, note: string, extra = 0) => {
    const id = idOf(item);
    if (inFlight.current.has(id)) return;
    inFlight.current.add(id);
    setBusy(new Set(inFlight.current));
    setErrors((e) => ({ ...e, [id]: null }));
    try {
      await m.mutateAsync({ item, decision, note, extra });
    } catch (err) {
      setErrors((e) => ({ ...e, [id]: err }));
    } finally {
      inFlight.current.delete(id);
      setBusy(new Set(inFlight.current));
    }
  };
  return { decide, busy: (id: string) => busy.has(id), error: (id: string) => (errors[id] ? conflictText(errors[id]) : null) };
}

function ListState({ q, what, children }: { q: { isPending: boolean; data?: unknown; refetch: () => unknown } & Parameters<typeof ShowMore>[0]['q']; what: string; children: () => React.ReactNode }) {
  if (q.isPending) return <SkeletonList rows={4} />;
  if (q.error && !q.data) {
    if (q.error instanceof ApiError && q.error.notAvailable) return <ComingSoon what={what} />;
    return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  }
  return (
    <>
      {children()}
      <ShowMore q={q} />
    </>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <Card>
      <EmptyState icon="checkmark-done-outline" title="All clear" message={text} />
    </Card>
  );
}

/** Approve / Reject with a reason. One decision in flight per card. */
function DecisionCard({
  children,
  onDecide,
  busy,
  error,
  extra,
}: {
  children: React.ReactNode;
  onDecide: (decision: Decision, note: string) => void;
  busy: boolean;
  error: string | null;
  extra?: React.ReactNode;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);

  const decide = (d: Decision) => {
    const e = decisionError(d, note);
    setNoteError(e);
    if (!e) onDecide(d, note.trim());
  };

  return (
    <Card style={{ gap: spacing.sm }}>
      {children}
      {extra}
      {rejecting ? (
        <>
          <Field label="Why not? (they will see this)" value={note} onChangeText={setNote} error={noteError ?? undefined} maxLength={300} multiline />
          <Row style={{ gap: spacing.sm }}>
            <Button label="Back" variant="ghost" onPress={() => setRejecting(false)} disabled={busy} style={{ flex: 1 }} />
            <Button label="Reject" variant="danger" onPress={() => decide('rejected')} loading={busy} style={{ flex: 1 }} />
          </Row>
        </>
      ) : (
        <Row style={{ gap: spacing.sm }}>
          <Button label="Reject" variant="outline" onPress={() => setRejecting(true)} disabled={busy} style={{ flex: 1 }} />
          <Button label="Approve" variant="primary" onPress={() => decide('approved')} loading={busy} style={{ flex: 1 }} />
        </Row>
      )}
      {error ? <T style={{ color: colors.bad }}>{error}</T> : null}
    </Card>
  );
}


// ── leave ─────────────────────────────────────────────────────────────────────

function LeaveList() {
  const { caps } = useCapabilityState();
  const q = usePages(KEY('leave'), (c) => api.leaveInbox(c), useLive());
  const m = useDecide<{ id: string; rev?: number }>('leave', (x) => x.id, (r, d, note) => api.decideLeave(r.id, d, note, r.rev));
  return (
    <ListState q={q} what="Leave approvals">
      {() =>
        q.rows.length ? (
          q.rows.map((r) => (
            <DecisionCard
              key={r.id}
              busy={m.busy(r.id)}
              error={m.error(r.id)}
              onDecide={(d, note) => void m.decide(r, d, note)}
            >
              <Row>
                <T kind="bodyBold" style={{ flex: 1 }}>
                  {r.employeeName ?? 'Employee'}
                  {r.employeeCode ? ` · ${r.employeeCode}` : ''}
                </T>
                {r.needsManagement && r.teamClashNow?.length !== 0 ? (
                  <Chip label="Needs management" tone="bad" />
                ) : (
                  <Chip label={r.status === 'pending_head' ? 'Head step' : 'HR step'} tone="info" />
                )}
              </Row>
              <T>
                {r.leaveTypeName ?? 'Leave'} · {formatDay(r.from)}
                {r.to !== r.from ? ` – ${formatDay(r.to)}` : ''} · {halfDaysToDays(r.halfDays)} {r.halfDays === 2 ? 'day' : 'days'}
              </T>
              {r.paid === false ? <Chip label="Unpaid" tone="warn" /> : null}
              {r.reason ? <T kind="small">“{r.reason}”</T> : null}
              <CertificateLink request={r} canOpen={caps.isHr} />
              {r.teamClashNow?.length ? (
                <T kind="small" style={{ color: colors.bad }}>
                  Team clash: {r.teamClashNow.map((c) => `${c.name} (${c.dates.map(formatDay).join(', ')})`).join('; ')} also off. Only an admin can approve.
                </T>
              ) : r.needsManagement ? (
                <T kind="small">Team clash cleared — the teammate is no longer off.</T>
              ) : null}
            </DecisionCard>
          ))
        ) : (
          <Empty text="No leave waiting for you." />
        )
      }
    </ListState>
  );
}

// ── on-duty (same people and steps as leave) ─────────────────────────────────

/**
 * On-duty and work-from-home requests sit in the leave inbox: same approvers, same
 * head → HR steps. Approved on-duty counts as present; approved work from home lets
 * the person clock in and out from home. Shows nothing when empty
 * (the leave list below says "all clear").
 */
function OnDutyInboxList() {
  const q = usePages([...KEY('leave'), 'on-duty'], (c) => api.onDutyInbox(c), useLive());
  const m = useDecide<{ id: string; rev?: number }>('leave', (x) => x.id, (r, d, note) => api.decideOnDuty(r.id, d, note, r.rev));
  if (q.isPending || !q.rows.length) {
    return q.error && !(q.error instanceof ApiError && q.error.notAvailable) ? (
      <ErrorState message={`Could not load work from home and on-duty requests. ${errorMessage(q.error)}`} onRetry={() => void q.refetch()} />
    ) : null;
  }
  return (
    <>
      {q.rows.map((r) => (
        <DecisionCard
          key={r.id}
          busy={m.busy(r.id)}
          error={m.error(r.id)}
          onDecide={(d, note) => void m.decide(r, d, note)}
        >
          <Row>
            <T kind="bodyBold" style={{ flex: 1 }}>
              {r.employeeName ?? 'Employee'}
              {r.employeeCode ? ` · ${r.employeeCode}` : ''}
            </T>
            <Chip label={`${AWAY_LABEL[awayKind(r)]} · ${r.status === 'pending_head' ? 'head step' : 'HR step'}`} tone="info" />
          </Row>
          <T>
            {awayKind(r) === 'work_from_home' ? 'Working from home' : 'Working away'} · {onDutyWhen(r, formatDay)} · {r.dayCount} {r.dayCount === 1 ? 'day' : 'days'}
          </T>
          {r.place ? <T kind="small">{r.place}</T> : null}
          {r.reason ? <T kind="small">“{r.reason}”</T> : null}
          <T kind="caption">{awayKind(r) === 'work_from_home'
              ? 'If approved, they clock in and out from home on these days (no leave used).'
              : 'If approved, these days count as present (no leave used).'}</T>
        </DecisionCard>
      ))}
      <ShowMore q={q} />
    </>
  );
}

/** Leave early: one answer decides it, and it is usually for today, so it comes first. */
function EarlyLeaveInboxList() {
  const q = usePages([...KEY('leave'), 'early'], (c) => api.earlyLeaveInbox(c), useLive());
  const m = useDecide<{ id: string; rev?: number }>('leave', (x) => x.id, (r, d, note) => api.decideEarlyLeave(r.id, d, note, r.rev));
  if (q.isPending || !q.rows.length) {
    return q.error && !(q.error instanceof ApiError && q.error.notAvailable) ? (
      <ErrorState message={`Could not load leave early requests. ${errorMessage(q.error)}`} onRetry={() => void q.refetch()} />
    ) : null;
  }
  return (
    <>
      {q.rows.map((r) => (
        <DecisionCard key={r.id} busy={m.busy(r.id)} error={m.error(r.id)} onDecide={(d, note) => void m.decide(r, d, note)}>
          <Row>
            <T kind="bodyBold" style={{ flex: 1 }}>
              {r.employeeName ?? 'Employee'}
              {r.employeeCode ? ` · ${r.employeeCode}` : ''}
            </T>
            <Chip label="Leave early" tone="info" />
          </Row>
          <T>{earlyWhen(r, formatDay)}</T>
          {r.reason ? <T kind="small">“{r.reason}”</T> : null}
          <T kind="caption">If approved, there is no early mark when they clock out at this time or later.</T>
        </DecisionCard>
      ))}
      <ShowMore q={q} />
    </>
  );
}

// ── fix day (HR) ─────────────────────────────────────────────────────────────

/** The list carries the name; only an older server needs it asked for. */
function EmployeeLabel({ id, name, code }: { id?: string; name?: string; code?: string }) {
  const q = useQuery({ queryKey: ['employee-name', id], queryFn: () => api.employeeName(id!), enabled: !!id && !name, staleTime: 30 * 60_000 });
  const who = name ? { name, employeeCode: code ?? '' } : q.data;
  return <T kind="bodyBold">{who ? [who.name, who.employeeCode].filter(Boolean).join(' · ') : 'Employee'}</T>;
}

function FixDayList() {
  const q = usePages(KEY('fixDay'), (c) => api.pendingCorrections(c), useLive());
  const m = useDecide<{ id: string; rev?: number }>('fixDay', (x) => x.id, (c, d, note) => api.decideCorrection(c.id, d, note, c.rev));
  return (
    <ListState q={q} what="Fix-day requests">
      {() =>
        q.rows.length ? (
          q.rows.map((c) => (
            <DecisionCard
              key={c.id}
              busy={m.busy(c.id)}
              error={m.error(c.id)}
              onDecide={(d, note) => void m.decide(c, d, note)}
            >
              <EmployeeLabel id={c.employee} name={c.employeeName} code={c.employeeCode} />
              <T>
                {formatDay(c.date)} · {c.punchType === 'in' ? 'Clock in' : c.punchType === 'out' ? 'Clock out' : c.punchType} at {formatTime(c.at)}
              </T>
              {c.reason ? <T kind="small">“{c.reason}”</T> : null}
            </DecisionCard>
          ))
        ) : (
          <Empty text="No fix-day requests waiting." />
        )
      }
    </ListState>
  );
}

// ── face check (HR) ──────────────────────────────────────────────────────────

const PUNCH_LABEL: Record<string, string> = { in: 'Clock in', out: 'Clock out', break_start: 'Break start', break_end: 'Break end' };

/** The photo taken at that clock-in (a 5-minute link). Kept only for held punches, and only for a while. */
function PunchPhoto({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['punch-photo', id], queryFn: () => api.reviewPhoto(id), staleTime: 4 * 60_000, retry: false });
  if (q.isPending) return <T kind="caption">Loading photo…</T>;
  if (!q.data?.url) return <T kind="caption">No photo kept for this one.</T>;
  return (
    <Image
      source={{ uri: q.data.url }}
      accessibilityLabel="Photo taken at this clock-in"
      style={{ width: 132, height: 176, borderRadius: 12, backgroundColor: colors.line }}
      resizeMode="cover"
    />
  );
}

function FacePunchList() {
  const q = usePages(KEY('facePunch'), (c) => api.reviewPunches(c), useLive());
  const m = useDecide<{ id: string }>('facePunch', (x) => x.id, (p, d, note) => api.decidePunch(p.id, d, note));
  return (
    <ListState q={q} what="Face-check queue">
      {() =>
        q.rows.length ? (
          <>
            <T kind="small">Approve if the photo is this person and the time is right. Reject and the clock-in does not count.</T>
            {q.rows.map((p) => (
              <DecisionCard
                key={p.id}
                busy={m.busy(p.id)}
                error={m.error(p.id)}
                onDecide={(d, note) => void m.decide(p, d, note)}
              >
                <EmployeeLabel id={p.employee} name={p.employeeName} code={p.employeeCode} />
                <T>
                  {formatDay(p.date)} · {PUNCH_LABEL[p.type] ?? p.type} at {formatTime(p.at)}
                </T>
                <Chip label={reviewReasonText(p.reasons)} tone="warn" />
                {p.reasons.includes('face') ? <PunchPhoto id={p.id} /> : null}
              </DecisionCard>
            ))}
          </>
        ) : (
          <Empty text="No clock-ins waiting for a look." />
        )
      }
    </ListState>
  );
}

/** Feature switch "Approvals" (Developer head, staff panel → Feature switches). */
export default function Approvals() {
  return <FeatureScreen feature="approvals" name="Approvals"><ApprovalsContent /></FeatureScreen>;
}
