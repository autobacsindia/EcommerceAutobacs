/**
 * Who is signed in. The chat identity comes from the server (GET /chat/me);
 * the phone stores only the session (SecureStore, api/client). Staff and admins
 * only: anyone else is refused by the server (403) and shown a plain message.
 * A dead session (401 after one refresh) lands here and the app shows Login.
 *
 * Several accounts (auth/accounts.ts): one is in use; up to two more wait,
 * each with its own stored session. Switching parks the current session and
 * takes out the chosen one; signing out removes only the account in use and
 * moves to another saved one if there is one. Only the account in use gets
 * phone notifications (the server links a phone to one person at a time).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, http, type Me } from '../api';
import { setSignedOutHandler } from '../api/client';
import { unregisterPush } from '../push/push';
import { forgetPrefs } from '../lib/chatPrefs';
import { clearOutbox } from '../lib/outbox';
import { forgetHidden } from '../lib/timeline';
import {
  forgetAccount, listAccounts, MAX_ACCOUNTS, park, rememberAccount, unpark, type SavedAccount,
} from './accounts';
import { keys } from '../state/keys';

type Phase = 'loading' | 'signedOut' | 'signedIn';

type SessionValue = {
  phase: Phase;
  me: Me | null;
  meError: unknown;
  retry: () => void;
  signIn: (identifier: string, password: string) => Promise<void>;
  /** Finishes Google sign-in with the code and secret from src/auth/googleSignIn.ts. */
  signInWithGoogle: (code: string, verifier: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Every account saved on this phone (the one in use included). */
  accounts: SavedAccount[];
  /** Use another saved account. 'password' = its session had ended: sign in again as them. */
  switchTo: (userId: string) => Promise<'switched' | 'password'>;
  /** Park the account in use and show Login for another one. */
  addAccount: () => Promise<void>;
  /** On Login: carry on as a saved account without typing a password (its session is still parked). */
  continueAs: (userId: string) => Promise<boolean>;
  /** Update the name / photo the switcher shows for the account in use. */
  describeMe: (a: Omit<SavedAccount, 'userId'>) => void;
};

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    http.isSignedIn().then(setSignedIn, () => setSignedIn(false));
  }, []);

  const dropLocal = useCallback(() => {
    setSignedIn(false);
    qc.clear(); // nothing of the previous person stays on screen
    forgetHidden();
  }, [qc]);

  useEffect(() => {
    setSignedOutHandler(dropLocal);
    return () => setSignedOutHandler(null);
  }, [dropLocal]);

  const me = useQuery({
    queryKey: keys.me,
    queryFn: () => api.me(),
    enabled: signedIn === true,
    staleTime: 10 * 60_000,
    retry: (n, err) => !(err instanceof ApiError && err.status > 0 && err.status < 500) && n < 2,
  });

  const [accounts, setAccounts] = useState<SavedAccount[]>([]);
  useEffect(() => {
    void listAccounts().then(setAccounts);
  }, []);

  // Once we know who is signed in: list them, and drop any stale parked copy of their session.
  const meId = me.data?.userId ?? null;
  useEffect(() => {
    if (!meId) return;
    void unpark(meId)
      .then(() => listAccounts())
      .then((list) => (list.some((a) => a.userId === meId) ? list : rememberAccount({ userId: meId, name: '' }).catch(() => list)))
      .then(setAccounts);
  }, [meId]);

  const describeMe = useCallback(
    (a: Omit<SavedAccount, 'userId'>) => {
      if (!meId) return;
      void rememberAccount({ userId: meId, ...a }).then(setAccounts, () => {});
    },
    [meId],
  );

  /** Make a token pair the one in use and reload everything as that person. */
  const activateTokens = useCallback(
    async (pair: Parameters<typeof http.setTokens>[0]) => {
      await http.setTokens(pair);
      // Wipe every cached screen of the previous person and re-read as the new one
      // (reset, not clear: the open "who am I" query must refetch, not just vanish).
      void qc.resetQueries();
      setSignedIn(true);
    },
    [qc],
  );

  const meIdRef = useRef<string | null>(null);
  useEffect(() => {
    meIdRef.current = meId;
  }, [meId]);

  const parkCurrent = useCallback(async () => {
    const cur = meIdRef.current;
    if (cur) await park(cur, await http.currentTokens());
  }, []);

  const continueAs = useCallback(
    async (userId: string) => {
      const pair = await unpark(userId);
      if (!pair) return false;
      await activateTokens(pair);
      return true;
    },
    [activateTokens],
  );

  const switchTo = useCallback(
    async (userId: string): Promise<'switched' | 'password'> => {
      if (userId === meIdRef.current) return 'switched';
      await parkCurrent();
      if (await continueAs(userId)) return 'switched';
      // Its session had ended: show Login (the parked current account is one tap away there).
      await http.clearTokens();
      dropLocal();
      return 'password';
    },
    [parkCurrent, continueAs, dropLocal],
  );

  const addAccount = useCallback(async () => {
    if ((await listAccounts()).length >= MAX_ACCOUNTS) {
      throw new Error(`You can keep up to ${MAX_ACCOUNTS} accounts on this phone. Remove one first.`);
    }
    await parkCurrent();
    // Push stays with the parked account until the new one registers this phone.
    await http.clearTokens();
    dropLocal();
  }, [parkCurrent, dropLocal]);

  const signIn = useCallback(
    async (identifier: string, password: string) => {
      await api.login(identifier, password);
      qc.removeQueries();
      setSignedIn(true);
    },
    [qc],
  );

  const signInWithGoogle = useCallback(
    async (code: string, verifier: string) => {
      await api.loginWithGoogle(code, verifier);
      qc.removeQueries();
      setSignedIn(true);
    },
    [qc],
  );

  const signOut = useCallback(async () => {
    const cur = meIdRef.current;
    // First: nothing this person wrote may be left waiting on the phone.
    if (cur) await clearOutbox(cur);
    try {
      // Stop this phone's notifications BEFORE the token is revoked (the call needs the session).
      await unregisterPush();
      await api.logout();
    } catch {
      // Offline sign-out still forgets the session on this phone.
    }
    if (cur) {
      forgetPrefs(cur);
      const left = await forgetAccount(cur).catch(() => [] as SavedAccount[]);
      setAccounts(left);
      // Carry on as another saved account, like Telegram.
      for (const a of left) if (await continueAs(a.userId)) return;
    }
    dropLocal();
  }, [dropLocal, continueAs]);

  const phase: Phase = signedIn === null ? 'loading' : signedIn ? (me.isPending && !me.isError ? 'loading' : 'signedIn') : 'signedOut';

  const value = useMemo<SessionValue>(
    () => ({
      phase, me: me.data ?? null, meError: me.data ? null : me.error, retry: () => void me.refetch(), signIn, signInWithGoogle, signOut,
      accounts, switchTo, addAccount, continueAs, describeMe,
    }),
    [phase, me, signIn, signInWithGoogle, signOut, accounts, switchTo, addAccount, continueAs, describeMe],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

export function useMe(): Me {
  const { me } = useSession();
  if (!me) throw new Error('useMe before sign-in finished');
  return me;
}
