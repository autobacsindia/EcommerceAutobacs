/**
 * Write a new blog post (RV web admin/blog, "New Post").
 *   POST /uploads/signature { folder: 'articles' }   the cover, when saving
 *   POST /media/admin/articles                       once: see lib/sendOnce
 * The route would make a second post (slug "-1") for a repeated request, so a
 * lost answer is settled by reading the newest posts for this title first. The
 * post as it was sent comes back, locked, if the screen is opened again before that.
 */
import { useState } from 'react';
import { Image, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { blogMediaApi, catalogueApi, errorMessage } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { SeoFields, Toggle } from '../../src/catalogue/parts';
import { uploadPublicImage } from '../../src/files/imageUpload';
import { choosePhotos, PICK_FAILED } from '../../src/files/pick';
import type { PickedFile } from '../../src/lib/attachments';
import { EMPTY_POST, FORMAT_HINT, MAX_EXCERPT, newPostBody, newPostErrors, type NewPost } from '../../src/lib/blogForms';
import { seoEdited } from '../../src/lib/catalogueForms';
import { NotSureError, sameWords, sendGuard } from '../../src/lib/sendOnce';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Field, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { Section } from '../../src/ui/kit';

const KEY = 'new-post';

export default function PostNew() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(() => sendGuard.unsettled(KEY));
  const [d, setD] = useState<NewPost>(() => (open ? JSON.parse(open) as NewPost : EMPTY_POST));
  const [cover, setCover] = useState<PickedFile | null>(null);
  const [pickErr, setPickErr] = useState('');
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<NewPost>) => setD((x) => ({ ...x, ...patch }));
  const problems = newPostErrors(d);
  const errors = tried ? problems : {};

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      let post = d;
      if (cover) {
        const up = await uploadPublicImage(cover, (ct) => blogMediaApi.uploadTarget('articles', ct));
        post = { ...d, coverImage: up.url };
        // Kept, so pressing again does not upload the picture a second time.
        setD(post);
        setCover(null);
      }
      return sendGuard.run({
        key: KEY,
        what: JSON.stringify(post),
        send: () => blogMediaApi.createPost(newPostBody(post)),
        list: async () => (await catalogueApi.posts({ page: 1, status: 'all' })).posts.filter((p) => sameWords(p.title) === sameWords(post.title)).map((p) => p._id),
      });
    },
    onSuccess: (r) => { if (r !== 'busy') router.back(); },
    onSettled: () => { setOpen(sendGuard.unsettled(KEY)); return qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.posts }); },
  });
  const locked = save.isPending || !!open;
  const pickCover = async () => {
    setPickErr('');
    try { const f = await choosePhotos(1); if (f[0]) setCover(f[0]); } catch { setPickErr(PICK_FAILED); }
  };
  const picture = cover?.uri ?? d.coverImage;
  const publish = d.status === 'published';

  return (
    <Screen>
      <Stack.Screen options={{ title: 'New post' }} />
      <Card style={{ gap: spacing.md }}>
        <Field label="Title *" value={d.title} onChangeText={(title) => set({ title })} error={errors.title} editable={!locked} />
        <Field label="The post *" value={d.text} onChangeText={(text) => set({ text })} multiline error={errors.text} editable={!locked} />
        <T kind="caption">{FORMAT_HINT}</T>
        <Field label={`Short summary (${d.excerpt.trim().length}/${MAX_EXCERPT})`} value={d.excerpt} onChangeText={(excerpt) => set({ excerpt })} multiline error={errors.excerpt} editable={!locked} />
        <Field label="Category" placeholder="e.g. Maintenance Tips" value={d.category} onChangeText={(category) => set({ category })} editable={!locked} />
        <Field label="Author" placeholder="Autobacs Team" value={d.author} onChangeText={(author) => set({ author })} editable={!locked} />
        <Field label="Tags (comma separated)" placeholder="cars, tips, products" value={d.tags} onChangeText={(tags) => set({ tags })} autoCapitalize="none" editable={!locked} />
        <Toggle label="Featured post" value={d.featured} onChange={(featured) => set({ featured })} disabled={locked} />
      </Card>
      <Section title="Cover picture">
        {picture ? <Image source={{ uri: picture }} style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: radius.sm, backgroundColor: colors.bg }} resizeMode="cover" accessibilityLabel="Cover picture" /> : <T kind="caption">No cover picture.</T>}
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
          <Button label={picture ? 'Replace picture' : 'Choose picture'} icon="images-outline" disabled={locked} onPress={() => void pickCover()} />
          {picture ? <Button label="Remove" disabled={locked} onPress={() => { setCover(null); set({ coverImage: '' }); }} /> : null}
        </View>
        {pickErr ? <T kind="small" style={{ color: colors.bad }}>{pickErr}</T> : null}
      </Section>
      <SeoFields value={d.seo} onChange={(seo) => { if (!locked) set({ seo }); }} edited={seoEdited(d.seo, null)} error={errors.seo} defaults={{ title: d.title, description: d.excerpt || undefined }} />
      <Segmented value={d.status} onChange={(status) => { if (!locked) set({ status }); }} options={[{ value: 'draft', label: 'Draft' }, { value: 'published', label: 'Published' }]} />
      {save.error ? <T kind="small" style={{ color: save.error instanceof NotSureError ? colors.warn : colors.bad }}>{errorMessage(save.error)}</T> : null}
      {Object.keys(problems).length ? <Button label={publish ? 'Publish' : 'Save draft'} variant="primary" onPress={() => setTried(true)} /> : (
        <ConfirmButton
          key={d.status}
          label={open ? 'Check and save' : publish ? 'Publish' : 'Save draft'}
          question={publish ? 'Publish this post now? Everyone who visits the website can read it, and it shows on the blog and the home page.' : 'Save this as a draft? Customers cannot see it until it is published.'}
          confirmLabel={publish ? 'Yes, publish' : 'Yes, save'}
          loading={save.isPending}
          onConfirm={() => save.mutate()}
        />
      )}
      {Object.keys(errors).length ? <T kind="small" style={{ color: colors.bad }}>{Object.values(errors)[0]}</T> : null}
    </Screen>
  );
}
