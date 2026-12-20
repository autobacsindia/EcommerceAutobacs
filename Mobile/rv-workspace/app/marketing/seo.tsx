/**
 * Page SEO (RV web: /team/marketing/seo → admin/seo) — the search-engine words
 * for fixed pages that are not products or posts (contact, careers, legal…).
 * The marketing team and the admin (server: adminOrMarketing).
 *   GET /page-seo/admin                    every manageable page, with its saved words and its defaults
 *   PUT /page-seo/admin { path, seo }      the page's whole seo (the server replaces it), sent only when changed
 * The list is fixed and small (one answer, as on RV web), so search is on the
 * phone. After a save the list is read again; the server refreshes the page.
 */
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { catalogueApi, errorMessage, type PageSeoRow } from '../../src/api';
import { CATALOGUE_KEYS } from '../../src/api/catalogue';
import { SeoFields } from '../../src/catalogue/parts';
import { hasSeoOverride, pageSeoBody, saveErrorText, seoDraftOf, seoEdited, StaleError, type SeoDraft } from '../../src/lib/catalogueForms';
import { loaded } from '../../src/lib/queryState';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { Empty, ListSkeleton } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

function PageCard({ row, open, onOpen, onClose }: { row: PageSeoRow; open: boolean; onOpen: () => void; onClose: () => void }) {
  const qc = useQueryClient();
  const [typed, setTyped] = useState<SeoDraft | null>(null);
  const draft = typed ?? seoDraftOf(row.seo);
  const check = pageSeoBody(row.path, draft, row.seo);
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: async () => {
      if (!check.body) throw new Error('Nothing has changed yet.');
      // No version guard: refuse to overwrite words someone saved for this page meanwhile.
      const fresh = (await catalogueApi.pageSeo()).find((r) => r.path === row.path);
      if (fresh && JSON.stringify(seoDraftOf(fresh.seo)) !== JSON.stringify(seoDraftOf(row.seo))) throw new StaleError();
      await catalogueApi.savePageSeo(check.body.path, check.body.seo);
    },
    onSuccess: () => { setTyped(null); onClose(); },
    onSettled: () => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.pageSeo }),
  });
  const custom = hasSeoOverride(row.seo);
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <T kind="bodyBold">{row.label}</T>
        <Chip label={custom ? 'Own words' : 'Default'} tone={custom ? 'ok' : 'grey'} />
        {row.seo.noindex ? <Chip label="Hidden from Google" tone="warn" /> : null}
      </View>
      <T kind="caption">{row.path}</T>
      <T kind="small" numberOfLines={2}>{row.seo.metaTitle || row.defaultTitle || '—'}</T>
      {open ? (
        <>
          <SeoFields defaultOpen value={draft} onChange={setTyped} edited={seoEdited(draft, row.seo)} error={Object.values(check.errors)[0]} defaults={{ title: row.defaultTitle, description: row.defaultDescription }} />
          {save.error ? <T kind="small" style={{ color: colors.bad }}>{saveErrorText(save.error)}</T> : null}
          {save.error instanceof StaleError ? <Button label="Reload" icon="refresh-outline" onPress={() => { setTyped(null); save.reset(); void qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.pageSeo }); }} /> : null}
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Close" disabled={save.isPending} onPress={() => { setTyped(null); save.reset(); onClose(); }} style={{ flex: 1 }} />
            <View style={{ flex: 1 }}>
              <ConfirmButton
                label="Save"
                question={`Change how ${row.path} shows in Google and when shared? Empty boxes go back to the page’s default.`}
                confirmLabel="Yes, save"
                disabled={!check.body || save.isPending}
                loading={save.isPending}
                onConfirm={() => save.mutate()}
              />
            </View>
          </View>
        </>
      ) : (
        <Button label="Edit" icon="create-outline" onPress={onOpen} />
      )}
    </Card>
  );
}

export default function PageSeo() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: CATALOGUE_KEYS.pageSeo, queryFn: () => catalogueApi.pageSeo() });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: CATALOGUE_KEYS.pageSeo }));
  const [text, setText] = useState('');
  const [openPath, setOpenPath] = useState<string | null>(null);
  const state = loaded(query);
  const term = text.trim().toLowerCase();
  const groups = useMemo(() => {
    const rows = (state.kind === 'ready' ? state.data : []).filter((r) => !term || `${r.label} ${r.path} ${r.group}`.toLowerCase().includes(term));
    const map = new Map<string, PageSeoRow[]>();
    for (const r of rows) map.set(r.group, [...(map.get(r.group) ?? []), r]);
    return [...map.entries()];
  }, [state, term]);
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Page SEO' }} />
      <T kind="small">How the site’s fixed pages (contact, careers, legal…) show in Google and when shared. Leave a box empty to use the page’s default.</T>
      <Field label="Search" placeholder="Page name or address" value={text} onChangeText={setText} autoCapitalize="none" autoCorrect={false} />
      {query.error && state.kind === 'ready' ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(query.error)} Showing what was loaded.</T> : null}
      {state.kind === 'loading' ? <ListSkeleton /> : null}
      {state.kind === 'failed' ? <ErrorState message={errorMessage(state.error)} onRetry={() => void query.refetch()} /> : null}
      {state.kind === 'ready' && !groups.length ? <Empty icon="globe-outline" title="No page matches" /> : null}
      {groups.map(([group, rows]) => (
        <View key={group} style={{ gap: spacing.sm }}>
          <T kind="label">{group}</T>
          {rows.map((r) => <PageCard key={r.path} row={r} open={openPath === r.path} onOpen={() => setOpenPath(r.path)} onClose={() => setOpenPath(null)} />)}
        </View>
      ))}
    </Screen>
  );
}
