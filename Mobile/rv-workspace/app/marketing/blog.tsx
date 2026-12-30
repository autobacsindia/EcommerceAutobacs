/**
 * Blog & media (RV web: /team/marketing/blog → admin/blog). The marketing team
 * and the admin (server: adminOrMarketing).
 *   Posts     GET /media/admin/articles?page=&limit=20&type=blog[&status=]     the server pages by number, as on RV web
 *             PUT /media/admin/articles/:id { status }                        publish / unpublish — states the wanted value
 *   Comments  GET /media/admin/comments?page=&limit=50&type=blog[&approved=]
 *             PATCH /media/admin/comments/:id/approve                         the server FLIPS approval (RV web's button)
 *   Photos, Videos and the counts: src/marketing/BlogExtras
 * Tapping a post opens its form (marketing/post-edit); marketing/post-new writes
 * one. Deleting is the admin's, on RV web. The server has no search for posts:
 * RV web looks through the page it loaded, and this looks through every page.
 * Nothing is optimistic: after every answer the list is read again.
 */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, errorMessage, type BlogComment, type PostRow, type PostStatus } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { nextPageOf } from '../../src/api/marketing';
import { BlogStatsCard, MediaTab } from '../../src/marketing/BlogExtras';
import { MEDIA_KEY } from '../../src/api/blogMedia';
import { matchesPost } from '../../src/lib/blogForms';
import { SearchBar } from '../../src/ui/premium';
import { formatWhen } from '../../src/lib/dates';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, Screen, Segmented, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { Empty, PagedList } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { Pressable } from '../../src/ui/selectable';

function PostCard({ p }: { p: PostRow }) {
  const qc = useQueryClient();
  const live = p.status === 'published';
  const flip = useMutation({
    meta: { haptic: true },
    // The wanted value, not a toggle: a retry or a second tap lands on the same state.
    mutationFn: () => catalogueApi.savePost(p._id, { status: live ? 'draft' : 'published' }),
    onSettled: () => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.posts }),
  });
  return (
    <Card style={{ gap: spacing.sm }}>
      <Pressable onPress={() => router.push({ pathname: '/marketing/post-edit', params: { id: p._id } })} accessibilityRole="button" accessibilityLabel={`Edit ${p.title}`}>
        <T kind="bodyBold">{p.title}</T>
        <T kind="caption">
          {[p.category, p.author, p.publishedAt ? `published ${formatWhen(p.publishedAt)}` : p.createdAt ? `written ${formatWhen(p.createdAt)}` : null, p.views ? `${p.views} views` : null].filter(Boolean).join(' · ')}
        </T>
      </Pressable>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
        <Chip label={live ? 'Published' : 'Draft'} tone={live ? 'ok' : 'grey'} />
        {p.featured ? <Chip label="Featured" tone="info" /> : null}
      </View>
      {flip.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(flip.error)}</T> : null}
      <ConfirmButton
        label={live ? 'Unpublish' : 'Publish'}
        variant={live ? 'outline' : 'primary'}
        question={live ? `Take “${p.title}” off the website? It goes back to a draft.` : `Publish “${p.title}” on the website now? It shows on the blog and the home page journal.`}
        confirmLabel={live ? 'Yes, unpublish' : 'Yes, publish'}
        loading={flip.isPending}
        onConfirm={() => flip.mutate()}
      />
      <Button label="Edit" icon="create-outline" disabled={flip.isPending} onPress={() => router.push({ pathname: '/marketing/post-edit', params: { id: p._id } })} />
    </Card>
  );
}

/** How many pages of 20 a search reads before it waits for "Show more". */
const SEARCH_PAGES = 15;

