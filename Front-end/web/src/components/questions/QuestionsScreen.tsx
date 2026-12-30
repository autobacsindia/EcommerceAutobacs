'use client';

/**
 * Customer questions about products: GTM and admins answer them here.
 *
 * A question is hidden until it is answered: "Publish answer" puts the question
 * and answer on the product page (website and phone app), "Reject" keeps it off.
 * Newest first, 20 at a time (keyset cursor, never page numbers).
 */
import { useState } from 'react';
import { CheckCircle, XCircle, Loader2 } from 'lucide-react';
import HelpfulResults from './HelpfulResults';
import ProductLink from '@/components/staff/ProductLink';
import {
  useAdminQuestions,
  useAnswerQuestion,
  useRejectQuestion,
  type AdminQuestion,
  type QuestionStatus,
} from '@/hooks/queries/useProductQuestions';

type Tab = QuestionStatus | 'helpful';

const TABS: { key: Tab; label: string }[] = [
  { key: 'pending', label: 'Waiting' },
  { key: 'answered', label: 'Answered' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'helpful', label: 'Was this helpful?' },
];

const errorText = (err: unknown) =>
  (err as { message?: string } | null)?.message || 'Something went wrong. Please try again.';

function QuestionCard({ q }: { q: AdminQuestion }) {
  const [answer, setAnswer] = useState(q.answer || '');
  const [editing, setEditing] = useState(q.status === 'pending');
  const [localError, setLocalError] = useState<string | null>(null);
  const answerQ = useAnswerQuestion();
  const rejectQ = useRejectQuestion();
  const busy = answerQ.isPending || rejectQ.isPending;
  const error = localError || (answerQ.error ? errorText(answerQ.error) : null) || (rejectQ.error ? errorText(rejectQ.error) : null);

  const publish = () => {
    if (!answer.trim()) {
      setLocalError('Please type an answer first.');
      return;
    }
    setLocalError(null);
    answerQ.mutate({ id: q._id, answer: answer.trim() }, { onSuccess: () => setEditing(false) });
  };
  const reject = () => {
    setLocalError(null);
    rejectQ.mutate(q._id);
  };

  return (
    <li className="rounded-lg border border-gray-200 bg-white p-4" data-testid="question-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm text-gray-500">
        {q.product ? (
          <ProductLink product={q.product} className="font-medium text-gray-900">
            {q.product.name}
          </ProductLink>
        ) : (
          <span className="font-medium text-gray-900">Deleted product</span>
        )}
        <span>
          {q.userName}
          {q.email ? ` · ${q.email}` : ''} · {new Date(q.createdAt).toLocaleDateString('en-IN')}
        </span>
      </div>
      <p className="mt-2 text-base text-gray-900">
        <span className="mr-1 font-semibold">Q:</span>
        {q.question}
      </p>

      {editing ? (
        <div className="mt-3 space-y-2">
          <label className="block text-sm font-medium text-gray-700" htmlFor={`answer-${q._id}`}>
            Your answer (shown on the product page)
          </label>
          <textarea
            id={`answer-${q._id}`}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            maxLength={2000}
            rows={3}
            className="w-full rounded-md border border-gray-300 p-2 text-sm"
            placeholder="e.g. Yes, it fits the 2022 Hyundai Creta. Fitting takes about 30 minutes."
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={publish}
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-md bg-green-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
            >
              {answerQ.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
              Publish answer
            </button>
            {q.status !== 'rejected' && (
              <button
                type="button"
                onClick={reject}
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-md border border-red-300 px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                {rejectQ.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />}
                Reject
              </button>
            )}
            {q.status !== 'pending' && (
              <button type="button" onClick={() => setEditing(false)} className="px-3 py-1.5 text-sm text-gray-600">
                Cancel
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-3">
          {q.answer && (
            <p className="text-sm text-gray-700">
              <span className="mr-1 font-semibold">A:</span>
              {q.answer}
            </p>
          )}
          <div className="mt-2 flex gap-3 text-sm">
            <button type="button" onClick={() => setEditing(true)} className="font-semibold text-blue-700 hover:underline">
              {q.status === 'rejected' ? 'Answer and publish' : 'Edit answer'}
            </button>
            {q.status === 'answered' && (
              <button type="button" onClick={reject} disabled={busy} className="font-semibold text-red-700 hover:underline">
                Hide (reject)
              </button>
            )}
          </div>
        </div>
      )}
      {error && (
        <p className="mt-2 text-sm text-red-600" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

export default function QuestionsScreen() {
  const [tab, setTab] = useState<Tab>('pending');

  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6">
      <h1 className="text-2xl font-bold text-gray-900">Customer questions</h1>
      <p className="mt-1 text-sm text-gray-600">
        Questions customers asked about a product. They appear on the product page only after you publish an answer.
      </p>

      <div className="mt-4 flex flex-wrap gap-2" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${
              tab === t.key ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'helpful' ? <HelpfulResults /> : <QuestionQueue status={tab} />}
    </div>
  );
}

function QuestionQueue({ status }: { status: QuestionStatus }) {
  const list = useAdminQuestions(status);
  const items = list.data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <>
      {list.isError && (
        <p className="mt-4 text-sm text-red-600" role="alert">
          {errorText(list.error)}
        </p>
      )}

      <ul className="mt-4 space-y-3">
        {items.map((q) => (
          // Keyed by status too, so a card re-mounts with fresh form state when it moves tab.
          <QuestionCard key={`${q._id}:${q.status}`} q={q} />
        ))}
      </ul>

      {list.isPending && <p className="mt-6 text-sm text-gray-500">Loading…</p>}
      {list.isSuccess && items.length === 0 && (
        <p className="mt-6 text-sm text-gray-500">{status === 'pending' ? 'No questions waiting.' : 'Nothing here yet.'}</p>
      )}
      {list.hasNextPage && (
        <button
          type="button"
          onClick={() => list.fetchNextPage()}
          disabled={list.isFetchingNextPage}
          className="mt-4 rounded-md border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          {list.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </>
  );
}
