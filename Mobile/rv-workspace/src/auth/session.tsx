/**
 * Who is signed in. The person and their team always come from the server
 * (GET /auth/me); the phone stores only the session (SecureStore, api/client).
 * A dead session (401 after one refresh) lands here via the signed-out handler
 * and the app shows Login. What they may see is derived in lib/roles.ts.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, IS_MOCK, staffApi, type Me } from '../api';
import { useRememberedFeature } from '../featureFlags';
import { accessFor, type Access } from '../lib/roles';
import { stopAllRecordings } from '../calls/audio';

type Phase = 'loading' | 'signedOut' | 'signedIn';

type SessionValue = {
  phase: Phase;
  me: Me | null;
  access: Access;
  /** /auth/me failed for a reason other than sign-out (offline, 5xx). */
  meError: unknown;
  retry: () => void;
  signIn: (identifier: string, password: string) => Promise<void>;
  /** After the Google sheet came back with a code (auth/google.ts). */
  signInWithGoogle: (code: string, verifier: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<SessionValue | null>(null);

const withMeta = (a: Access, on: boolean): Access => (on || !a.metaLeads ? a : { ...a, metaLeads: false });

type Backend = { isSignedIn: () => Promise<boolean>; onSignedOut: (fn: (() => void) | null) => void };

function backend(): Backend {
  if (IS_MOCK) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { mockSession } = require('../api/mock') as typeof import('../api/mock');
    return { isSignedIn: async () => mockSession.get(), onSignedOut: () => {} };
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { http, setSignedOutHandler } = require('../api/client') as typeof import('../api/client');
  return { isSignedIn: () => http.isSignedIn(), onSignedOut: setSignedOutHandler };
}

const BACKEND = backend();

export const ME_KEY = ['me'] as const;

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const be = BACKEND;

  useEffect(() => {
    be.isSignedIn().then(setSignedIn, () => setSignedIn(false));
  }, [be]);

  const dropLocal = useCallback(() => {
    stopAllRecordings(); // a call recording never keeps playing after sign-out
    setSignedIn(false);
    qc.clear(); // nothing of the previous person stays on screen
  }, [qc]);

  useEffect(() => {
    be.onSignedOut(dropLocal);
    return () => be.onSignedOut(null);
  }, [be, dropLocal]);

  const meQ = useQuery({
    queryKey: ME_KEY,
    queryFn: () => staffApi.me(),
    enabled: signedIn === true,
    staleTime: 5 * 60_000,
    retry: (n, err) => !(err instanceof ApiError && err.status > 0 && err.status < 500) && n < 2,
  });

  const signIn = useCallback(
    async (identifier: string, password: string) => {
      await staffApi.login(identifier, password);
      qc.removeQueries();
      setSignedIn(true);
    },
    [qc],
  );

  const signInWithGoogle = useCallback(
    async (code: string, verifier: string) => {
      await staffApi.loginWithGoogle(code, verifier);
      qc.removeQueries();
      setSignedIn(true);
    },
    [qc],
  );

  const signOut = useCallback(async () => {
    try {
      // Before the logout revokes the session: tell the server to forget this phone's push token.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      await (require('../push/usePush') as typeof import('../push/usePush')).unregisterPush();
    } catch {
      // Best effort: the daily clean-up drops it later anyway.
    }
    try {
      await staffApi.logout(); // revokes the refresh token on the server
    } catch {
      // Offline sign-out still forgets the session on this phone.
    }
    dropLocal();
  }, [dropLocal]);

  const phase: Phase = signedIn === null ? 'loading' : signedIn ? (meQ.isPending && !meQ.isError ? 'loading' : 'signedIn') : 'signedOut';

  // Feature switch "Meta leads": off drops the whole area (menu, Leads tab, links).
  const metaOn = useRememberedFeature('meta-leads');

  const value = useMemo<SessionValue>(
    () => ({
      phase,
      me: meQ.data ?? null,
      access: withMeta(accessFor(meQ.data), metaOn),
      meError: meQ.data ? null : meQ.error,
      retry: () => void meQ.refetch(),
      signIn,
      signInWithGoogle,
      signOut,
    }),
    [phase, meQ, metaOn, signIn, signInWithGoogle, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

/** The signed-in person; only inside screens that exist once `me` has loaded. */
export function useMe(): Me {
  const { me } = useSession();
  if (!me) throw new Error('useMe before /auth/me loaded');
  return me;
}

export function useAccess(): Access {
  return useSession().access;
}
