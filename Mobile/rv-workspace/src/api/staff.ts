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
    logout: () => http.logout(),
    me: async () => {
      const r = await http.get<{ user: Me & { id?: string; _id?: string } }>('/auth/me');
      return { ...r.user, id: String(r.user.id ?? r.user._id ?? '') };
    },
  };
}
