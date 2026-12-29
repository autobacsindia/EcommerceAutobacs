/**
 * New vehicle / edit a vehicle (RV web: /team/marketing/vehicles/create and /[id]).
 * The marketing team and the admin (server: adminOrMarketing).
 *   GET  /vehicles/:id       the saved vehicle
 *   POST /vehicles           multipart: make, model, slug, isActive, imageAlt (+ `image` file)
 *   PUT  /vehicles/:id       multipart: only the fields that changed (+ `image` file)
 * A make that is a near-duplicate of an existing one ("Toyta") is refused by
 * the server with its own message. Before an edit is saved the vehicle is read
 * again; a change someone else made to the same fields stops the save.
 */
import { useState } from 'react';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, errorMessage } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { OnePicture, Toggle } from '../../src/catalogue/parts';
import type { PickedFile } from '../../src/lib/attachments';
import {
  changedSince, EMPTY_VEHICLE, fieldErrorsOf, NOTHING_CHANGED, saveErrorText, StaleError, vehicleDraftOf, vehicleFields, vehicleValue, withMakeModel,
  type VehicleDraft,
} from '../../src/lib/catalogueForms';
import { loaded } from '../../src/lib/queryState';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { useBase } from '../../src/ui/useBase';

export default function VehicleEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const qc = useQueryClient();
  const one = useQuery({ queryKey: CATALOGUE_KEYS.vehicle(id ?? 'new'), queryFn: () => catalogueApi.vehicle(id as string), enabled: !!id });
  const state = loaded(one);
  const [typed, setTyped] = useState<VehicleDraft | null>(null);
  const [image, setImage] = useState<PickedFile | null>(null);
  const saved = useBase(id && state.kind === 'ready' ? state.data : null, typed !== null);
  const draft = typed ?? (saved ? vehicleDraftOf(saved) : EMPTY_VEHICLE);
  const set = (patch: Partial<VehicleDraft>) => setTyped({ ...draft, ...patch });
  const setName = (patch: { make?: string; model?: string }) => setTyped(saved ? { ...draft, ...patch } : withMakeModel(draft, patch));
  const check = vehicleFields(draft, saved, !!image);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      const r = vehicleFields(draft, saved, !!image);
      if (!r.fields) throw new Error(Object.values(r.errors)[0] ?? NOTHING_CHANGED);
      if (!id || !saved) return catalogueApi.createVehicle(r.fields, image);
      const fresh = await catalogueApi.vehicle(id);
      if (changedSince(saved, fresh, r.changed, vehicleValue).length) throw new StaleError();
      return catalogueApi.updateVehicle(id, r.fields, image);
    },
    onSuccess: () => router.back(),
    // The product form's vehicle pick-list is read again too.
    onSettled: () => qc.invalidateQueries({ queryKey: ['catalogue'] }),
  });
  const server = fieldErrorsOf(save.error);
  const errors = typed || image ? check.errors : {};
  const busy = save.isPending;

  if (id && state.kind === 'loading') return <Screen><Stack.Screen options={{ title: 'Vehicle' }} /><DetailSkeleton /></Screen>;
  if (id && state.kind === 'failed') return <Screen><Stack.Screen options={{ title: 'Vehicle' }} /><ErrorState message={errorMessage(state.error)} onRetry={() => void one.refetch()} /></Screen>;

  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit vehicle' : 'New vehicle' }} />
      <Card style={{ gap: spacing.md }}>
        <Field label="Make *" placeholder="Toyota" value={draft.make} onChangeText={(make) => setName({ make })} error={errors.make ?? server.make} editable={!busy} />
        <Field label="Model *" placeholder="Hilux" value={draft.model} onChangeText={(model) => setName({ model })} error={errors.model ?? server.model} editable={!busy} />
        <Field label="Web address (slug) *" value={draft.slug} onChangeText={(slug) => set({ slug, slugTouched: true })} autoCapitalize="none" autoCorrect={false} error={errors.slug ?? server.slug} editable={!busy} />
        {saved && draft.slug.trim() !== saved.slug ? <T kind="caption" style={{ color: colors.warn }}>Changing the slug changes the vehicle’s web address.</T> : null}
        <Toggle label="On (shown on the website)" value={draft.isActive} onChange={(isActive) => set({ isActive })} disabled={busy} />
      </Card>
      <Section title="Picture">
        <OnePicture savedUrl={saved?.image?.url} picked={image} onPick={setImage} disabled={busy} label="Vehicle picture" />
        <Field label="Picture description (alt text)" placeholder={`${draft.make} ${draft.model}`.trim() || 'Make Model'} value={draft.imageAlt} onChangeText={(imageAlt) => set({ imageAlt })} editable={!busy} />
      </Section>
      {saved && id ? <Button label="Its products" icon="cube-outline" disabled={busy} onPress={() => router.push({ pathname: '/marketing/linked-products', params: { kind: 'vehicle', id, name: `${saved.make} ${saved.model}` } })} /> : null}
      {save.error instanceof StaleError ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="small" style={{ color: colors.bad }}>{saveErrorText(save.error)}</T>
          <Button label="Reload the vehicle" icon="refresh-outline" onPress={() => { save.reset(); setTyped(null); setImage(null); void one.refetch(); }} />
        </Card>
      ) : save.error ? <T kind="small" style={{ color: colors.bad }}>{saveErrorText(save.error)}</T> : null}
      <ConfirmButton
        label={id ? 'Save changes' : 'Create vehicle'}
        question={`${id ? 'Save' : 'Create'} ${draft.make.trim()} ${draft.model.trim()} on the live website${draft.isActive ? '' : ' (switched off)'}?`}
        confirmLabel={id ? 'Yes, save' : 'Yes, create'}
        disabled={!check.fields || busy}
        loading={busy}
        onConfirm={() => save.mutate()}
      />
      {id && !check.fields && !Object.keys(check.errors).length ? <T kind="caption" style={{ textAlign: 'center' }}>{NOTHING_CHANGED}</T> : null}
    </Screen>
  );
}