function Posts() {
  const [words, setWords] = useState('');
  const [status, setStatus] = useState<PostStatus | 'all'>('all');
  const query = useInfiniteQuery({
    queryKey: [...CATALOGUE_KEYS.posts, 'list', status],
    queryFn: ({ pageParam }) => catalogueApi.posts({ page: pageParam, status }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = query;
  const read = query.data?.pages.length ?? 0;
  const reading = !!words.trim() && hasNextPage && !isFetchNextPageError && read < SEARCH_PAGES;
  useEffect(() => { if (reading && !isFetchingNextPage) void fetchNextPage(); }, [reading, isFetchingNextPage, fetchNextPage]);
  const found = query.data?.pages.flatMap((p) => p.posts).filter((p) => matchesPost(p, words)) ?? [];
  return (
    <>
      <Button label="New post" icon="add" variant="primary" onPress={() => router.push('/marketing/post-new')} />
      <BlogStatsCard />
      <SearchBar value={words} onChange={setWords} placeholder="Title or author" />
      <Segmented value={status} onChange={setStatus} options={[{ value: 'all', label: 'All' }, { value: 'published', label: 'Published' }, { value: 'draft', label: 'Drafts' }]} />
      <PagedList
        query={query}
        what="Blog posts"
        rowsOf={(p) => p.posts}
        empty={<Empty icon="book-outline" title="No posts here" hint="Tap New post to write one." />}
        render={() => (
          <View style={{ gap: spacing.sm }}>
            {words.trim() ? <T kind="caption">{reading ? 'Looking through every post…' : `${found.length} found${hasNextPage ? ' in the posts loaded so far. Show more to look further.' : ''}`}</T> : null}
            {found.map((p) => <PostCard key={p._id} p={p} />)}
          </View>
        )}
      />
    </>
  );
}

function CommentCard({ c }: { c: BlogComment }) {
  const qc = useQueryClient();
  const flip = useMutation({
    meta: { haptic: true },
    mutationFn: () => catalogueApi.toggleComment(c._id),
    onSettled: () => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.comments }),
  });
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <T kind="bodyBold">{c.name}</T>
        <Chip label={c.approved ? 'Shown' : 'Waiting'} tone={c.approved ? 'ok' : 'warn'} />
        {c.parent ? <Chip label="Reply" tone="grey" /> : null}
      </View>
      {c.email ? <T kind="small" selectable>{c.email}</T> : null}
      <T kind="body">{c.comment}</T>
      <T kind="caption">{[c.article?.title ? `On “${c.article.title}”` : null, formatWhen(c.createdAt)].filter(Boolean).join(' · ')}</T>
      {flip.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(flip.error)}</T> : null}
      <ConfirmButton
        label={c.approved ? 'Hide' : 'Approve'}
        variant={c.approved ? 'outline' : 'primary'}
        question={c.approved ? 'Hide this comment from the post?' : 'Show this comment under the post on the website?'}
        confirmLabel={c.approved ? 'Yes, hide' : 'Yes, approve'}
        loading={flip.isPending}
        onConfirm={() => flip.mutate()}
      />
    </Card>
  );
}

function Comments() {
  const [approved, setApproved] = useState<'all' | 'true' | 'false'>('false');
  const query = useInfiniteQuery({
    queryKey: [...CATALOGUE_KEYS.comments, approved],
    queryFn: ({ pageParam }) => catalogueApi.comments({ page: pageParam, approved }),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  return (
    <>
      <Segmented value={approved} onChange={setApproved} options={[{ value: 'false', label: 'Waiting' }, { value: 'true', label: 'Shown' }, { value: 'all', label: 'All' }]} />
      <PagedList
        query={query}
        what="Comments"
        rowsOf={(p) => p.comments}
        empty={<Empty icon="chatbubbles-outline" title="No comments here" />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((c) => <CommentCard key={c._id} c={c} />)}</View>}
      />
    </>
  );
}

export default function Blog() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'posts' | 'photos' | 'videos' | 'comments'>('posts');
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: tab === 'posts' ? CATALOGUE_KEYS.posts : tab === 'comments' ? CATALOGUE_KEYS.comments : MEDIA_KEY }));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Blog & media' }} />
      <Segmented value={tab} onChange={setTab} options={[{ value: 'posts', label: 'Posts' }, { value: 'photos', label: 'Photos' }, { value: 'videos', label: 'Videos' }, { value: 'comments', label: 'Comments' }]} />
      {tab === 'posts' ? <Posts /> : tab === 'comments' ? <Comments /> : <MediaTab key={tab} kind={tab === 'photos' ? 'image' : 'video'} />}
      <T kind="caption">Posts, photos, videos and comments are deleted on RV web.</T>
    </Screen>
  );
}
