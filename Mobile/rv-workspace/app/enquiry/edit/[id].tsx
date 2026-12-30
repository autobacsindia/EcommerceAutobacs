/**
 * Make (id = "new") or edit a supplier price enquiry — RV web's EnquiryForm:
 * items (catalogue search or any typed item), details, which suppliers.
 *
 *   new   POST /supplier-enquiries      with `formKey` — one key for the life of this
 *         form, so a second press or a retry after a lost answer saves ONE enquiry.
 *   edit  PUT  /supplier-enquiries/:id  with the `updatedAt` the form was read with —
 *         if someone else saved meanwhile (or it was closed) the server answers 409;
 *         the message is shown and the enquiry is read again before another try.
 *
 * Nothing is priced here: the target price goes as typed and the server converts it.
 * The screen moves on only after the server has answered. Item photos are added on
 * the enquiry's own screen once it is saved. The in-form
 * price calculator and the quick "new supplier" box stay on RV web (Suppliers → Add
 * supplier does the last one here).
 */
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { ApiError, clientId, errorMessage, supplyApi, type EnquiryFull } from '../../../src/api';
import {
  blankItem, draftFrom, EMPTY_ENQUIRY, enquiryBody, enquiryProblem, MAX_ENQUIRY_ITEMS, UNITS,
  type EnquiryDraft, type ItemDraft, type PickedSupplier,
} from '../../../src/lib/enquiryForm';
import { waNumber } from '../../../src/lib/supply';
import { Tick } from '../../../src/sales/QuotationFormView';
import { colors, spacing } from '../../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../../src/ui';
import { DateField } from '../../../src/ui/DateField';
import { DetailSkeleton, Section } from '../../../src/ui/kit';
import { FilterChip } from '../../../src/ui/premium';
import { showToast } from '../../../src/ui/toast';
import { ENQUIRIES_KEY, enquiryKey } from '../../../src/work/keys';
import { Pressable } from '../../../src/ui/selectable';

function useDebounced<V>(v: V, ms = 300): V {
  const [out, setOut] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setOut(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return out;
}

const priceChars = (v: string) => v.replace(/[^\d.]/g, '');
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);

