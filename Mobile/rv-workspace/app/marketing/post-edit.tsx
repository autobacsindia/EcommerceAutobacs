/**
 * Edit a blog post (RV web: /team/marketing/blog — the post form). The
 * marketing team and the admin (server: adminOrMarketing).
 *   GET  /media/admin/articles/:id                         the saved post
 *   POST /uploads/signature { folder: 'articles', subId }  a signed target for a new cover picture
 *   PUT  /media/admin/articles/:id                         ONLY the fields that changed
 * The body comes from RV web's rich-text editor. It opens for editing only when
 * the phone can give back exactly the HTML that is saved (lib/blogForms
 * bodyForEditing); with bold, links or pictures in it, it is shown and never sent. A changed
 * URL is sent only when it changed; a taken URL is refused by the server (409)
 * with its own words. Before saving the post is read again; a change someone
 * else made to the same fields stops the save. The server purges its caches.
 */
import { useState } from 'react';
import { Image, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, errorMessage } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { SeoFields, Toggle } from '../../src/catalogue/parts';
import { uploadPublicImage } from '../../src/files/imageUpload';
import { choosePhotos, PICK_FAILED } from '../../src/files/pick';
import type { PickedFile } from '../../src/lib/attachments';
import { bodyForEditing, FORMAT_HINT } from '../../src/lib/blogForms';
import { linesToRich } from '../../src/lib/richText';
import {
  changedSince, fieldErrorsOf, NOTHING_CHANGED, plainText, postBody, postDraftOf, postValue, saveErrorText, seoEdited, StaleError, type PostDraft,
} from '../../src/lib/catalogueForms';
import { loaded } from '../../src/lib/queryState';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';

