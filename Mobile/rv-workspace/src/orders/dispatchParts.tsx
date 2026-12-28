/**
 * Pieces the dispatch forms share: the delivery-partner picker, the "items in
 * this parcel" ticks, the attached-files strip, and a parcel's proof thumbnails.
 * Proofs are camera photos, photos from the gallery (both shrunk to a 1280 px
 * JPEG) or PDFs — the same "photo or PDF" the server takes on field `photo`.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { deskApi, errorMessage, type Frame, type ParcelProof, type WorkOrder } from '../api';
import { isPdf, OTHER_PARTNER, type PartnerValue } from '../lib/dispatch';
import { openPdf } from '../lib/openPdf';
import { AuthImage } from '../tasks/AuthImage';
import { colors, radius, spacing } from '../theme';
import { Field, T } from '../ui';
import { AttachmentStrip } from '../ui/Attachments';
import { Pressable } from '../ui/selectable';

export const CARRIERS_KEY = ['delivery-partners'] as const;

/** The partner list, read once per app run (a config list). */
export function useCarriers() {
  return useQuery({ queryKey: CARRIERS_KEY, queryFn: () => deskApi.carriers(), staleTime: Infinity });
}

function Pill({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      style={{
        paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1,
        borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card,
      }}
    >
      <T kind="label" style={{ color: on ? colors.green : colors.ink2 }}>{label}</T>
    </Pressable>
  );
}

/** Delivery partner: one tap per courier, "Other" asks for the name (and an optional tracking page). */
export function PartnerPicker({ value, onChange, label, allowNone }: { value: PartnerValue; onChange: (v: PartnerValue) => void; label: string; allowNone?: boolean }) {
  const carriers = useCarriers();
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="label">{label}</T>
      {carriers.isPending ? <T kind="small">Loading delivery partners…</T> : null}
      {carriers.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(carriers.error)}</T> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {allowNone ? <Pill label="Not known yet" on={!value.code} onPress={() => onChange({ code: '', name: '', url: '' })} /> : null}
        {(carriers.data ?? []).map((c) => (
          <Pill
            key={c.code}
            label={c.name}
            on={value.code === c.code}
            onPress={() => onChange(c.code === OTHER_PARTNER ? { code: c.code, name: value.code === OTHER_PARTNER ? value.name : '', url: value.code === OTHER_PARTNER ? value.url : '' } : { code: c.code, name: c.name, url: '' })}
          />
        ))}
      </View>
      {value.code === OTHER_PARTNER ? (
        <>
          <Field label="Delivery partner’s name" value={value.name} onChangeText={(name) => onChange({ ...value, name })} maxLength={60} />
          <Field label="Tracking page (optional, https://…)" value={value.url} onChangeText={(url) => onChange({ ...value, url })} maxLength={500} autoCapitalize="none" keyboardType="url" />
        </>
      ) : null}
    </View>
  );
}

type Line = WorkOrder['lines'][number];

function Tick({ on, label, onPress, bold }: { on: boolean; label: string; onPress: () => void; bold?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 }}>
      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.green : colors.muted} />
      <T kind={bold ? 'bodyBold' : 'body'} style={{ flex: 1 }}>{label}</T>
    </Pressable>
  );
}

/** "Items in this parcel" — starts with all ticked (one box is the common case). Hidden for a single item. */
export function ItemChooser({ lines, selected, onChange, note }: { lines: Line[]; selected: string[]; onChange: (ids: string[]) => void; note?: (l: Line) => string | null }) {
  if (lines.length < 2) return null;
  const all = lines.every((l) => selected.includes(l.itemId));
  return (
    <View>
      <T kind="label">Items in this parcel</T>
      <Tick bold on={all} label="All items" onPress={() => onChange(all ? [] : lines.map((l) => l.itemId))} />
      {lines.map((l) => {
        const on = selected.includes(l.itemId);
        const extra = note?.(l);
        return (
          <Tick
            key={l.itemId}
            on={on}
            label={`${l.name}${l.variantLabel ? ` — ${l.variantLabel}` : ''} × ${l.unshipped ?? l.quantity}${extra ? ` (${extra})` : ''}`}
            onPress={() => onChange(on ? selected.filter((x) => x !== l.itemId) : [...selected, l.itemId])}
          />
        );
      })}
    </View>
  );
}

/** Files for this upload: camera photos, photos from the gallery, or PDFs (src/ui/Attachments). */
export function PhotoStrip({ photos, onChange, max, label }: { photos: Frame[]; onChange: (p: Frame[]) => void; max: number; label: string }) {
  return <AttachmentStrip files={photos} onChange={onChange} max={max} label={label} />;
}

/** A parcel's dispatch proofs: photos open full size, a PDF opens in the phone's viewer. */
export function ProofThumbs({ proofs, title }: { proofs: ParcelProof[]; title: string }) {
  const [big, setBig] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!proofs.length) return null;
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {proofs.map((ph, i) => (isPdf(ph) ? (
          <Pressable
            key={ph.id}
            accessibilityRole="button"
            accessibilityLabel={`Open PDF ${i + 1}`}
            onPress={() => {
              setError(null);
              deskApi.downloadFile(ph.url, ph.name || `${title}-${i + 1}.pdf`)
                .then((uri) => openPdf(uri, title))
                .catch((e: unknown) => setError(errorMessage(e)));
            }}
            style={{ width: 72, height: 72, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="document-text-outline" size={24} color={colors.bad} />
            <T kind="caption">PDF</T>
          </Pressable>
        ) : (
          <AuthImage key={ph.id} url={ph.url} style={{ width: 72, height: 72 }} onPress={() => setBig(big === ph.url ? null : ph.url)} />
        )))}
      </View>
      {big ? <AuthImage url={big} style={{ width: '100%', height: 320 }} onPress={() => setBig(null)} /> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </View>
  );
}