/** Catalogue matches for what is typed (2+ letters, searched by the server). */
function Suggestions({ query, onPick }: { query: string; onPick: (p: { id: string; name: string; sku: string }) => void }) {
  const q = useDebounced(query.trim());
  const res = useQuery({ queryKey: [...ENQUIRIES_KEY, 'products', q.toLowerCase()], queryFn: () => supplyApi.enquiryProducts(q), enabled: q.length >= 2, staleTime: 60_000 });
  const rows = (res.data ?? []).slice(0, 8);
  if (q.length < 2 || !rows.length) return null;
  if (rows.length === 1 && rows[0].name.toLowerCase() === q.toLowerCase()) return null;
  return (
    <View style={{ borderWidth: 1, borderColor: colors.line, borderRadius: 12 }} accessibilityLabel="Catalogue products">
      {rows.map((p, i) => (
        <Pressable key={p.id} onPress={() => onPick(p)} accessibilityRole="button" accessibilityLabel={`Use ${p.name}`}
          style={{ paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
          <T kind="bodyBold">{p.name}</T>
          {p.sku ? <T kind="caption">SKU {p.sku}</T> : null}
        </Pressable>
      ))}
    </View>
  );
}

function ItemCard({ n, item, onChange, onRemove }: { n: number; item: ItemDraft; onChange: (p: Partial<ItemDraft>) => void; onRemove?: () => void }) {
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <T kind="label">Item {n}</T>
        {onRemove ? (
          <Pressable onPress={onRemove} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove item ${n}`}>
            <Ionicons name="trash-outline" size={18} color={colors.bad} />
          </Pressable>
        ) : null}
      </View>
      <Field label="Product" placeholder="Search our catalogue, or type any item" value={item.name} maxLength={200} autoCorrect={false}
        onChangeText={(name) => onChange({ name, productId: null })} />
      {item.productId
        ? <T kind="caption" style={{ color: colors.green }}>✓ From our catalogue</T>
        : <Suggestions query={item.name} onPick={(p) => onChange({ name: p.name, productId: p.id, partNo: item.partNo || p.sku })} />}
      <Field label="Brand" value={item.brand} maxLength={80} onChangeText={(brand) => onChange({ brand })} />
      <Field label="Part no." value={item.partNo} maxLength={80} autoCapitalize="characters" onChangeText={(partNo) => onChange({ partNo })} />
      <Field label="Fits (vehicle)" placeholder="e.g. Creta 2020+" value={item.fitment} maxLength={160} onChangeText={(fitment) => onChange({ fitment })} />
      <Field label="Quantity" value={item.qty} keyboardType="number-pad" onChangeText={(v) => onChange({ qty: digits(v) })} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }} accessibilityLabel="Unit">
        {UNITS.map((u) => <FilterChip key={u} label={u} on={item.unit === u} onPress={() => onChange({ unit: u })} />)}
      </View>
      <Field label="Target / last price ₹ (per unit, before GST) — optional" value={item.target} keyboardType="decimal-pad" maxLength={12}
        onChangeText={(v) => onChange({ target: priceChars(v) })} />
      <Field label="Specs / details" placeholder="e.g. black finish, 12V, with wiring harness" value={item.note} maxLength={300} onChangeText={(note) => onChange({ note })} />
      {item.id && onRemove ? <T kind="caption">Removing a saved item also removes its quotes and photos when you save.</T> : null}
    </Card>
  );
}

function SupplierChooser({ picked, onChange }: { picked: PickedSupplier[]; onChange: (s: PickedSupplier[]) => void }) {
  const [text, setText] = useState('');
  const term = useDebounced(text.trim(), 250);
  const res = useQuery({ queryKey: [...ENQUIRIES_KEY, 'supplier-options', term.toLowerCase()], queryFn: () => supplyApi.enquirySuppliers(term), staleTime: 30_000 });
  const isPicked = (id: string) => picked.some((p) => p.id === id);
  const toggle = (s: PickedSupplier) => onChange(isPicked(s.id) ? picked.filter((p) => p.id !== s.id) : [...picked, { id: s.id, name: s.name, phone: s.phone }]);
  const rows = res.data ?? [];
  return (
    <Section title="Send to which suppliers?">
      <Card style={{ gap: spacing.sm }}>
        {picked.length ? (
          <View style={{ gap: 6 }} accessibilityLabel="Picked suppliers">
            {picked.map((s) => (
              <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <T kind="bodyBold" style={{ flex: 1 }}>{s.name}{!waNumber(s.phone) ? ' · no WhatsApp no.' : ''}</T>
                <Pressable onPress={() => toggle(s)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${s.name}`}>
                  <Ionicons name="close-circle" size={20} color={colors.muted} />
                </Pressable>
              </View>
            ))}
          </View>
        ) : <T kind="small">None picked yet.</T>}
        <Field label="Search saved suppliers" value={text} onChangeText={setText} autoCorrect={false} maxLength={100} />
        {res.isPending ? <T kind="small">Loading suppliers…</T>
          : res.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(res.error)}</T>
          : rows.length === 0 ? <T kind="small">{term ? 'No saved supplier matches.' : 'No suppliers saved yet.'} Add one in Suppliers.</T>
          : rows.slice(0, 25).map((s) => (
            <Pressable key={s.id} onPress={() => toggle(s)} accessibilityRole="checkbox" accessibilityState={{ checked: isPicked(s.id) }}
              style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.line }}>
              <Ionicons name={isPicked(s.id) ? 'checkbox' : 'square-outline'} size={22} color={isPicked(s.id) ? colors.green : colors.muted} />
              <View style={{ flex: 1 }}>
                <T kind="bodyBold" numberOfLines={1}>{s.name}</T>
                <T kind="caption" numberOfLines={1}>{s.phone || 'No phone saved'}{s.contactPerson ? ` · ${s.contactPerson}` : ''}</T>
              </View>
            </Pressable>
          ))}
        {rows.length > 25 ? <T kind="caption">Showing the first 25 — search to narrow it down.</T> : null}
      </Card>
    </Section>
  );
}

