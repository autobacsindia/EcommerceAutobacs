/**
 * Add or edit a photo in the website's gallery, or a video (RV web admin/blog,
 * Gallery and Videos). The picture goes to storage when saving.
 *   POST /media/admin/media-items        once: see lib/sendOnce
 *   PUT  /media/admin/media-items/:id    only the boxes that changed
 * The server has no "one item" read, so an item opens from the list's own rows.
 */
import { useState } from 'react';
import { Image, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { blogMediaApi, errorMessage } from '../../src/api';
import { MEDIA_KEY, type MediaItem, type MediaKind, type MediaPage } from '../../src/api/blogMedia';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { Toggle } from '../../src/catalogue/parts';
import { uploadPublicImage } from '../../src/files/imageUpload';
import { choosePhotos, PICK_FAILED } from '../../src/files/pick';
import type { PickedFile } from '../../src/lib/attachments';
import { EMPTY_MEDIA, mediaBody, mediaChanges, mediaDraftOf, mediaErrors, type MediaDraft } from '../../src/lib/blogForms';
import { NOTHING_CHANGED } from '../../src/lib/catalogueForms';
import { NotSureError, sendGuard } from '../../src/lib/sendOnce';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { Section } from '../../src/ui/kit';

function MediaForm({ kind, saved }: { kind: MediaKind; saved: MediaItem | null }) {
  const qc = useQueryClient();
  const photo = kind === 'image';
  const key = `new-media:${kind}`;
  const [open, setOpen] = useState(() => (saved ? null : sendGuard.unsettled(key)));
  const [d, setD] = useState<MediaDraft>(() => (saved ? mediaDraftOf(saved) : open ? JSON.parse(open) as MediaDraft : EMPTY_MEDIA));
  const [picked, setPicked] = useState<PickedFile | null>(null);
  const [pickErr, setPickErr] = useState('');
  const set = (patch: Partial<MediaDraft>) => setD((x) => ({ ...x, ...patch }));
  /** Where the chosen picture goes: the photo itself, or a video's poster. */
  const slot = photo ? 'url' : 'thumbnail';
  const shown: MediaDraft = picked ? { ...d, [slot]: picked.uri } : d;
  const errors = mediaErrors(kind, shown);
  const changes = saved ? mediaChanges(kind, shown, saved) : null;

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      let m = d;
      if (picked) {
        const up = await uploadPublicImage(picked, (ct) => blogMediaApi.uploadTarget('media', ct, saved?._id));
        m = { ...d, [slot]: up.url };
        setD(m);
        setPicked(null);
      }
      if (saved) {
        const body = mediaChanges(kind, m, saved);
        if (body) await blogMediaApi.saveMedia(saved._id, body);
        return 'sent' as const;
      }
      const body = mediaBody(kind, m);
      return sendGuard.run({
        key,
        what: JSON.stringify(m),
        send: () => blogMediaApi.createMedia(kind, body),
        list: async () => (await blogMediaApi.media(kind, 1)).items.filter((x) => x.url === body.url && x.title === body.title).map((x) => x._id),
      });
    },
    onSuccess: (r) => { if (r !== 'busy') router.back(); },
    onSettled: () => {
      if (!saved) setOpen(sendGuard.unsettled(key));
      return Promise.all([MEDIA_KEY, CATALOGUE_KEYS.posts].map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
  });
  const locked = save.isPending || !!open;
  const pick = async () => {
    setPickErr('');
    try { const f = await choosePhotos(1); if (f[0]) setPicked(f[0]); } catch { setPickErr(PICK_FAILED); }
  };
  const uri = shown[slot];
  const live = saved?.status !== 'draft';
  const problem = Object.values(errors)[0];

  return (
    <Screen>
      <Stack.Screen options={{ title: `${saved ? 'Edit' : 'Add'} ${photo ? 'photo' : 'video'}` }} />
      <Card style={{ gap: spacing.md }}>
        <Field label="Title *" value={d.title} onChangeText={(title) => set({ title })} editable={!locked} />
        {photo ? null : <Field label="Address * (YouTube, Vimeo or direct link)" placeholder="https://www.youtube.com/watch?v=..." value={d.url} onChangeText={(url) => set({ url })} autoCapitalize="none" autoCorrect={false} keyboardType="url" editable={!locked} />}
        <Field label={photo ? 'Album' : 'Category'} placeholder={photo ? 'Events, Products...' : 'Tutorials, Promos...'} value={d.group} onChangeText={(group) => set({ group })} editable={!locked} />
        {photo ? null : <Field label="Duration" placeholder="3:45" value={d.duration} onChangeText={(duration) => set({ duration })} editable={!locked} />}
        <Field label="Description" value={d.description} onChangeText={(description) => set({ description })} multiline editable={!locked} />
        <Field label="Tags (comma separated)" value={d.tags} onChangeText={(tags) => set({ tags })} autoCapitalize="none" editable={!locked} />
        <Toggle label="Featured" value={d.featured} onChange={(featured) => set({ featured })} disabled={locked} />
      </Card>
      <Section title={photo ? 'Photo *' : 'Poster picture (optional)'}>
        {uri ? <Image source={{ uri }} style={{ width: '100%', aspectRatio: 4 / 3, borderRadius: radius.sm, backgroundColor: colors.bg }} resizeMode="contain" accessibilityLabel={d.title || 'Picture'} /> : null}
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
          <Button label={uri ? 'Replace picture' : 'Choose picture'} icon="images-outline" disabled={locked} onPress={() => void pick()} />
          {picked ? <Button label="Undo" disabled={locked} onPress={() => setPicked(null)} /> : null}
        </View>
        {pickErr ? <T kind="small" style={{ color: colors.bad }}>{pickErr}</T> : null}
      </Section>
      {save.error ? <T kind="small" style={{ color: save.error instanceof NotSureError ? colors.warn : colors.bad }}>{errorMessage(save.error)}</T> : null}
      <ConfirmButton
        label={open ? 'Check and save' : saved ? 'Save changes' : photo ? 'Add photo' : 'Add video'}
        question={live ? `${saved ? 'Save?' : 'Add it now?'} Everyone who visits the website’s blog ${photo ? 'gallery' : 'videos'} can see it.` : 'Save? It is a draft, so customers cannot see it.'}
        confirmLabel={saved ? 'Yes, save' : 'Yes, add'}
        disabled={!!problem || (!!saved && !changes)}
        loading={save.isPending}
        onConfirm={() => save.mutate()}
      />
      {problem ? <T kind="caption">{problem}</T> : saved && !changes ? <T kind="caption">{NOTHING_CHANGED}</T> : null}
    </Screen>
  );
}

export default function MediaEdit() {
  const { id, kind } = useLocalSearchParams<{ id?: string; kind?: string }>();
  const type: MediaKind = kind === 'video' ? 'video' : 'image';
  const qc = useQueryClient();
  const [item] = useState(() => qc.getQueryData<InfiniteData<MediaPage>>([...MEDIA_KEY, type])?.pages.flatMap((p) => p.items).find((m) => m._id === id) ?? null);
  if (id && !item) return <Screen><Stack.Screen options={{ title: 'Edit' }} /><ErrorState message="Open it again from the list." onRetry={() => router.back()} /></Screen>;
  return <MediaForm kind={type} saved={item} />;
}
