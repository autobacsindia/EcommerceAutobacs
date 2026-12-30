/**
 * One supplier partner (RV web: /team/partners?id=) — procurement and the admin.
 *   GET  /procurement/partners/accounts/:id
 *   POST …/approve            { mode:'new' } | { mode:'link', supplierId, copyBank }   only while "Waiting for review"
 *   POST …/request-changes | reject | suspend { note }      POST …/unsuspend { note:'' }
 *   PATCH …/roles            { warehouse, buyer }
 * Buttons follow the account's server status exactly as RV web's do. Every
 * step asks first; the screen is replaced only by the server's answer; a
 * refusal (409: someone else decided) shows the server's words and re-reads.
 * RV web sends no version field on these.
 *
 * Bank details: the phone shows the account name, the last four digits and the
 * IFSC only — never the full number — and this read is not kept after the
 * screen closes (gcTime 0). Linking is offered to the suppliers the SERVER
 * says look like the same company (possibleSuppliers); searching the whole
 * directory stays on RV web. The uploaded papers open in the phone's viewer.
 *
 * POST …/reset-password gives a temporary password ONCE. It lives in this
 * screen's state only (never the query or mutation cache) and goes when the
 * card is closed or the screen is left.
 */
import { useState } from 'react';
import { Switch, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, partnersApi, type ApproveAccountInput, type LoginCredentials, type PartnerAccount, type PartnerAccountAction, type PartnerDocument, type PartnerRoles } from '../../../src/api';
import { formatWhen } from '../../../src/lib/dates';
import { openDocument } from '../../../src/lib/openPdf';
import { CredentialsCard } from '../../../src/partners/CredentialsCard';
import { ACCOUNT_STATUS_LABEL, partnerRolesOf } from '../../../src/lib/partners';
import { PARTNERS_KEY, SUPPLIERS_KEY, partnerAccountKey } from '../../../src/work/keys';
import { colors, spacing } from '../../../src/theme';
import { Button, Card, Chip, ErrorState, Screen, Segmented, T } from '../../../src/ui';
import { ConfirmButton } from '../../../src/ui/ConfirmButton';
import { ContactButtons } from '../../../src/ui/Contact';
import { DetailSkeleton, ReasonBox, Section } from '../../../src/ui/kit';
import { usePullRefresh } from '../../../src/ui/usePullRefresh';

function Line({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return <T kind="small"><T kind="caption">{label}  </T>{value}</T>;
}

const PAPERS: { kind: PartnerDocument; label: string; none: string; of: (a: PartnerAccount) => { contentType: string } | null | undefined }[] = [
  { kind: 'gst-certificate', label: 'GST certificate', none: 'No GST certificate', of: (a) => a.documents?.gstCertificate },
  { kind: 'cancelled-cheque', label: 'Cancelled cheque', none: 'No cancelled cheque', of: (a) => a.documents?.cancelledCheque },
];

function Papers({ a }: { a: PartnerAccount }) {
  const open = useMutation({
    mutationFn: async (p: { kind: PartnerDocument; label: string; contentType: string }) =>
      openDocument(await partnersApi.document(a.id, p.kind, p.contentType), `${a.companyName}: ${p.label}`, p.contentType),
  });
  return (
    <View style={{ gap: spacing.sm }}>
      {PAPERS.map((p) => {
        const file = p.of(a);
        return file
          ? <Button key={p.kind} label={p.label} icon="document-text-outline" disabled={open.isPending} loading={open.isPending && open.variables?.kind === p.kind} onPress={() => open.mutate({ kind: p.kind, label: p.label, contentType: file.contentType })} />
          : <T key={p.kind} kind="caption">{p.none}</T>;
      })}
      {open.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(open.error)}</T> : null}
    </View>
  );
}

const ROLE_TEXT = {
  warehouse: { label: 'Warehouse partner', hint: 'Keeps their own spare-parts stock in the app: products, QR / barcode labels, scanning, godowns, our enquiries and payments.' },
  buyer: { label: 'Carkart buyer', hint: 'Buys in bulk from Carkart at trade prices: shop, cart, orders.' },
};

/** Which parts of the Partner app this account has. Saved only when changed; at least one stays on. */
function Roles({ a, onSaved }: { a: PartnerAccount; onSaved: (next: PartnerAccount) => void }) {
  const saved = partnerRolesOf(a);
  const [draft, setDraft] = useState<PartnerRoles | null>(null);
  const roles = draft ?? saved;
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (r: PartnerRoles) => partnersApi.setAccountRoles(a.id, r),
    onSuccess: (next) => { setDraft(null); onSaved(next); },
  });
  const none = !roles.warehouse && !roles.buyer;
  const changed = roles.warehouse !== saved.warehouse || roles.buyer !== saved.buyer;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">What they can do in the app</T>
      {(['warehouse', 'buyer'] as const).map((r) => (
        <View key={r} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <View style={{ flex: 1, gap: 2 }}>
            <T>{ROLE_TEXT[r].label}</T>
            <T kind="caption">{ROLE_TEXT[r].hint}</T>
          </View>
          <Switch value={roles[r]} disabled={save.isPending} accessibilityLabel={ROLE_TEXT[r].label} onValueChange={(on) => { save.reset(); setDraft({ ...roles, [r]: on }); }} />
        </View>
      ))}
      {none ? <T kind="small" style={{ color: colors.bad }}>Keep at least one switched on.</T> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {changed ? <Button label="Save" variant="primary" disabled={none} loading={save.isPending} onPress={() => save.mutate(roles)} /> : null}
    </Card>
  );
}