export default function EnquiryFormScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const qc = useQueryClient();
  // Read fresh for an edit: the `updatedAt` sent back must be the one this form was filled from.
  const loaded = useQuery({ queryKey: [...enquiryKey(id), 'edit'], queryFn: () => supplyApi.enquiry(id), enabled: !isNew, staleTime: 0, gcTime: 0 });
  const [draft, setDraft] = useState<EnquiryDraft | null>(() => (isNew ? EMPTY_ENQUIRY() : null));
  const [base, setBase] = useState<EnquiryFull | null>(null);
  const [formKey] = useState(clientId);
  const [problem, setProblem] = useState('');
  const [stale, setStale] = useState(false);
  const seededFrom = useRef<string | null>(null);

  useEffect(() => {
    const e = loaded.data;
    if (!e || seededFrom.current === e.updatedAt) return;
    seededFrom.current = e.updatedAt;
    setBase(e);
    setDraft(draftFrom(e));
    setStale(false);
  }, [loaded.data]);

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (d: EnquiryDraft) => (isNew
      ? supplyApi.createEnquiry(enquiryBody(d, { formKey }))
      : supplyApi.updateEnquiry(id, enquiryBody(d, { updatedAt: base!.updatedAt }))),
    onSuccess: (next) => {
      qc.setQueryData(enquiryKey(next.id), next);
      void qc.invalidateQueries({ queryKey: ENQUIRIES_KEY, predicate: (q) => q.queryKey[1] !== 'one' });
      showToast({ text: isNew ? `${next.ref} saved — send it to each supplier.` : 'Enquiry saved.', tone: 'ok' });
      if (isNew) router.replace({ pathname: '/enquiry/[id]', params: { id: next.id } });
      else router.back();
    },
    onError: (err) => {
      setProblem(errorMessage(err));
      // Someone else changed it (or closed it): this form's copy is out of date and cannot be saved.
      if (!isNew && err instanceof ApiError && err.status === 409) setStale(true);
    },
  });

  if (!isNew && loaded.isPending) return <Screen><Stack.Screen options={{ title: 'Edit enquiry' }} /><DetailSkeleton /></Screen>;
  if (!isNew && !loaded.data) return <Screen><Stack.Screen options={{ title: 'Edit enquiry' }} /><ErrorState message={errorMessage(loaded.error)} onRetry={() => void loaded.refetch()} /></Screen>;
  if (!draft) return <Screen><DetailSkeleton /></Screen>;
  if (base?.status === 'closed') {
    return <Screen><Stack.Screen options={{ title: base.ref }} /><Card><T>This enquiry is closed — reopen it first.</T></Card><Button label="Back" onPress={() => router.back()} /></Screen>;
  }

  const setItem = (key: string, patch: Partial<ItemDraft>) => setDraft((d) => (d ? { ...d, items: d.items.map((i) => (i.key === key ? { ...i, ...patch } : i)) } : d));
  const submit = () => {
    const p = enquiryProblem(draft);
    setProblem(p);
    if (!p && !save.isPending) save.mutate(draft);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: isNew ? 'New enquiry' : `Edit ${base?.ref ?? 'enquiry'}` }} />
      <Section title="What do you need?">
        {draft.items.map((it, idx) => (
          <ItemCard key={it.key} n={idx + 1} item={it} onChange={(p) => setItem(it.key, p)}
            onRemove={draft.items.length > 1 ? () => setDraft({ ...draft, items: draft.items.filter((x) => x.key !== it.key) }) : undefined} />
        ))}
        {draft.items.length < MAX_ENQUIRY_ITEMS
          ? <Button label="Add another item" icon="add" onPress={() => setDraft({ ...draft, items: [...draft.items, blankItem()] })} />
          : null}
      </Section>

      <Section title="Details">
        <Card style={{ gap: spacing.sm }}>
          <DateField label="Needed by" value={draft.neededBy} onChange={(neededBy) => setDraft({ ...draft, neededBy })} />
          {draft.neededBy ? <Button label="No date" variant="ghost" onPress={() => setDraft({ ...draft, neededBy: '' })} /> : null}
          <Field label="Deliver to" placeholder="e.g. Kochi, Kerala" value={draft.deliverTo} maxLength={200} onChangeText={(deliverTo) => setDraft({ ...draft, deliverTo })} />
          <Field label="Remarks" placeholder="e.g. Please quote GST separately and mention the warranty." value={draft.notes} maxLength={1000} multiline
            onChangeText={(notes) => setDraft({ ...draft, notes })} />
          <Tick label="Show our target price to suppliers" on={draft.showTargetPrice} onChange={(showTargetPrice) => setDraft({ ...draft, showTargetPrice })} />
          <T kind="caption">Off by default — a supplier who sees our target usually quotes exactly that.</T>
        </Card>
      </Section>

      <SupplierChooser picked={draft.suppliers} onChange={(suppliers) => setDraft({ ...draft, suppliers })} />

      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {stale ? (
        <Button label="Read the enquiry again (what you typed here is dropped)" icon="refresh" loading={loaded.isFetching}
          onPress={() => { setProblem(''); void loaded.refetch(); }} />
      ) : (
        <Button label={isNew ? 'Save and send' : 'Save changes'} variant="primary" loading={save.isPending} onPress={submit} />
      )}
      <T kind="caption" style={{ textAlign: 'center' }}>
        {isNew ? 'Saving gives the reference number. Then open each supplier’s WhatsApp from the enquiry.' : 'Suppliers you keep hold on to their sent and reply history.'}
        {' '}Item photos are added on the enquiry itself, once it is saved.
      </T>
    </Screen>
  );
}
