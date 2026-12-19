'use client';

import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Pencil, Plus } from 'lucide-react';
import apiClient from '@/lib/api';
import { formatDateTimeIST } from '@/lib/datetime';
import { adminKeys } from '@/hooks/queries/keys';

/**
 * Instagram auto-DM — someone comments a keyword under our reel/post, they get one
 * fixed DM with a link, and they become a lead on the GTM sheet.
 *
 * Here: the keyword rules (create, edit, switch off — no delete) and the log of every
 * DM sent, failed or skipped. Admin and the marketing team; the API
 * (/instagram-autodm, adminOrMarketing) refuses everyone else and validates every
 * field. Nothing is optimistic: a rule shows as saved only after the server says so.
 */

export type MatchMode = 'exact' | 'contains';
export interface Rule {
  id: string; name: string; keywords: string[]; matchMode: MatchMode; mediaIds: string[];
  message: string; link: string; active: boolean; createdAt: string; updatedAt: string;
}
export type LogStatus = 'sent' | 'failed' | 'skipped' | 'retrying' | 'sending';
export interface LogRow {
  id: string; commentId: string; mediaId: string | null; username: string | null; comment: string;
  keyword: string; ruleName: string; status: LogStatus; reason: string | null; errorCode: string | null;
  attempts: number; at: string; sentAt: string | null; leadId: string | null; leadError: string | null;
}
interface LogPage { rows: LogRow[]; nextCursor: string | null; counts?: Record<LogStatus, number> }
interface SetupStatus { enabled: boolean; hasAppSecret: boolean; hasVerifyToken: boolean; hasUserId: boolean; hasAccessToken: boolean; ready: boolean }
interface Media { id: string; caption: string; permalink: string | null; kind: string; thumbnail: string | null; at: string | null }

export const DM_MAX_CHARS = 1000;
const RULES_KEY = adminKeys.resource('instagram-autodm-rules');
const LOG_KEY = adminKeys.resource('instagram-autodm-log');

export const LOG_STATUS_LABELS: Record<LogStatus, string> = {
  sent: 'Sent',
  failed: 'Failed',
  skipped: 'Not sent',
  retrying: 'Trying again',
  sending: 'Sending',
};
const LOG_STATUS_TONE: Record<LogStatus, string> = {
  sent: 'bg-green-100 text-green-800',
  failed: 'bg-red-100 text-red-800',
  skipped: 'bg-amber-100 text-amber-900',
  retrying: 'bg-blue-100 text-blue-800',
  sending: 'bg-gray-100 text-gray-700',
};

const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

export default function InstagramAutoDmPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Instagram auto-DM</h1>
        <p className="mt-1 max-w-3xl text-sm text-gray-600">
          When someone comments a keyword (for example <strong>PRICE</strong>) under our reel or post, Instagram sends them your
          message and link automatically — once per comment — and they are added to the GTM leads sheet so sales can follow up.
          The message is exactly what you type here; nothing is written by AI.
        </p>
      </div>
      <SetupBanner />
      <RulesSection />
      <LogSection />
    </div>
  );
}

// ── Setup status ─────────────────────────────────────────────────────────────

function SetupBanner() {
  const { data } = useQuery({
    queryKey: [...adminKeys.resource('instagram-autodm-status')],
    queryFn: () => apiClient.get<{ status: SetupStatus }>('/instagram-autodm/status'),
  });
  const s = data?.status;
  if (!s) return null;
  if (s.ready) {
    return (
      <p className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
        <CheckCircle2 className="h-4 w-4" aria-hidden /> Switched on and connected to Instagram.
      </p>
    );
  }
  const missing = [
    !s.hasAppSecret && 'app secret',
    !s.hasVerifyToken && 'verify token',
    !s.hasUserId && 'Instagram account id',
    !s.hasAccessToken && 'access token',
  ].filter(Boolean);
  return (
    <div role="status" className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div>
        <p className="font-medium">{s.enabled ? 'Switched on, but not fully connected — no DMs go out yet.' : 'Switched off — no DMs go out yet.'}</p>
        <p className="mt-0.5">
          {missing.length ? `Missing on the server: ${missing.join(', ')}. ` : ''}
          You can set up rules now; they start working once the Meta setup is done (docs/instagram-autodm-setup.md).
        </p>
      </div>
    </div>
  );
}

// ── Rules ────────────────────────────────────────────────────────────────────

