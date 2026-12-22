/**
 * Crash reports. Sends this app's own errors to the server's error list
 * (POST /client-errors), where admin and the developer team read them under
 * "Website errors". The same file is in all five apps: change it in one, copy it to
 * the rest (Mobile/rv-chats/tests/crashReports.test.ts checks they are identical).
 *
 *   installCrashReports('app-name')   once, at the top of app/_layout.tsx
 *   useCrashReport(error)             inside the ErrorBoundary screen
 *
 * What is sent: app name and version, phone system version, the error's type, its
 * message with personal data removed, and the names of the functions it passed
 * through. No login, no account, no message text, no phone numbers.
 *
 * It must never make things worse:
 *   - nothing is sent in development or on Expo web;
 *   - the same error is sent once per launch, and at most 10 errors per launch;
 *   - an error that closes the app is saved first and sent on the next launch;
 *   - every step is wrapped, and a report that fails is never reported itself.
 */
import { useEffect } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';

const API_URL =
  process.env.EXPO_PUBLIC_API_URL ||
  (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ||
  '';
const PENDING_KEY = 'crash.pending';
const MAX_PER_LAUNCH = 10;
const MAX_TRIES = 3;
const TIMEOUT_MS = 10_000;

type Step = 'crash' | 'screen-crash' | 'uncaught' | 'unhandled-rejection';
type Report = {
  feature: 'app';
  step: string;
  name: string;
  message: string;
  stack: string;
  url: string;
  release: string;
  context: Record<string, string>;
};
type ErrorLike = { name?: unknown; message?: unknown; stack?: unknown; componentStack?: unknown };

let app = '';
let sent = 0;
const seen = new Set<string>();

/** Takes out anything that could name a person or unlock an account. The server scrubs again. */
export function scrub(text: string): string {
  return text
    .replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\?[^\s'")]*/g, '')
    .replace(/[A-Za-z0-9_.-]{24,}/g, '[token]')
    .replace(/\+?\d(?:[\s-]?\d){5,}/g, '[number]')
    // Quoted text may be something a person typed. A short single word is a field name: keep it.
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, (q) => (/^.[\w.$[\]()]{0,40}.$/.test(q) ? q : '[text]'));
}

/** Only the "at function (file:line)" lines: the first line of a stack repeats the message. */
function frames(stack: unknown, max: number): string {
  if (typeof stack !== 'string') return '';
  return stack
    .split('\n')
    .filter((l) => /^\s*(at|in) \S/.test(l) || /^\S*@\S+:\d+/.test(l))
    .slice(0, max)
    .map((l) => l.trim().slice(0, 160))
    .join('\n');
}

/** No connection, a cancelled request, or an answer the server refused: the screens already handle these. */
export function isExpected(error: unknown): boolean {
  const e = (error ?? {}) as ErrorLike;
  if (/^(ApiError|AbortError|TimeoutError)$/.test(String(e.name))) return true;
  return /network request failed|fetch failed|aborted|internet connection|timed out/i.test(String(e.message ?? error));
}

export function buildReport(error: unknown, step: Step): Report {
  const e = (error && typeof error === 'object' ? error : { message: error }) as ErrorLike;
  const version = Constants.expoConfig?.version || '0';
  // The over-the-air update running on top of that version, when there is one.
  const update = (Constants.manifest2 as { id?: string } | null)?.id?.slice(0, 8);
  return {
    feature: 'app',
    step: `${app}: ${step}`,
    name: String(e.name || 'Error').slice(0, 60),
    message: scrub(String(e.message ?? '').slice(0, 600)).slice(0, 300) || 'No message',
    stack: [frames(e.stack, 12), frames(e.componentStack, 6)].filter(Boolean).join('\n'),
    url: `/app/${app}`,
    release: update ? `${version}-${update}` : version,
    context: { app, version, os: `${Platform.OS} ${String(Platform.Version)}` },
  };
}

/** What the server reads as the phone. React Native's own "okhttp/4" is treated as a bot there. */
function userAgent(): string {
  const v = String(Platform.Version);
  const version = Constants.expoConfig?.version || '0';
  return Platform.OS === 'ios'
    ? `${app}/${version} (iPhone; CPU iPhone OS ${v.replace(/\./g, '_')} like Mac OS X) Mobile`
    : `${app}/${version} (Linux; Android ${release()}) Mobile`;
}
/** "14", not the API level (34) that Platform.Version gives. */
function release(): string {
  return String((Platform.constants as { Release?: string } | undefined)?.Release ?? Platform.Version);
}

/** true = the server answered. No login is attached, so a report is never tied to a person. */
async function post(report: Report): Promise<boolean> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    await fetch(`${API_URL.replace(/\/+$/, '')}/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': userAgent() },
      credentials: 'omit',
      body: JSON.stringify(report),
      signal: abort.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Kept for the next launch: one report, the newest. Synchronous, because the app may be about to close. */
function save(report: Report, tries: number): void {
  // Secure storage holds about 2 KB per key.
  SecureStore.setItem(PENDING_KEY, JSON.stringify({ tries, report: { ...report, stack: report.stack.slice(0, 900) } }));
}

async function sendPending(): Promise<void> {
  try {
    const raw = await SecureStore.getItemAsync(PENDING_KEY);
    if (!raw) return;
    // Forget it first. If this launch crashes too, the old report is not sent again.
    await SecureStore.deleteItemAsync(PENDING_KEY);
    const { tries, report } = JSON.parse(raw) as { tries: number; report: Report };
    if (!(await post(report)) && tries < MAX_TRIES) save(report, tries + 1);
  } catch {
    // A damaged or unreadable note is dropped.
  }
}

/** Sends one error. Never throws, and never waits. */
export function reportCrash(error: unknown, step: Step): void {
  try {
    if (!app) return; // not installed: development, web, or a unit test
    if (step === 'unhandled-rejection' && isExpected(error)) return;
    const report = buildReport(error, step);
    const key = `${report.name}|${report.message}|${report.stack.split('\n')[0]}`;
    if (seen.has(key) || sent >= MAX_PER_LAUNCH) return;
    seen.add(key);
    sent += 1;
    if (step === 'crash') {
      save(report, 1);
      return;
    }
    void post(report)
      .then((ok) => {
        if (!ok) save(report, 1);
      })
      .catch(() => {});
  } catch {
    // Reporting must never cause a second error.
  }
}

type GlobalErrors = {
  ErrorUtils?: {
    getGlobalHandler(): ((error: unknown, isFatal?: boolean) => void) | undefined;
    setGlobalHandler(handler: (error: unknown, isFatal?: boolean) => void): void;
  };
  HermesInternal?: {
    hasPromise?(): boolean;
    enablePromiseRejectionTracker?(options: {
      allRejections: boolean;
      onUnhandled: (id: number, error: unknown) => void;
    }): void;
  };
};

/** Starts reporting. Call once, before the first screen. Does nothing in development. */
export function installCrashReports(name: string): void {
  if (__DEV__ || Platform.OS === 'web' || app || !API_URL) return;
  app = name;
  try {
    const g = globalThis as unknown as GlobalErrors;
    const before = g.ErrorUtils?.getGlobalHandler();
    g.ErrorUtils?.setGlobalHandler((error, isFatal) => {
      reportCrash(error, isFatal ? 'crash' : 'uncaught');
      before?.(error, isFatal); // React Native still does what it always did
    });
    if (g.HermesInternal?.hasPromise?.()) {
      g.HermesInternal.enablePromiseRejectionTracker?.({
        allRejections: true,
        onUnhandled: (_id, error) => reportCrash(error, 'unhandled-rejection'),
      });
    }
  } catch {
    // The app runs as before, without reports.
  }
  void sendPending();
}

/** For the ErrorBoundary screen: reports the error it is showing. */
export function useCrashReport(error: unknown): void {
  useEffect(() => reportCrash(error, 'screen-crash'), [error]);
}
