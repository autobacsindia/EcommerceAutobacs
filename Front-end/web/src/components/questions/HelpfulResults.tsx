'use client';

/** "Was this helpful?" answers from the website's FAQs and chat, for GTM and admins. Read only. */
import { ALL_FAQS, type Faq } from '@/lib/help/faq';
import { usePreOrderFaqs } from '@/lib/help/usePreOrderFaqs';
import { CHAT_ITEMS, type ChatItem } from '@/lib/help/helpful';
import { useHelpfulComments, useHelpfulSummary } from '@/hooks/queries/useHelpfulFeedback';

const nameIn = (faqs: Faq[], item: string) =>
  faqs.find((f) => f.id === item)?.question ?? CHAT_ITEMS[item as ChatItem] ?? 'A question no longer on the website';

export default function HelpfulResults() {
  const preOrderFaqs = usePreOrderFaqs();
  const nameOf = (item: string) => nameIn([...ALL_FAQS, ...preOrderFaqs], item);
  const summary = useHelpfulSummary();
  const comments = useHelpfulComments();
  const totals = summary.data ?? [];
  const items = comments.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <div className="mt-4 space-y-8">
      <section aria-labelledby="helpful-totals">
        <h2 id="helpful-totals" className="text-lg font-semibold text-gray-900">Was this helpful?</h2>
        <p className="mt-1 text-sm text-gray-600">What customers answered under each question and after a chat. The most &ldquo;No&rdquo; answers come first: those need a clearer answer.</p>
        {summary.isError && <p role="alert" className="mt-3 text-sm text-red-600">Could not load the answers. Please refresh the page.</p>}
        {summary.isPending && <p className="mt-3 text-sm text-gray-500">Loading…</p>}
        {summary.isSuccess && totals.length === 0 && <p className="mt-3 text-sm text-gray-500">No answers yet.</p>}
        {totals.length > 0 && (
          <ul className="mt-3 divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
            {totals.map((t) => (
              <li key={t.item} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
                <span className="text-gray-900">{nameOf(t.item)}</span>
                <span className="font-semibold">
                  <span className="text-green-700">{t.yes} Yes</span>, <span className="text-red-700">{t.no} No</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="helpful-comments">
        <h2 id="helpful-comments" className="text-lg font-semibold text-gray-900">Comments</h2>
        {comments.isError && <p role="alert" className="mt-3 text-sm text-red-600">Could not load the comments. Please refresh the page.</p>}
        {comments.isPending && <p className="mt-3 text-sm text-gray-500">Loading…</p>}
        {comments.isSuccess && items.length === 0 && <p className="mt-3 text-sm text-gray-500">No comments yet.</p>}
        <ul className="mt-3 space-y-3">
          {items.map((c) => (
            <li key={c._id} className="rounded-lg border border-gray-200 bg-white p-4 text-sm">
              <p className="text-gray-500">
                <span className={`font-semibold ${c.helpful ? 'text-green-700' : 'text-red-700'}`}>{c.helpful ? 'Yes' : 'No'}</span>
                {' · '}{nameOf(c.item)}{' · '}{new Date(c.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words text-gray-900">{c.comment}</p>
            </li>
          ))}
        </ul>
        {comments.hasNextPage && (
          <button
            type="button"
            onClick={() => comments.fetchNextPage()}
            disabled={comments.isFetchingNextPage}
            className="mt-4 rounded-md border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            {comments.isFetchingNextPage ? 'Loading…' : 'Load more'}
          </button>
        )}
      </section>
    </div>
  );
}