function RulesSection() {
  const { data, error, isPending } = useQuery({
    queryKey: [...RULES_KEY],
    queryFn: () => apiClient.get<{ rules: Rule[] }>('/instagram-autodm/rules'),
  });
  const [editing, setEditing] = useState<Rule | 'new' | null>(null);
  const rules = data?.rules ?? [];

  return (
    <section aria-labelledby="ig-rules-title" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="ig-rules-title" className="text-lg font-semibold text-gray-900">Keyword rules</h2>
        {editing === null && (
          <button type="button" onClick={() => setEditing('new')}
            className="inline-flex items-center gap-1 rounded-md bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-800">
            <Plus className="h-4 w-4" aria-hidden /> New rule
          </button>
        )}
      </div>

      {editing !== null && (
        <RuleForm rule={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />
      )}

      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{errorText(error, 'Could not load the rules')}</p>}
      {isPending && <p className="text-sm text-gray-500">Loading rules…</p>}
      {!isPending && !error && rules.length === 0 && editing === null && (
        <p className="rounded-lg border border-dashed border-gray-300 p-4 text-sm text-gray-600">
          No rules yet. Add one: the keyword people comment, and the message they get.
        </p>
      )}

      <ul className="space-y-2">
        {rules.map((r) => (
          <RuleCard key={r.id} rule={r} onEdit={() => setEditing(r)} />
        ))}
      </ul>
    </section>
  );
}

