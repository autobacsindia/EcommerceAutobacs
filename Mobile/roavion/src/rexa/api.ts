/**
 * Rexa's API (/rexa/*), the same endpoints the website uses. React Native's
 * fetch cannot read a stream, so the whole answer arrives at once and the
 * events are read in order afterwards (rules.ts foldReply).
 */
import { api, ApiError } from '../api/client';
import { BUSY_ERROR, FALLBACK_ERROR, foldReply, parseSse, type HistoryTurn, type PublicFestivalTheme, type Reply, type RexaStatus } from './rules';

/** Rexa can take a while when she looks things up; give her a minute. */
const CHAT_TIMEOUT_MS = 60_000;

/** Throws when the check fails, so it is retried; a cached "off" hid Rexa for five minutes. */
export async function getRexaStatus(signal?: AbortSignal): Promise<RexaStatus> {
  const body = await api.get<Partial<RexaStatus>>('/rexa/status', signal);
  return { enabled: body.enabled === true, signedIn: body.signedIn === true, firstName: body.firstName ?? null };
}

/** Throws when the check fails: React Query then retries, where a quiet `null` was cached as "no festival". */
export async function getFestivalTheme(signal?: AbortSignal): Promise<PublicFestivalTheme | null> {
  const body = await api.get<{ theme?: PublicFestivalTheme | null }>('/festival-theme/active', signal);
  return body.theme ?? null;
}

/** One question → her whole reply. Never throws (except on abort): failures become an error reply. */
export async function askRexa(body: { message: string; history: HistoryTurn[] }, signal?: AbortSignal): Promise<Reply> {
  try {
    const text = await api.postRaw('/rexa/chat/stream', body, signal, CHAT_TIMEOUT_MS);
    return foldReply(parseSse(typeof text === 'string' ? text : ''));
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    const message = err instanceof ApiError
      ? (err.status === 429 ? BUSY_ERROR : err.status === 0 ? err.message : FALLBACK_ERROR)
      : FALLBACK_ERROR;
    return { ...foldReply([]), text: message };
  }
}
