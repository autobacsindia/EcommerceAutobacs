/**
 * New brand / edit a brand (RV web: /team/marketing/brands/create and /[id]).
 * The marketing team and the admin (server: adminOrMarketing).
 *   GET  /brands/:id          the saved brand
 *   POST /brands              multipart: name, description, seo (+ `logo` file)
 *   PUT  /brands/:id          multipart: only the fields that changed (+ `logo` file when a new one was chosen)
 * Renaming a brand renames it on every product (the server does that). The
 * SEO box is sent only when it was changed. Before an edit is saved the brand
 * is read again, and a change someone else made to the same fields stops the
 * save. The server purges its caches; the phone purges nothing.
 */
import { useState } from 'react';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, errorMessage } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { OnePicture, SeoFields, Toggle } from '../../src/catalogue/parts';
import type { PickedFile } from '../../src/lib/attachments';
import {
  brandDraftOf, brandFields, brandValue, changedSince, EMPTY_BRAND, fieldErrorsOf, NOTHING_CHANGED, saveErrorText, seoEdited, StaleError, type BrandDraft,
} from '../../src/lib/catalogueForms';
import { loaded } from '../../src/lib/queryState';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { useBase } from '../../src/ui/useBase';

export default function BrandEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const qc = useQueryClient();
  const one = useQuery({ queryKey: CATALOGUE_KEYS.brand(id ?? 'new'), queryFn: () => catalogueApi.brand(id as string), enabled: !!id });
  const state = loaded(one);
  const [typed, setTyped] = useState<BrandDraft | null>(null);
  const [logo, setLogo] = useState<PickedFile | null>(null);
  const saved = useBase(id && state.kind === 'ready' ? state.data : null, typed !== null);
  const draft = typed ?? (saved ? brandDraftOf(saved) : EMPTY_BRAND);
  const set = (patch: Partial<BrandDraft>) => setTyped({ ...draft, ...patch });
  const check = brandFields(draft, saved, !!logo);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      const r = brandFields(draft, saved, !!logo);
      if (!r.fields) throw new Error(Object.values(r.errors)[0] ?? NOTHING_CHANGED);
      if (!id || !saved) return catalogueApi.createBrand(r.fields, logo);
      const fresh = await catalogueApi.brand(id);
      if (changedSince(saved, fresh, r.changed, brandValue).length) throw new StaleError();
      return catalogueApi.updateBrand(id, r.fields, logo);
    },
    onSuccess: () => router.back(),
    // Renaming a brand renames it on its products, and the product form's brand list changes too.
    onSettled: () => qc.invalidateQueries({ queryKey: ['catalogue'] }),
  });
  const server = fieldErrorsOf(save.error);
  const errors = typed || logo ? { ...check.errors } : {};
  const busy = save.isPending;

  if (id && state.kind === 'loading') return <Screen><Stack.Screen options={{ title: 'Brand' }} /><DetailSkeleton /></Screen>;
  if (id && state.kind === 'failed') return <Screen><Stack.Screen options={{ title: 'Brand' }} /><ErrorState message={errorMessage(state.error)} onRetry={() => void one.refetch()} /></Screen>;

  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit brand' : 'New brand' }} />
      <Card style={{ gap: spacing.md }}>
        <Field label="Brand name *" value={draft.name} onChangeText={(name) => set({ name })} maxLength={100} error={errors.name ?? server.name} editable={!busy} />
        {saved && draft.name.trim() !== saved.name ? <T kind="caption">Renaming changes the brand on every one of its products.</T> : null}
        <Field label="Description" value={draft.description} onChangeText={(description) => set({ description })} multiline editable={!busy} error={server.description} />
        {saved ? <Toggle label="On (shown on the website)" value={draft.isActive} onChange={(isActive) => set({ isActive })} disabled={busy} /> : null}
      </Card>
      <Section title="Logo">
        <OnePicture savedUrl={saved?.logo} picked={logo} onPick={setLogo} disabled={busy} label="Brand logo" />
      </Section>
      {saved && id ? <Button label="Its products" icon="cube-outline" disabled={busy} onPress={() => router.push({ pathname: '/marketing/linked-products', params: { kind: 'brand', id, name: saved.name } })} /> : null}
      <SeoFields value={draft.seo} onChange={(seo) => set({ seo })} edited={seoEdited(draft.seo, saved?.seo)} error={errors.seo} defaults={{ title: draft.name || undefined }} />
      {save.error instanceof StaleError ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="small" style={{ color: colors.bad }}>{saveErrorText(save.error)}</T>
          <Button label="Reload the brand" icon="refresh-outline" onPress={() => { save.reset(); setTyped(null); setLogo(null); void one.refetch(); }} />
        </Card>
      ) : save.error ? <T kind="small" style={{ color: colors.bad }}>{saveErrorText(save.error)}</T> : null}
      <ConfirmButton
        label={id ? 'Save changes' : 'Create brand'}
        question={id ? `Save “${draft.name.trim()}” on the live website?` : `Create the brand “${draft.name.trim()}”? It is switched on straight away.`}
        confirmLabel={id ? 'Yes, save' : 'Yes, create'}
        disabled={!check.fields || busy}
        loading={busy}
        onConfirm={() => save.mutate()}
      />
      {id && !check.fields && !Object.keys(check.errors).length ? <T kind="caption" style={{ textAlign: 'center' }}>{NOTHING_CHANGED}</T> : null}
    </Screen>
  );
}