function RuleCard({ rule, onEdit }: { rule: Rule; onEdit: () => void }) {
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: () => apiClient.patch<{ rule: Rule }>(`/instagram-autodm/rules/${encodeURIComponent(rule.id)}`, { active: !rule.active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: RULES_KEY }),
  });
  return (
    <li className={`rounded-lg border bg-white p-3 ${rule.active ? 'border-gray-200' : 'border-gray-200 opacity-70'}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-gray-900">
            {rule.name}{' '}
            <span className={`ml-1 rounded-full px-2 py-0.5 text-xs font-semibold ${rule.active ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}`}>
              {rule.active ? 'On' : 'Off'}
            </span>
          </p>
          <p className="mt-1 text-sm text-gray-700">
            {rule.matchMode === 'exact' ? 'Comment is exactly' : 'Comment contains'}{' '}
            {rule.keywords.map((k, i) => (
              <span key={k}>{i > 0 && ' or '}<strong>&ldquo;{k}&rdquo;</strong></span>
            ))}
            {' · '}{rule.mediaIds.length ? `${rule.mediaIds.length} chosen post${rule.mediaIds.length === 1 ? '' : 's'}` : 'all posts and reels'}
          </p>
          <p className="mt-1 line-clamp-2 whitespace-pre-line text-sm text-gray-500">{rule.message}{rule.link ? `\n${rule.link}` : ''}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button type="button" onClick={onEdit}
            className="inline-flex items-center gap-1 rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-700 hover:bg-gray-50">
            <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
          </button>
          <button type="button" onClick={() => toggle.mutate()} disabled={toggle.isPending}
            className="rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
            {toggle.isPending ? 'Saving…' : rule.active ? 'Switch off' : 'Switch on'}
          </button>
        </div>
      </div>
      {toggle.error && <p role="alert" className="mt-2 text-sm text-red-700">{errorText(toggle.error, 'Could not save')}</p>}
    </li>
  );
}

/** Characters the DM will use: the message, then a blank line and the link. Mirrors the server. */
export const dmLength = (message: string, link: string) => message.trim().length + (link.trim() ? link.trim().length + 2 : 0);

function RuleForm({ rule, onDone }: { rule: Rule | null; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(rule?.name ?? '');
  const [keywords, setKeywords] = useState(rule?.keywords.join(', ') ?? '');
  const [matchMode, setMatchMode] = useState<MatchMode>(rule?.matchMode ?? 'contains');
  const [allPosts, setAllPosts] = useState(!rule || rule.mediaIds.length === 0);
  const [mediaIds, setMediaIds] = useState<string[]>(rule?.mediaIds ?? []);
  const [message, setMessage] = useState(rule?.message ?? '');
  const [link, setLink] = useState(rule?.link ?? '');
  const used = dmLength(message, link);

  const save = useMutation({
    mutationFn: () => {
      const body = { name, keywords, matchMode, mediaIds: allPosts ? [] : mediaIds, message, link };
      return rule
        ? apiClient.patch<{ rule: Rule }>(`/instagram-autodm/rules/${encodeURIComponent(rule.id)}`, body)
        : apiClient.post<{ rule: Rule }>('/instagram-autodm/rules', body);
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: RULES_KEY });
      onDone();
    },
  });

  const field = 'mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-gray-900 focus:outline-none';
  return (
    <form
      aria-label={rule ? `Edit rule ${rule.name}` : 'New rule'}
      onSubmit={(e) => { e.preventDefault(); save.mutate(); }}
      className="space-y-4 rounded-lg border border-gray-300 bg-gray-50 p-4"
    >
      <label className="block text-sm font-medium text-gray-800">Rule name
        <input className={field} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="e.g. Android player price" required />
      </label>

      <label className="block text-sm font-medium text-gray-800">Keywords
        <input className={field} value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="price, rate, link" required />
        <span className="mt-1 block text-xs font-normal text-gray-500">Separate with commas. Capitals, punctuation and emoji are ignored.</span>
      </label>

      <fieldset>
        <legend className="text-sm font-medium text-gray-800">How to match</legend>
        <div className="mt-1 space-y-1 text-sm text-gray-700">
          <label className="flex items-start gap-2">
            <input type="radio" name="matchMode" checked={matchMode === 'contains'} onChange={() => setMatchMode('contains')} className="mt-1" />
            <span><strong>Contains the word</strong> — &ldquo;what&apos;s the price?&rdquo; matches <em>price</em> (but &ldquo;priceless&rdquo; does not)</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" name="matchMode" checked={matchMode === 'exact'} onChange={() => setMatchMode('exact')} className="mt-1" />
            <span><strong>Only the word</strong> — the comment is just &ldquo;PRICE&rdquo; (with or without emoji)</span>
          </label>
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-sm font-medium text-gray-800">Which posts</legend>
        <div className="mt-1 space-y-1 text-sm text-gray-700">
          <label className="flex items-center gap-2">
            <input type="radio" name="posts" checked={allPosts} onChange={() => setAllPosts(true)} /> All posts and reels
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="posts" checked={!allPosts} onChange={() => setAllPosts(false)} /> Only the posts I pick
          </label>
        </div>
        {!allPosts && <MediaPicker selected={mediaIds} onChange={setMediaIds} />}
      </fieldset>

      <label className="block text-sm font-medium text-gray-800">Message they get
        <textarea className={`${field} min-h-24`} value={message} onChange={(e) => setMessage(e.target.value)} required
          placeholder="Hi! Thanks for asking 🙌 Here's the price and details:" />
      </label>

      <label className="block text-sm font-medium text-gray-800">Link (optional)
        <input className={field} value={link} onChange={(e) => setLink(e.target.value)} type="url" inputMode="url" placeholder="https://autobacsindia.com/products/…" />
      </label>

      <p className={`text-xs ${used > DM_MAX_CHARS ? 'font-semibold text-red-700' : 'text-gray-500'}`}>
        {used} / {DM_MAX_CHARS} characters (Instagram&apos;s limit, message and link together)
      </p>

      {save.error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{errorText(save.error, 'Could not save the rule')}</p>}

      <div className="flex gap-2">
        <button type="submit" disabled={save.isPending || used > DM_MAX_CHARS}
          className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-50">
          {save.isPending ? 'Saving…' : rule ? 'Save changes' : 'Create rule'}
        </button>
        <button type="button" onClick={onDone} className="rounded-md border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-100">
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Our recent posts/reels from Instagram, to tick. Ids already chosen but not in the list stay chosen. */
function MediaPicker({ selected, onChange }: { selected: string[]; onChange: (ids: string[]) => void }) {
  const q = useInfiniteQuery({
    queryKey: [...adminKeys.resource('instagram-autodm-media')],
    queryFn: ({ pageParam }) =>
      apiClient.get<{ media: Media[]; nextCursor: string | null; error: string | null }>(
        `/instagram-autodm/media${pageParam ? `?after=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor || undefined,
  });
  const media = q.data?.pages.flatMap((p) => p.media) ?? [];
  const igError = q.data?.pages[0]?.error;
  const listed = new Set(media.map((m) => m.id));
  const unlisted = selected.filter((id) => !listed.has(id));
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  return (
    <div className="mt-2 rounded-md border border-gray-200 bg-white p-2">
      {q.isPending && <p className="text-sm text-gray-500">Loading your posts…</p>}
      {(q.error || igError) && <p role="alert" className="text-sm text-red-700">{igError || errorText(q.error, 'Could not load your posts')}</p>}
      {unlisted.length > 0 && <p className="mb-2 text-xs text-gray-500">Also chosen: {unlisted.length} older post{unlisted.length === 1 ? '' : 's'} not shown below.</p>}
      <ul className="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-4">
        {media.map((m) => (
          <li key={m.id}>
            <label className={`flex cursor-pointer flex-col gap-1 rounded-md border p-1.5 text-xs ${selected.includes(m.id) ? 'border-gray-900 ring-1 ring-gray-900' : 'border-gray-200'}`}>
              {m.thumbnail
                // eslint-disable-next-line @next/next/no-img-element -- Instagram CDN thumbnails expire; next/image would cache a dead URL.
                ? <img src={m.thumbnail} alt="" className="aspect-square w-full rounded object-cover" loading="lazy" />
                : <span className="flex aspect-square w-full items-center justify-center rounded bg-gray-100 text-gray-400">{m.kind}</span>}
              <span className="flex items-start gap-1">
                <input type="checkbox" checked={selected.includes(m.id)} onChange={() => toggle(m.id)} className="mt-0.5" />
                <span className="line-clamp-2 text-gray-700">{m.caption || `(${m.kind}, no caption)`}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}
          className="mt-2 text-sm font-medium text-gray-700 underline disabled:opacity-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Show older posts'}
        </button>
      )}
    </div>
  );
}

// ── Log ──────────────────────────────────────────────────────────────────────

function LogSection() {
  const [status, setStatus] = useState<LogStatus | ''>('');
  const q = useInfiniteQuery({
    queryKey: [...LOG_KEY, status],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (status) params.set('status', status);
      if (pageParam) params.set('cursor', pageParam);
      return apiClient.get<LogPage>(`/instagram-autodm/log${params.size ? `?${params}` : ''}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor || undefined,
    staleTime: 0,
  });
  const rows = q.data?.pages.flatMap((p) => p.rows) ?? [];
  const counts = q.data?.pages[0]?.counts;

  return (
    <section aria-labelledby="ig-log-title" className="space-y-3">
      <h2 id="ig-log-title" className="text-lg font-semibold text-gray-900">DMs sent</h2>
      <div role="group" aria-label="Status" className="flex flex-wrap gap-2">
        {(['', 'sent', 'failed', 'skipped', 'retrying'] as const).map((s) => (
          <button key={s || 'all'} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ${status === s ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
            {s ? LOG_STATUS_LABELS[s] : 'All'}
            {s && counts && !status ? ` (${counts[s] ?? 0})` : ''}
          </button>
        ))}
      </div>

      {q.error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{errorText(q.error, 'Could not load the log')}</p>}

      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white" aria-busy={q.isFetching}>
        <table className="min-w-full divide-y divide-gray-200 text-sm">
          <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wide text-gray-500">
            <tr>
              <th scope="col" className="px-3 py-2">When</th>
              <th scope="col" className="px-3 py-2">Who</th>
              <th scope="col" className="px-3 py-2">Comment</th>
              <th scope="col" className="px-3 py-2">Rule</th>
              <th scope="col" className="px-3 py-2">DM</th>
              <th scope="col" className="px-3 py-2">Lead</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((r) => <LogTableRow key={r.id} row={r} />)}
            {!q.isPending && rows.length === 0 && (
              <tr><td colSpan={6} className="px-3 py-6 text-center text-gray-500">No DMs yet.</td></tr>
            )}
            {q.isPending && (
              <tr><td colSpan={6} className="px-3 py-6 text-center text-gray-500">Loading…</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}
          className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}
    </section>
  );
}

