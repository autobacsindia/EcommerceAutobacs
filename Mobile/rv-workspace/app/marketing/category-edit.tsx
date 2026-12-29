/**
 * New category / edit a category (RV web: /team/marketing/categories/create
 * and /edit/[id]). The marketing team and the admin (server: adminOrMarketing).
 *   GET  /categories/:id                the saved category
 *   GET  /categories/admin/all?counts=false   the hubs to put a subcategory under
 *   POST /categories                    multipart: RV web's create fields (+ `image` file)
 *   PUT  /categories/:id                multipart: only the fields that changed (+ `image` file)
 * Two levels only (hub → subcategory) and only hubs can be featured — the
 * server enforces both and its message is shown. SEO goes only when changed.
 * Before an edit is saved the category is read again; a change someone else
 * made to the same fields stops the save. The server purges its caches.
 */
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, errorMessage } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { OnePicture, PickList, SeoFields, Toggle } from '../../src/catalogue/parts';
import type { PickedFile } from '../../src/lib/attachments';
import {
  categoryDraftOf, categoryFields, categoryValue, changedSince, EMPTY_CATEGORY, fieldErrorsOf, idOf, NOTHING_CHANGED, saveErrorText, seoEdited,
  StaleError, withCategoryName, type CategoryDraft,
} from '../../src/lib/catalogueForms';
import { loaded } from '../../src/lib/queryState';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { useBase } from '../../src/ui/useBase';

export default function CategoryEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const qc = useQueryClient();
  const one = useQuery({ queryKey: CATALOGUE_KEYS.category(id ?? 'new'), queryFn: () => catalogueApi.category(id as string), enabled: !!id });
  const all = useQuery({ queryKey: [...CATALOGUE_KEYS.pickers, 'categories'], queryFn: () => catalogueApi.categories(false), staleTime: 5 * 60_000 });
  const state = loaded(one);
  const [typed, setTyped] = useState<CategoryDraft | null>(null);
  const [image, setImage] = useState<PickedFile | null>(null);
  const saved = useBase(id && state.kind === 'ready' ? state.data : null, typed !== null);
  const draft = typed ?? (saved ? categoryDraftOf(saved) : EMPTY_CATEGORY);
  const set = (patch: Partial<CategoryDraft>) => setTyped({ ...draft, ...patch });
  const check = categoryFields(draft, saved, !!image);
  const hubs = useMemo(
    () => (all.data ?? []).filter((c) => !idOf(c.parent ?? null) && c._id !== id).map((c) => ({ id: c._id, label: c.name, hint: c.isActive === false ? 'switched off' : undefined })),
    [all.data, id],
  );
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      const r = categoryFields(draft, saved, !!image);
      if (!r.fields) throw new Error(Object.values(r.errors)[0] ?? NOTHING_CHANGED);
      if (!id || !saved) return catalogueApi.createCategory(r.fields, image);
      const fresh = await catalogueApi.category(id);
      if (changedSince(saved, fresh, r.changed, categoryValue).length) throw new StaleError();
      return catalogueApi.updateCategory(id, r.fields, image);
    },
    onSuccess: () => router.back(),
    onSettled: () => qc.invalidateQueries({ queryKey: ['catalogue'] }),
  });
  const server = fieldErrorsOf(save.error);
  const errors = typed || image ? check.errors : {};
  const busy = save.isPending;
  const sub = draft.parent !== null;

  if (id && state.kind === 'loading') return <Screen><Stack.Screen options={{ title: 'Category' }} /><DetailSkeleton /></Screen>;
  if (id && state.kind === 'failed') return <Screen><Stack.Screen options={{ title: 'Category' }} /><ErrorState message={errorMessage(state.error)} onRetry={() => void one.refetch()} /></Screen>;

  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit category' : 'New category' }} />
      <Card style={{ gap: spacing.md }}>
        <Field label="Name *" value={draft.name} onChangeText={(name) => setTyped(saved ? { ...draft, name } : withCategoryName(draft, name))} maxLength={100} error={errors.name ?? server.name} editable={!busy} />
        <Field label="Web address (slug) *" value={draft.slug} onChangeText={(slug) => set({ slug, slugTouched: true })} autoCapitalize="none" autoCorrect={false} error={errors.slug ?? server.slug} editable={!busy} />
        {saved && draft.slug.trim() !== saved.slug ? <T kind="caption" style={{ color: colors.warn }}>Changing the slug changes the category’s web address.</T> : null}
        <Field label="Description" value={draft.description} onChangeText={(description) => set({ description })} multiline editable={!busy} />
        <Field label="Order (lower shows first)" value={draft.order} onChangeText={(order) => set({ order })} keyboardType="numbers-and-punctuation" error={errors.order ?? server.order} editable={!busy} />
        <Toggle label="On (shown on the website)" value={draft.isActive} onChange={(isActive) => set({ isActive })} disabled={busy} />
        {!sub ? <Toggle label="Featured on the home page" hint="Only hubs can be featured." value={draft.isFeatured} onChange={(isFeatured) => set({ isFeatured })} disabled={busy} /> : null}
      </Card>

      <Section title="Where it sits">
        <Segmented
          value={sub ? 'sub' : 'hub'}
          onChange={(v) => set({ parent: v === 'hub' ? null : draft.parent ?? hubs[0]?.id ?? null })}
          options={[{ value: 'hub', label: 'Hub (top level)' }, { value: 'sub', label: 'Inside a hub' }]}
        />
        {sub ? (
          all.error && !all.data ? <ErrorState message={errorMessage(all.error)} onRetry={() => void all.refetch()} /> : (
            <View style={{ gap: spacing.sm }}>
              <PickList options={hubs} selected={draft.parent ? [draft.parent] : []} onChange={(v) => set({ parent: v[0] ?? draft.parent })} single placeholder="Hub name" error={server.parent} />
              <T kind="caption">A hub that has its own subcategories can’t move inside another — the website says so if you try.</T>
            </View>
          )
        ) : null}
      </Section>

      <Section title="Picture">
        <OnePicture savedUrl={saved?.image?.url} picked={image} onPick={setImage} disabled={busy} label="Category picture" />
        {image ? <Field label="Picture description (alt text)" value={draft.imageAlt} onChangeText={(imageAlt) => set({ imageAlt })} editable={!busy} /> : null}
      </Section>

      <SeoFields value={draft.seo} onChange={(seo) => set({ seo })} edited={seoEdited(draft.seo, saved?.seo)} error={errors.seo} defaults={{ title: draft.name || undefined }} />

      {save.error instanceof StaleError ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="small" style={{ color: colors.bad }}>{saveErrorText(save.error)}</T>
          <Button label="Reload the category" icon="refresh-outline" onPress={() => { save.reset(); setTyped(null); setImage(null); void one.refetch(); }} />
        </Card>
      ) : save.error ? <T kind="small" style={{ color: colors.bad }}>{saveErrorText(save.error)}</T> : null}
      <ConfirmButton
        label={id ? 'Save changes' : 'Create category'}
        question={`${id ? 'Save' : 'Create'} “${draft.name.trim()}” on the live website${draft.isActive ? '' : ' (switched off)'}?`}
        confirmLabel={id ? 'Yes, save' : 'Yes, create'}
        disabled={!check.fields || busy || (sub && !draft.parent)}
        loading={busy}
        onConfirm={() => save.mutate()}
      />
      {id && !check.fields && !Object.keys(check.errors).length ? <T kind="caption" style={{ textAlign: 'center' }}>{NOTHING_CHANGED}</T> : null}
    </Screen>
  );
}
