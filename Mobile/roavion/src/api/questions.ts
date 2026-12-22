/** Product questions: read the answered ones, and ask one (held until our team answers). */
import { api } from './client';
import { QUESTIONS_PAGE_SIZE, toQuestion, type ProductQuestion } from '../questions/rules';

export interface QuestionPage {
  questions: ProductQuestion[];
  nextCursor: string | null;
}

export async function fetchQuestions(productId: string, cursor: string | null, signal?: AbortSignal): Promise<QuestionPage> {
  const res = await api.get<{ data?: unknown[]; nextCursor?: string | null }>(
    `/product-questions/product/${encodeURIComponent(productId)}?limit=${QUESTIONS_PAGE_SIZE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
    signal,
  );
  return {
    questions: (res.data ?? []).map(toQuestion).filter((q): q is ProductQuestion => q !== null),
    nextCursor: res.nextCursor || null,
  };
}

export async function askQuestion(productId: string, question: string): Promise<void> {
  await api.post('/product-questions', { productId, question: question.trim() });
}