function LogTableRow({ row }: { row: LogRow }) {
  return (
    <tr className="align-top">
      <td className="whitespace-nowrap px-3 py-2 text-gray-600">{formatDateTimeIST(row.at)}</td>
      <td className="px-3 py-2">
        {row.username
          ? <a href={`https://www.instagram.com/${encodeURIComponent(row.username)}/`} target="_blank" rel="noopener noreferrer" className="font-medium text-gray-900 underline">@{row.username}</a>
          : <span className="text-gray-500">Unknown</span>}
      </td>
      <td className="max-w-xs px-3 py-2 text-gray-700"><span className="line-clamp-2">{row.comment}</span></td>
      <td className="px-3 py-2 text-gray-700">
        <strong>&ldquo;{row.keyword}&rdquo;</strong>
        {row.ruleName && <span className="block text-xs text-gray-500">{row.ruleName}</span>}
      </td>
      <td className="px-3 py-2">
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${LOG_STATUS_TONE[row.status]}`}>{LOG_STATUS_LABELS[row.status]}</span>
        {row.reason && <span className="mt-1 block max-w-xs text-xs text-gray-600">{row.reason}{row.errorCode ? ` (code ${row.errorCode})` : ''}</span>}
      </td>
      <td className="px-3 py-2 text-xs">
        {row.leadId ? <span className="text-green-700">Added to GTM leads</span>
          : row.leadError ? <span className="text-red-700">{row.leadError}</span>
            : <span className="text-gray-400">—</span>}
      </td>
    </tr>
  );
}