function Approve({ a, busy, onApprove }: { a: PartnerAccount; busy: boolean; onApprove: (body: ApproveAccountInput) => void }) {
  const options = a.possibleSuppliers ?? [];
  const [mode, setMode] = useState<'link' | 'new'>(options.length ? 'link' : 'new');
  const [picked, setPicked] = useState<string | null>(options[0]?.id ?? null);
  const [copyBank, setCopyBank] = useState(false);
  const chosen = options.find((s) => s.id === picked) ?? null;
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">Approve</T>
      <T kind="caption">Every app supplier is tied to one supplier in our Suppliers list (that is where we pay them). If we already buy from them, link them; otherwise add them as new.</T>
      <Segmented
        value={mode}
        onChange={setMode}
        options={[{ value: 'link', label: 'We already buy from them', disabled: options.length === 0 }, { value: 'new', label: 'New supplier' }]}
      />
      {mode === 'link' ? (
        <View style={{ gap: spacing.sm }}>
          {options.map((s) => (
            <Button
              key={s.id}
              label={[s.name, s.accountMasked ? `A/c ${s.accountMasked}` : s.upiId].filter(Boolean).join(' · ')}
              variant={picked === s.id ? 'primary' : 'outline'}
              onPress={() => setPicked(s.id)}
            />
          ))}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Switch value={copyBank} onValueChange={setCopyBank} accessibilityLabel="Use the app’s bank details" />
            <T kind="small" style={{ flex: 1 }}>Use the app’s bank details for this supplier (accounts will see a “bank details changed” warning)</T>
          </View>
        </View>
      ) : null}
      <ConfirmButton
        label={mode === 'new' ? 'Approve as a new supplier' : 'Approve and link'}
        variant="primary"
        disabled={busy || (mode === 'link' && !chosen)}
        loading={busy}
        question={mode === 'new'
          ? `Approve ${a.companyName} and add them to our Suppliers list? They can then list products in the app.`
          : `Approve ${a.companyName} and link them to “${chosen?.name ?? ''}”${copyBank ? ', replacing that supplier’s bank details with the app’s' : ''}? They can then list products in the app.`}
        confirmLabel="Yes, approve"
        onConfirm={() => onApprove(mode === 'new' ? { mode: 'new' } : { mode: 'link', supplierId: chosen!.id, copyBank })}
      />
    </Card>
  );
}

const NOTE: Record<Exclude<PartnerAccountAction, 'unsuspend'>, { label: string; ask: string; placeholder: string; confirm: string }> = {
  'request-changes': { label: 'Ask to fix', ask: 'What should they fix? (the supplier sees this in the app)', placeholder: 'e.g. The GST certificate photo is blurry — please send a clear one.', confirm: 'Send to the supplier' },
  reject: { label: 'Reject', ask: 'Why are we not taking this supplier? Final — they are signed out and see the reason.', placeholder: 'e.g. We only work with registered parts dealers.', confirm: 'Reject the supplier' },
  suspend: { label: 'Disable login', ask: 'Why disable this login? They are signed out; their live products stay as they are.', placeholder: 'e.g. Stock was wrong three times this month.', confirm: 'Disable the login' },
};

