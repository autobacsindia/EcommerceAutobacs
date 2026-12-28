/**
 * New / edit an Instagram auto-DM rule (RV web: the RuleForm on
 * /team/marketing/instagram-autodm). The marketing team and the admin.
 *   GET   /instagram-autodm/rules            the saved rule (edit)
 *   GET   /instagram-autodm/media?after=     our recent posts, to tick
 *   POST  /instagram-autodm/rules            new
 *   PATCH /instagram-autodm/rules/:id        edit
 * The same body RV web sends (lib/marketingOffers igRuleBody); the server
 * cleans and checks every field again. Nothing shows as saved until it answered.
 */
import { useState } from 'react';
import { Image, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, marketingApi, type IgRuleBody } from '../../src/api';
import { DM_MAX_CHARS, dmLength, EMPTY_IG_RULE, igDraftOf, igRuleBody, type IgRuleDraft } from '../../src/lib/marketingOffers';
import { IG_MEDIA_KEY, IG_RULES_KEY } from '../../src/work/keys';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, Segmented, T } from '../../src/ui';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { Pressable } from '../../src/ui/selectable';

function MediaPicker({ selected, onChange, error }: { selected: string[]; onChange: (ids: string[]) => void; error?: string }) {
  const q = useInfiniteQuery({
    queryKey: IG_MEDIA_KEY,
    queryFn: ({ pageParam }) => marketingApi.igMedia(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const media = q.data?.pages.flatMap((p) => p.media) ?? [];
  const igError = q.data?.pages[0]?.error;
  const listed = new Set(media.map((m) => m.id));
  const unlisted = selected.filter((id) => !listed.has(id)).length;
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <View style={{ gap: spacing.sm }}>
      {q.isPending ? <T kind="small">Loading your posts…</T> : null}
      {q.error || igError ? <T kind="small" style={{ color: colors.bad }}>{igError || errorMessage(q.error)}</T> : null}
      {unlisted ? <T kind="caption">Also chosen: {unlisted} older post{unlisted === 1 ? '' : 's'} not shown below.</T> : null}
      {media.map((m) => {
        const on = selected.includes(m.id);
        return (
          <Pressable
            key={m.id}
            onPress={() => toggle(m.id)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', padding: 6, borderRadius: radius.sm, borderWidth: 1, borderColor: on ? colors.green : colors.line }}
          >
            {m.thumbnail
              ? <Image source={{ uri: m.thumbnail }} style={{ width: 52, height: 52, borderRadius: 8 }} />
              : <View style={{ width: 52, height: 52, borderRadius: 8, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' }}><T kind="caption">{m.kind}</T></View>}
            <T kind="small" numberOfLines={2} style={{ flex: 1 }}>{m.caption || `(${m.kind}, no caption)`}</T>
            <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.green : colors.muted} />
          </Pressable>
        );
      })}
      {q.hasNextPage ? <Button label="Show older posts" loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} /> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </View>
  );
}

export default function InstagramRule() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: IG_RULES_KEY, queryFn: () => marketingApi.igRules(), enabled: !!id });
  const saved = id ? rules.data?.find((r) => r.id === id) ?? null : null;
  const [typed, setTyped] = useState<IgRuleDraft | null>(null);
  const draft = typed ?? (saved ? igDraftOf(saved) : EMPTY_IG_RULE);
  const set = (patch: Partial<IgRuleDraft>) => setTyped({ ...draft, ...patch });
  const check = igRuleBody(draft);
  const errors = typed ? check.errors : {};
  const used = dmLength(draft.message, draft.link);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (body: IgRuleBody) => (id ? marketingApi.updateIgRule(id, body) : marketingApi.createIgRule(body)),
    onSuccess: () => router.back(),
    onSettled: () => qc.invalidateQueries({ queryKey: IG_RULES_KEY }),
  });

  if (id && !saved) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Edit rule' }} />
        {rules.isPending ? <DetailSkeleton /> : null}
        {rules.error ? <ErrorState message={errorMessage(rules.error)} onRetry={() => void rules.refetch()} /> : null}
        {rules.data ? <ErrorState message="This rule is not there any more." /> : null}
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: id ? 'Edit rule' : 'New rule' }} />
      <Card style={{ gap: spacing.md }}>
        <Field label="Rule name *" placeholder="e.g. Android player price" value={draft.name} onChangeText={(name) => set({ name })} maxLength={80} error={errors.name} />
        <Field
          label="Keywords *" placeholder="price, rate, link" value={draft.keywords} onChangeText={(keywords) => set({ keywords })}
          autoCapitalize="none" autoCorrect={false} error={errors.keywords}
        />
        <T kind="caption">Separate with commas. Capitals, punctuation and emoji are ignored.</T>
      </Card>

      <Section title="How to match">
        <Card style={{ gap: spacing.sm }}>
          <Segmented value={draft.matchMode} onChange={(matchMode) => set({ matchMode })} options={[{ value: 'contains', label: 'Contains the word' }, { value: 'exact', label: 'Only the word' }]} />
          <T kind="caption">
            {draft.matchMode === 'contains'
              ? '“what’s the price?” matches price (but “priceless” does not).'
              : 'The comment is just “PRICE” (with or without emoji).'}
          </T>
        </Card>
      </Section>

      <Section title="Which posts">
        <Card style={{ gap: spacing.sm }}>
          <Segmented
            value={draft.allPosts ? 'all' : 'some'}
            onChange={(v) => set({ allPosts: v === 'all' })}
            options={[{ value: 'all', label: 'All posts and reels' }, { value: 'some', label: 'Only the posts I pick' }]}
          />
          {!draft.allPosts ? <MediaPicker selected={draft.mediaIds} onChange={(mediaIds) => set({ mediaIds })} error={errors.posts} /> : null}
        </Card>
      </Section>

      <Section title="The DM">
        <Card style={{ gap: spacing.md }}>
          <Field
            label="Message they get *" placeholder="Hi! Thanks for asking 🙌 Here's the price and details:" value={draft.message}
            onChangeText={(message) => set({ message })} multiline style={{ minHeight: 96, textAlignVertical: 'top' }} error={errors.message}
          />
          <Field
            label="Link (optional)" placeholder="https://autobacsindia.com/products/…" value={draft.link} onChangeText={(link) => set({ link })}
            autoCapitalize="none" autoCorrect={false} keyboardType="url" error={errors.link}
          />
          <T kind="caption" style={used > DM_MAX_CHARS ? { color: colors.bad } : undefined}>
            {used} / {DM_MAX_CHARS} characters (Instagram’s limit, message and link together)
          </T>
        </Card>
      </Section>

      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      {typed && !check.body ? <T kind="small" style={{ color: colors.bad }}>Fix the marked fields to save.</T> : null}
      <Button
        label={id ? 'Save changes' : 'Create rule'}
        variant="primary"
        disabled={!check.body || !typed}
        loading={save.isPending}
        onPress={() => { if (check.body && !save.isPending) save.mutate(check.body); }}
      />
    </Screen>
  );
}