export default function PostEdit() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const one = useQuery({ queryKey: CATALOGUE_KEYS.post(id), queryFn: () => catalogueApi.post(id) });
  const state = loaded(one);
  const saved = state.kind === 'ready' ? state.data : null;
  const [typed, setTyped] = useState<PostDraft | null>(null);
  /** A cover chosen on the phone: uploaded at save time, so an abandoned edit leaves nothing in storage. */
  const [cover, setCover] = useState<PickedFile | null>(null);
  const [pickErr, setPickErr] = useState('');
  const draft = typed ?? (saved ? postDraftOf(saved) : null);
  const set = (patch: Partial<PostDraft>) => { if (draft) setTyped({ ...draft, ...patch }); };
  const shown = draft && cover ? { ...draft, coverImage: cover.uri } : draft;
  const check = shown && saved ? postBody(shown, saved) : null;
  /**
   * The body's own box: null until typed in, never offered when formatting would
   * be lost. `from` is the saved body the typing started on: a refresh while
   * typing must not make someone else's newer text look like ours.
   */
  const [text, setText] = useState<{ value: string; from: string } | null>(null);
  const lines = saved ? bodyForEditing(text?.from ?? saved.content) : null;
  const newContent = text && lines !== null && text.value !== lines ? linesToRich(text.value) : null;
  const bodyEmpty = newContent !== null && !text?.value.trim();

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      if (!saved || !draft) throw new Error('The post has not loaded yet.');
      const first = postBody(cover ? { ...draft, coverImage: cover.uri } : draft, saved);
      const [bad] = Object.values(first.errors);
      if (bad || (!first.body && newContent === null)) throw new Error(bad ?? NOTHING_CHANGED);
      const fresh = await catalogueApi.post(id);
      if (newContent !== null && (fresh.content ?? '') !== text?.from) throw new StaleError();
      if (changedSince(saved, fresh, first.changed, postValue).length) throw new StaleError();
      let final = draft;
      if (cover) {
        const up = await uploadPublicImage(cover, (ct) => catalogueApi.postCoverTarget(id, ct));
        final = { ...draft, coverImage: up.url };
      }
      const r = postBody(final, saved);
      await catalogueApi.savePost(id, { ...r.body, ...(newContent !== null && { content: newContent }) });
    },
    onSuccess: () => router.back(),
    onSettled: () => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.posts }),
  });
  const server = fieldErrorsOf(save.error);
  const errors = (typed || cover) && check ? check.errors : {};
  const busy = save.isPending;

  const pickCover = async () => {
    setPickErr('');
    try {
      const files = await choosePhotos(1);
      if (files[0]) setCover(files[0]);
    } catch { setPickErr(PICK_FAILED); }
  };

  if (state.kind === 'loading') return <Screen><Stack.Screen options={{ title: 'Post' }} /><DetailSkeleton /></Screen>;
  if (state.kind === 'failed' || !saved || !draft) {
    return <Screen><Stack.Screen options={{ title: 'Post' }} /><ErrorState message={errorMessage(state.kind === 'failed' ? state.error : null)} onRetry={() => void one.refetch()} /></Screen>;
  }
  const coverUri = cover?.uri ?? draft.coverImage;
  const body = plainText(saved.content);

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Edit post' }} />
      {one.error ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(one.error)} Showing what was loaded.</T> : null}
      <Card style={{ gap: spacing.md }}>
        <Field label="Title *" value={draft.title} onChangeText={(title) => set({ title })} error={errors.title ?? server.title} editable={!busy} />
        <Field label="Short summary (excerpt)" value={draft.excerpt} onChangeText={(excerpt) => set({ excerpt })} multiline editable={!busy} />
        <View style={{ gap: 4 }}>
          <T kind="small">Status</T>
          <Segmented value={draft.status} onChange={(status) => set({ status })} options={[{ value: 'draft', label: 'Draft' }, { value: 'published', label: 'Published' }]} />
        </View>
        <Toggle label="Featured" value={draft.featured} onChange={(featured) => set({ featured })} disabled={busy} />
        <Field label="Category" value={draft.category} onChangeText={(category) => set({ category })} editable={!busy} />
        <Field label="Tags (comma separated)" value={draft.tags} onChangeText={(tags) => set({ tags })} autoCapitalize="none" editable={!busy} />
        <Field label="Author" value={draft.author} onChangeText={(author) => set({ author })} editable={!busy} />
        <Field label="Web address (after /blog/)" value={draft.slug} onChangeText={(slug) => set({ slug })} autoCapitalize="none" autoCorrect={false} error={errors.slug ?? server.slug} editable={!busy} />
        {draft.slug.trim() && draft.slug.trim() !== saved.slug ? <T kind="caption" style={{ color: colors.warn }}>The old address will send readers to the new one.</T> : null}
      </Card>

      <Section title="Cover picture">
        {coverUri ? <Image source={{ uri: coverUri }} style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: radius.sm, backgroundColor: colors.bg }} resizeMode="cover" accessibilityLabel="Cover picture" /> : <T kind="caption">No cover picture.</T>}
        {cover ? <T kind="caption">New picture — it is uploaded when you save.</T> : null}
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
          <Button label={coverUri ? 'Replace picture' : 'Choose picture'} icon="images-outline" disabled={busy} onPress={() => void pickCover()} />
          {cover ? <Button label="Undo" disabled={busy} onPress={() => setCover(null)} /> : null}
        </View>
        {pickErr ? <T kind="small" style={{ color: colors.bad }}>{pickErr}</T> : null}
      </Section>

      <SeoFields value={draft.seo} onChange={(seo) => set({ seo })} edited={seoEdited(draft.seo, saved.seo)} error={errors.seo} defaults={{ title: draft.title, description: draft.excerpt || undefined }} />

      <Section title="The post">
        {lines !== null ? (
          <>
            <Field label="Text *" value={text?.value ?? lines} onChangeText={(value) => setText({ value, from: text?.from ?? saved.content ?? '' })} multiline editable={!busy} error={bodyEmpty ? 'Please write some content for the post.' : undefined} />
            <T kind="caption">{FORMAT_HINT}</T>
          </>
        ) : (
          <>
            <T kind="small" numberOfLines={12}>{body || 'No text yet.'}</T>
            <T kind="caption">This post has formatting the phone would lose (such as bold text, links or pictures), so its text is changed on RV web.</T>
          </>
        )}
      </Section>

      {save.error instanceof StaleError ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="small" style={{ color: colors.bad }}>{saveErrorText(save.error)}</T>
          <Button label="Reload the post" icon="refresh-outline" onPress={() => { save.reset(); setTyped(null); setCover(null); setText(null); void one.refetch(); }} />
        </Card>
      ) : save.error ? <T kind="small" style={{ color: colors.bad }}>{saveErrorText(save.error)}</T> : null}
      <ConfirmButton
        label="Save changes"
        question={draft.status === 'published' ? 'Save? This post is (or will be) published, so the change shows on the website straight away.' : 'Save the draft? It stays off the website.'}
        confirmLabel="Yes, save"
        disabled={(!check?.body && newContent === null) || !!Object.keys(check?.errors ?? {}).length || bodyEmpty || busy}
        loading={busy}
        onConfirm={() => save.mutate()}
      />
      {!check?.body && newContent === null && !Object.keys(errors).length ? <T kind="caption" style={{ textAlign: 'center' }}>{NOTHING_CHANGED}</T> : null}
    </Screen>
  );
}
