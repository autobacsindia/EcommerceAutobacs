/**
 * Who is signed in. The chat identity comes from the server (GET /chat/me);
 * the phone stores only the session (SecureStore, api/client). Staff and admins
 * only: anyone else is refused by the server (403) and shown a plain message.
 * A dead session (401 after one refresh) lands here and the app shows Login.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, http, type Me } from '../api';
import { setSignedOutHandler } from '../api/client';
import { unregisterPush } from '../push/push';
import { keys } from '../state/keys';

type Phase = 'loading' | 'signedOut' | 'signedIn';

type SessionValue = {
  phase: Phase;
  me: Me | null;
  meError: unknown;
  retry: () => void;
  signIn: (identifier: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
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

  const signIn = useCallback(
    async (identifier: string, password: string) => {
      await api.login(identifier, password);
      qc.removeQueries();
      setSignedIn(true);
    },
    [qc],
  );

  const signOut = useCallback(async () => {
    try {
      // Stop this phone's notifications BEFORE the token is revoked (the call needs the session).
      await unregisterPush();
      await api.logout();
    } catch {
      // Offline sign-out still forgets the session on this phone.
    }
    dropLocal();
  }, [dropLocal]);

  const phase: Phase = signedIn === null ? 'loading' : signedIn ? (me.isPending && !me.isError ? 'loading' : 'signedIn') : 'signedOut';

  const value = useMemo<SessionValue>(
    () => ({ phase, me: me.data ?? null, meError: me.data ? null : me.error, retry: () => void me.refetch(), signIn, signOut }),
    [phase, me, signIn, signOut],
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