export default function PartnerAccountScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  // Bank and tax details: not kept once this screen closes.
  const one = useQuery({ queryKey: partnerAccountKey(id), queryFn: () => partnersApi.account(id), gcTime: 0 });
  const [asking, setAsking] = useState<Exclude<PartnerAccountAction, 'unsuspend'> | null>(null);
  const [notice, setNotice] = useState('');
  const done = (next: PartnerAccount, msg: string) => {
    qc.setQueryData(partnerAccountKey(id), next);
    void qc.invalidateQueries({ queryKey: PARTNERS_KEY, predicate: (q) => q.queryKey[1] !== 'account' });
    setAsking(null);
    setNotice(msg);
  };
  // A refusal (already decided by someone else): show the server's words and read it again.
  const reread = () => void qc.invalidateQueries({ queryKey: partnerAccountKey(id) });
  const approve = useMutation({
    meta: { haptic: true },
    mutationFn: (body: ApproveAccountInput) => partnersApi.approveAccount(id, body),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: SUPPLIERS_KEY });
      done(r.account, r.bankChanged
        ? 'Approved. The supplier’s bank details changed — accounts will see a warning on the next payment.'
        : 'Approved. The supplier can now list products.');
    },
    onError: reread,
  });
  const act = useMutation({
    meta: { haptic: true },
    mutationFn: ({ action, note }: { action: PartnerAccountAction; note: string }) => partnersApi.accountAction(id, action, note),
    onSuccess: (next) => done(next, 'Saved.'),
    onError: reread,
  });
  // The answer goes straight to this screen's state, so no cache ever holds the password.
  const [fresh, setFresh] = useState<LoginCredentials | null>(null);
  const reset = useMutation({
    meta: { haptic: true },
    mutationFn: async () => { setFresh(await partnersApi.resetLogin(id)); },
    onSettled: () => qc.invalidateQueries({ queryKey: PARTNERS_KEY }),
  });
  const pull = usePullRefresh(reread);
  const a = one.data;
  const busy = approve.isPending || act.isPending;
  const err = approve.error || act.error;
  const noteButtons = (actions: Exclude<PartnerAccountAction, 'unsuspend'>[]) => (asking ? (
    <ReasonBox
      label={NOTE[asking].ask}
      placeholder={NOTE[asking].placeholder}
      confirmLabel={NOTE[asking].confirm}
      busy={act.isPending}
      onCancel={() => setAsking(null)}
      onConfirm={(note) => act.mutate({ action: asking, note })}
    />
  ) : (
    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
      {actions.map((x) => (
        <Button key={x} label={NOTE[x].label} variant={x === 'request-changes' ? 'outline' : 'danger'} style={{ flex: 1 }} disabled={busy} onPress={() => { act.reset(); setAsking(x); }} />
      ))}
    </View>
  ));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: a?.companyName ?? 'Supplier partner' }} />
      {one.isPending ? <DetailSkeleton /> : null}
      {one.error && !a ? <ErrorState message={errorMessage(one.error)} onRetry={() => void one.refetch()} /> : null}
      {a ? (
        <>
          <Card style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <T kind="bodyBold">{a.companyName}</T>
              <Chip label={ACCOUNT_STATUS_LABEL[a.status] ?? a.status} tone={a.status === 'approved' ? 'ok' : a.status === 'in_review' ? 'warn' : 'grey'} />
            </View>
            <Line label="Contact" value={a.contactName} />
            <Line label="Address" value={[a.address, a.city].filter(Boolean).join(', ')} />
            <Line label="GST number" value={a.gstin} />
            <Line label="PAN" value={a.pan} />
            <Line label="Bank" value={a.bank?.accountLast4 ? `${a.bank.accountName} · ••••${a.bank.accountLast4} · ${a.bank.ifsc}` : ''} />
            <Line label="UPI" value={a.bank?.upiId} />
            <Line label="Linked supplier" value={a.linkedSupplier?.name} />
            <Line label="Login made by" value={a.createdByStaffName} />
            {a.status === 'approved' || a.status === 'suspended' ? <Line label="Password" value={a.mustChangePassword ? 'Temporary — they have not set their own yet' : 'Their own'} /> : null}
            {a.reviewNote ? <Line label="Our note" value={a.reviewNote} /> : null}
            {a.reviewedAt ? <T kind="caption">Reviewed {formatWhen(a.reviewedAt)}{a.reviewedByName ? ` by ${a.reviewedByName}` : ''}</T> : null}
            <Papers a={a} />
            <ContactButtons phone={a.phone} email={a.email} />
          </Card>
          {notice ? <T kind="small" style={{ color: colors.green }}>{notice}</T> : null}
          {err ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(err)}</T> : null}
          {a.status !== 'rejected' ? <Roles a={a} onSaved={(next) => done({ ...a, ...next }, 'Saved. Their app shows this the next time it refreshes.')} /> : null}
          {a.status === 'in_review' ? (
            <>
              {/* Keyed by the server's suggestions so a re-read starts the choice again. */}
              <Approve key={(a.possibleSuppliers ?? []).map((s) => s.id).join(',')} a={a} busy={busy} onApprove={(body) => approve.mutate(body)} />
              <Section title="Or">{noteButtons(['request-changes', 'reject'])}</Section>
            </>
          ) : null}
          {a.status === 'changes_requested' ? noteButtons(['reject']) : null}
          {a.status === 'approved' ? noteButtons(['suspend']) : null}
          {a.status === 'suspended' ? (
            <ConfirmButton
              label="Enable login"
              variant="primary"
              loading={act.isPending}
              question={`Let ${a.companyName} sign in to the Partner app again?`}
              confirmLabel="Yes, enable"
              onConfirm={() => act.mutate({ action: 'unsuspend', note: '' })}
            />
          ) : null}
          {fresh ? <CredentialsCard result={fresh} heading="New temporary password" onClose={() => setFresh(null)} /> : null}
          {reset.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(reset.error)}</T> : null}
          {(a.status === 'approved' || a.status === 'suspended') && !fresh ? (
            <ConfirmButton
              label="Reset password"
              variant="outline"
              icon="key-outline"
              loading={reset.isPending}
              question={`Give ${a.companyName} a new temporary password? Their old password stops working and every phone they use is signed out. You will see the new password once, to send them.`}
              confirmLabel="Yes, reset it"
              onConfirm={() => reset.mutate()}
            />
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
