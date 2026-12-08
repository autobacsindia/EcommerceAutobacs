/**
 * Sign-in and "who am I" — the same staff login as the RV web panel.
 * POST /auth/login with `X-Client: rv-workspace` answers with the Bearer pair in
 * the body (backend utils/teamAppClient.js); GET /auth/me says who it is and
 * which team (the server re-checks every request on its own).
 */
import type { Http } from './http';
import type { Me } from './types';

export interface StaffApi {
  login(identifier: string, password: string): Promise<void>;
  /** Last step of Google sign-in: the one-time code + the secret this app made (auth/google.ts). */
  loginWithGoogle(code: string, verifier: string): Promise<void>;
  logout(): Promise<void>;
  me(): Promise<Me>;
}

export function createStaffApi(http: Http): StaffApi {
  return {
    async login(identifier, password) {
      // Email, or a company-account username — the server accepts both in `email`.
      const r = await http.request<{ accessToken?: string; refreshToken?: string }>('/auth/login', {
        method: 'POST',
        body: { email: identifier.trim(), password },
        noAuthRetry: true,
      });
      await http.setTokens({ accessToken: r.accessToken ?? null, refreshToken: r.refreshToken ?? null, signedIn: true });
    },
    async loginWithGoogle(code, verifier) {
      const r = await http.request<{ accessToken?: string; refreshToken?: string }>('/auth/google/app/exchange', {
        method: 'POST',
        body: { code, verifier },
        noAuthRetry: true,
      });
      // A 200 without a token pair is not a sign-in.
      if (!r.accessToken || !r.refreshToken) throw new Error('Google sign-in did not finish. Please try again.');
      await http.setTokens({ accessToken: r.accessToken, refreshToken: r.refreshToken, signedIn: true });
    },
    logout: () => http.logout(),
    me: async () => {
      const r = await http.get<{ user: Me & { id?: string; _id?: string } }>('/auth/me');
      return { ...r.user, id: String(r.user.id ?? r.user._id ?? '') };
    },
  };
}
