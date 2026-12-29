/**
 * Fuel / travel claim (RV web: Payments → Raise an expense → Reimbursement) —
 * every team the server offers it to (expense-options carries `reimbursement`).
 *   GET  /payment-requests/expense-options         kinds, today's per-km fuel rate, limits, last payee
 *   POST /payment-requests/expenses (multipart)    category=reimbursement, reimbursement={type,on,km?,from,to},
 *                                                  amount (NOT for Fuel), description, payee, clientId, bill[]
 * A FUEL claim sends kilometres only: the server works the amount out as
 * km × its own rate and ignores anything else. The figure shown while typing is
 * a preview, labelled so. `clientId` (one per open form) makes a retried send
 * safe: the server answers with the first request instead of raising a second.
 * Nothing shows as raised until the server says so. Bills are photos or PDFs.
 * Paying into a bank account (account number / IFSC) stays on RV web — here
 * the payee is a name, optionally with a UPI ID.
 */
import { useRef, useState, type ReactNode } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clientId as newClientId, errorMessage, teamsApi, type Frame, type ReimbursementOptions, type ReimbursementType } from '../../src/api';
import { useMe } from '../../src/auth/session';
import { claimPayload, claimProblem, emptyClaim, fuelPreview, kmText, type ClaimDraft } from '../../src/lib/claims';
import { addDays, istDate } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { Choice } from '../../src/returns/ReturnForms';
import { AttachButtons, AttachedFiles } from '../../src/ui/Attachments';
import { EXPENSE_OPTIONS_KEY, HOME_KEY, MY_PAYMENTS_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { DateField } from '../../src/ui/DateField';
import { DetailSkeleton, Empty } from '../../src/ui/kit';
import { TEAMS, TeamPicker } from '../../src/ui/TeamPicker';

const REIMBURSEMENT = 'reimbursement';
const MAX_BILLS = 5;

export default function FuelClaim() {
  // The admin names the team the claim is for (the server needs one from them).
  const admin = useMe().role === 'admin';
  const params = useLocalSearchParams<{ team?: string }>();
  const [team, setTeam] = useState(typeof params.team === 'string' && TEAMS.some((t) => t.value === params.team) ? params.team : '');
  const options = useQuery({
    queryKey: [...EXPENSE_OPTIONS_KEY, admin ? team : 'own'],
    queryFn: () => teamsApi.expenseOptions(admin ? team : undefined),
    staleTime: 10 * 60_000,
    enabled: !admin || !!team,
  });
  const teamCard = admin ? (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">Which team is this claim for?</T>
      <TeamPicker value={team} onChange={setTeam} />
      {team ? null : <T kind="small">Choose a team to open the form.</T>}
    </Card>
  ) : null;
  if (admin && !team) return <Screen>{teamCard}</Screen>;
  if (options.isPending) return <DetailSkeleton />;
  if (options.error && !options.data) return <ErrorState message={errorMessage(options.error)} onRetry={() => void options.refetch()} />;
  const o = options.data?.reimbursement ?? null;
  if (!o) return <Screen><Empty icon="car-outline" title="No fuel or travel claims for your team" hint="The server does not offer this form to you. Ask accounts if that looks wrong." /></Screen>;
  return <Form key={team} o={o} team={admin ? team : undefined} top={teamCard} />;
}

function Form({ o, team, top }: { o: ReimbursementOptions; team?: string; top?: ReactNode }) {
  const me = useMe();
  const qc = useQueryClient();
  const cid = useRef(newClientId());
  const today = istDate();
  // Like RV web: start from the person's last UPI payee, when there is one.
  const last = o.lastPayee;
  const lastUpi = last?.method === 'upi' && last.upiId ? last.upiId : '';
  const [claim, setClaim] = useState<ClaimDraft>(() => emptyClaim(today));
  const [amount, setAmount] = useState('');
  const [details, setDetails] = useState('');
  const [payTo, setPayTo] = useState(last?.name || me.name);
  const [method, setMethod] = useState<'' | 'upi'>(lastUpi ? 'upi' : '');
  const [upiId, setUpiId] = useState(lastUpi);
  const [bills, setBills] = useState<Frame[]>([]);
  const [problem, setProblem] = useState('');

  const fuel = claim.type === 'fuel';
  const typedAmount = amount.replace(/,/g, '').trim();
  const send = useMutation({
    meta: { haptic: true },
    mutationFn: () => teamsApi.raiseExpense({
      category: REIMBURSEMENT,
      description: details,
      payee: { name: payTo, method, upiId },
      amount: fuel ? undefined : typedAmount,
      reimbursement: claimPayload(claim),
      bills,
      clientId: cid.current,
      team,
    }),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: MY_PAYMENTS_KEY }), qc.invalidateQueries({ queryKey: HOME_KEY })]);
      router.back();
    },
  });

  const set = <K extends keyof ClaimDraft>(k: K) => (v: ClaimDraft[K]) => { setProblem(''); send.reset(); setClaim((c) => ({ ...c, [k]: v })); };
  const km = Number(claim.km);
  const submit = () => {
    const p = (!fuel && !/^\d+(\.\d{1,2})?$/.test(typedAmount) ? 'Enter the amount in ₹ (at least ₹1).' : '')
      || claimProblem(claim, o, { amount: Number(typedAmount), details, bills: bills.length, today })
      || (payTo.trim().length < 2 ? 'Say who is to be paid — fill in “Pay to”.' : '')
      || (method === 'upi' && !upiId.trim() ? 'Enter the UPI ID, or choose “No payee details”.' : '');
    setProblem(p);
    if (!p) send.mutate();
  };

  return (
    <Screen>
      {top}
      <Card style={{ gap: spacing.sm }}>
        <T kind="label">What kind?</T>
        <Choice<ReimbursementType> value={claim.type} onChange={set('type')} options={o.types} />
        <DateField label="Date of the expense" value={claim.on} onChange={set('on')} max={today} min={o.maxAgeDays > 0 ? addDays(today, -o.maxAgeDays) : undefined} />
        {fuel ? (
          <>
            <Field label="Kilometres driven" value={claim.km} onChangeText={set('km')} keyboardType="decimal-pad" placeholder="e.g. 42" />
            <T kind="small">
              {Number.isFinite(km) && km > 0
                ? `${kmText(km)} km × ${rupees(o.fuelRatePerKm)} = about ${rupees(fuelPreview(km, o.fuelRatePerKm))} (estimate — the server works out the amount)`
                : `Paid at ${rupees(o.fuelRatePerKm)} per km. You enter the kilometres; the server works out the amount.`}
            </T>
          </>
        ) : (
          <Field label="Amount ₹" value={amount} onChangeText={(v) => { setProblem(''); setAmount(v); }} keyboardType="decimal-pad" />
        )}
        <Field label="From" value={claim.from} onChangeText={set('from')} maxLength={120} placeholder="e.g. Warehouse, Peenya" />
        <Field label="To" value={claim.to} onChangeText={set('to')} maxLength={120} placeholder="e.g. Supplier, Whitefield" />
        <Field label={claim.type === 'other' ? 'Details (what it was for)' : 'Details (optional)'} value={details} onChangeText={(v) => { setProblem(''); setDetails(v); }} multiline maxLength={1000} />
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <T kind="label">Pay to</T>
        <Field label="Name" value={payTo} onChangeText={(v) => { setProblem(''); setPayTo(v); }} maxLength={120} />
        <Segmented value={method === 'upi' ? 'upi' : 'none'} onChange={(v) => setMethod(v === 'upi' ? 'upi' : '')}
          options={[{ value: 'none', label: 'No payee details' }, { value: 'upi', label: 'UPI' }]} />
        {method === 'upi' ? <Field label="UPI ID" value={upiId} onChangeText={(v) => { setProblem(''); setUpiId(v); }} autoCapitalize="none" autoCorrect={false} maxLength={100} /> : null}
        <T kind="caption">To be paid into a bank account, raise the claim on RV web.</T>
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <T kind="label">Bills ({bills.length}/{MAX_BILLS})</T>
        {!fuel ? <T kind="caption">Claims above {rupees(o.billRequiredAbove)} need the bill.</T> : null}
        <AttachedFiles files={bills} onChange={setBills} />
        <AttachButtons files={bills} onChange={setBills} max={MAX_BILLS} />
      </Card>

      {problem ? <T style={{ color: colors.bad }}>{problem}</T> : null}
      {send.error ? <T style={{ color: colors.bad }}>{errorMessage(send.error)}</T> : null}
      <Button label="Send to accounts" variant="primary" icon="send-outline" onPress={submit} loading={send.isPending} />
    </Screen>
  );
}
