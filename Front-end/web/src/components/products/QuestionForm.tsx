'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import apiClient from '@/lib/api';

/** The server's limits (validateProductQuestion). */
const MIN_LENGTH = 10;
const MAX_LENGTH = 500;

/** Ask about a product. Signed-in customers only; shown on the page once our team answers. */
export default function QuestionForm({ productId }: { productId: string }) {
  const { isAuthenticated } = useAuth();
  const pathname = usePathname();
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  if (!isAuthenticated) {
    return (
      <Link
        href={`/login?redirect=${encodeURIComponent(`${pathname ?? ''}#questions`)}`}
        className="inline-block rounded-lg border border-hairline px-6 py-2 font-medium text-ink hover:border-gold"
      >
        Sign in to ask a question
      </Link>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const text = question.trim();
    if (text.length < MIN_LENGTH) {
      setError(`Please write at least ${MIN_LENGTH} characters.`);
      return;
    }
    setLoading(true);
    setError('');
    try {
      await apiClient.post('/product-questions', { productId, question: text });
      setSuccess(true);
      setQuestion('');
    } catch (err) {
      setError((err as { message?: string } | null)?.message || 'Could not send your question. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  if (success) {
    return (
      <div className="rounded-xl border border-green-200 bg-green-50 p-6" role="status">
        <p className="mb-2 font-medium text-green-800">Question sent. It will show here once our team has answered.</p>
        <button type="button" onClick={() => setSuccess(false)} className="font-medium text-green-700 hover:underline">
          Ask another question
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border border-hairline bg-obsidian p-6">
      <label htmlFor="question" className="block font-semibold text-ink">
        Ask a question about this product
      </label>
      <textarea
        id="question"
        rows={3}
        maxLength={MAX_LENGTH}
        value={question}
        onChange={(e) => { setQuestion(e.target.value); setError(''); }}
        className="w-full rounded-lg border border-hairline bg-transparent p-3 text-ink focus:border-gold focus:ring-gold"
        placeholder="e.g. Does this fit a 2022 Hyundai Creta?"
      />
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <button
        type="submit"
        disabled={loading}
        className="rounded-lg bg-gold px-6 py-2 font-medium text-white disabled:opacity-60"
      >
        {loading ? 'Sending…' : 'Send question'}
      </button>
    </form>
  );
}
