/**
 * Add or edit one press coverage card (RV web admin/media form).
 * A repeated "Add" would make a second card, so it goes through lib/sendOnce. An
 * edit has no version guard: the card is read again first and a change by
 * someone else stops the save. The picture is uploaded when saving.
 */
import { useState } from 'react';
import { Image, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { adminSiteApi, ApiError, errorMessage } from '../src/api';
import { Toggle } from '../src/catalogue/parts';
import { uploadPublicImage } from '../src/files/imageUpload';
import { choosePhotos, PICK_FAILED } from '../src/files/pick';
import { EMPTY_PRESS, pressBody, pressDraftOf, samePress, type PressDraft } from '../src/lib/adminSite';
import type { PickedFile } from '../src/lib/attachments';
import { StaleError } from '../src/lib/catalogueForms';
import { loaded } from '../src/lib/queryState';
import { NotSureError, sendGuard } from '../src/lib/sendOnce';
import { allPress } from '../src/marketing/findPress';
import { colors, radius, spacing } from '../src/theme';
import { Button, Card, ErrorState, Field, Screen, Segmented, T } from '../src/ui';
import { ConfirmButton } from '../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../src/ui/kit';
import { useBase } from '../src/ui/useBase';
import { PRESS_KEY } from '../src/work/keys';

const NEW = 'new-press';

async function readOne(id: string) {
  const hit = (await allPress(adminSiteApi)).find((p) => p._id === id);
  if (!hit) throw new ApiError('This story was not found. It may have been deleted.', 404);
  return hit;
}

export default function PressEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const qc = useQueryClient();
  const one = useQuery({ queryKey: [...PRESS_KEY, 'one', id], queryFn: () => readOne(id as string), enabled: !!id });
  // A story whose "Add" got no answer comes back as it was sent, locked, until it is checked.
  const [open, setOpen] = useState(() => (id ? null : sendGuard.unsettled(NEW)));
  const [typed, setTyped] = useState<PressDraft | null>(() => (open ? JSON.parse(open) as PressDraft : null));
  const [file, setFile] = useState<PickedFile | null>(null);
  const [pickErr, setPickErr] = useState('');
  const state = loaded(one);
  const saved = useBase(state.kind === 'ready' ? state.data : null, typed !== null || file !== null);
  const draft = typed ?? (saved ? pressDraftOf(saved) : EMPTY_PRESS);
  const set = (patch: Partial<PressDraft>) => setTyped((now) => ({ ...(now ?? draft), ...patch }));
  const check = pressBody(draft);
  const errors = typed ? check.errors : {};

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      let d = draft;
      if (file) {
        const up = await uploadPublicImage(file, (ct) => adminSiteApi.pressUploadTarget(ct));
        d = { ...d, image: up.url };
        // Kept, so pressing again does not upload the picture a second time.
        setTyped(d);
        setFile(null);
      }
      const { body } = pressBody(d);
      if (!body) throw new Error('Fix the marked fields to save.');
      if (!id) {
        return sendGuard.run({ key: NEW, what: JSON.stringify(d), send: () => adminSiteApi.addPress(body), list: async () => samePress(await allPress(adminSiteApi), body) });
      }
      if (!saved) throw new Error('The story has not loaded yet.');
      const now = JSON.stringify(pressBody(pressDraftOf(await readOne(id))).body);
      // Already as typed: an earlier save arrived although its answer was lost.
      if (now === JSON.stringify(body)) return 'found' as const;
      if (now !== JSON.stringify(pressBody(pressDraftOf(saved)).body)) throw new StaleError();
      await adminSiteApi.savePress(id, body);
      return 'sent' as const;
    },
    onSuccess: (r) => { if (r !== 'busy') router.back(); },
    onSettled: () => { if (!id) setOpen(sendGuard.unsettled(NEW)); return qc.invalidateQueries({ queryKey: PRESS_KEY }); },
  });
  const locked = save.isPending || !!open;
  const pick = async () => {
    setPickErr('');
    try { const f = await choosePhotos(1); if (f[0]) setFile(f[0]); } catch { setPickErr(PICK_FAILED); }
  };
  const title = <Stack.Screen options={{ title: id ? 'Edit story' : 'Add a story' }} />;
  if (id && !saved) {
    return <Screen>{title}{state.kind === 'failed' ? <ErrorState message={errorMessage(state.error)} onRetry={() => void one.refetch()} /> : <DetailSkeleton />}</Screen>;
  }
  const picture = file?.uri ?? draft.image;
  const shown = draft.status === 'published';
  return (
    <Screen>
      {title}
      <Card style={{ gap: spacing.md }}>
        <Field label="Publication *" placeholder="Business Standard" value={draft.publication} onChangeText={(publication) => set({ publication })} error={errors.publication} editable={!locked} />
        <Field label="Headline *" value={draft.headline} onChangeText={(headline) => set({ headline })} multiline error={errors.headline} editable={!locked} />
        <Field label="Link to the article *" placeholder="https://" value={draft.url} onChangeText={(url) => set({ url })} autoCapitalize="none" autoCorrect={false} keyboardType="url" error={errors.url} editable={!locked} />
        <Field label="Date, as it should read" placeholder="MAR 2, 2026" value={draft.date} onChangeText={(date) => set({ date })} editable={!locked} />
        <Field label={`Short summary (${draft.excerpt.length}/600)`} value={draft.excerpt} onChangeText={(excerpt) => set({ excerpt })} multiline maxLength={600} editable={!locked} />
      </Card>
      <Section title="Photo or clipping">
        {picture ? <Image source={{ uri: picture }} style={{ width: '100%', height: 200, borderRadius: radius.sm, backgroundColor: colors.bg }} resizeMode="contain" accessibilityLabel="Picture for this story" /> : <T kind="caption">No picture.</T>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          <Button label={picture ? 'Replace picture' : 'Choose picture'} icon="images-outline" disabled={locked} onPress={() => void pick()} />
          {picture ? <Button label="Remove" disabled={locked} onPress={() => { setFile(null); set({ image: '' }); }} /> : null}
        </View>
        {pickErr ? <T kind="small" style={{ color: colors.bad }}>{pickErr}</T> : null}
        {file ? null : <Field label="Or paste a picture link" value={draft.image} onChangeText={(image) => set({ image })} autoCapitalize="none" autoCorrect={false} keyboardType="url" error={errors.image} editable={!locked} />}
      </Section>
      <Section title="How it shows">
        <View pointerEvents={locked ? 'none' : 'auto'} style={{ gap: spacing.md }}>
          <Segmented value={draft.status} onChange={(status) => set({ status })} options={[{ value: 'published', label: 'Published' }, { value: 'draft', label: 'Draft' }]} />
          <Toggle label="Show first" value={draft.featured} onChange={(featured) => set({ featured })} disabled={locked} />
          <T kind="label">Tape on the card</T>
          <Segmented value={draft.tape || 'auto'} onChange={(t) => set({ tape: t === 'auto' ? '' : t })} options={[{ value: 'auto', label: 'Auto' }, { value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }]} />
        </View>
        <Field label="Order (lower comes first)" value={draft.order} onChangeText={(order) => set({ order })} keyboardType="numbers-and-punctuation" error={errors.order} editable={!locked} />
        <Field label="Tilt in degrees, -5 to 5 (empty for auto)" value={draft.tilt} onChangeText={(tilt) => set({ tilt })} keyboardType="numbers-and-punctuation" error={errors.tilt} editable={!locked} />
      </Section>
      {save.error ? <T kind="small" style={{ color: save.error instanceof NotSureError ? colors.warn : colors.bad }}>{errorMessage(save.error)}</T> : null}
      {save.error instanceof StaleError ? <Button label="Show the latest" onPress={() => { save.reset(); setTyped(null); setFile(null); void one.refetch(); }} /> : null}
      {open && !save.error ? <T kind="small" style={{ color: colors.warn }}>This story was sent but no answer came back. Press the button to check before anything is sent again.</T> : null}
      {typed && !check.body ? <T kind="small" style={{ color: colors.bad }}>Fix the marked fields to save.</T> : null}
      <ConfirmButton
        label={open ? 'Check and finish' : id ? 'Save changes' : 'Add the story'}
        question={shown ? 'Save it as Published? Everyone who opens the website’s Media page will see it.' : 'Save it as a Draft? Visitors to the website will not see it.'}
        confirmLabel="Yes, save" disabled={!check.body || (!!id && !typed && !file) || save.isPending} loading={save.isPending} onConfirm={() => save.mutate()}
      />
    </Screen>
  );
}
