/**
 * Admin Layout - Server Component
 * 
 * This layout runs on the SERVER before any HTML is sent to the client.
 * It verifies admin role via BACKEND API (signature verified).
 * 
 * Protection Layers:
 * 1. Middleware (middleware.ts) - Fast pre-filter, UX optimization
 * 2. Server Component (this file) - REAL verification via backend ✅
 * 3. Backend API - Final enforcement (RBAC)
 * 4. Client redirect - UX fallback (redundant)
 * 
 * SECURITY: This component calls backend /auth/me to verify:
 * - JWT signature (backend verifies with JWT_SECRET)
 * - Token expiration (backend checks exp)
 * - User role (backend checks database)
 * - Token not revoked (backend checks Redis)
 * 
 * This prevents forged tokens from rendering admin HTML.
 */

import { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import AdminLayoutClient from './AdminLayoutClient';

const AUTH_CHECK_TIMEOUT_MS = 8000;

export default async function AdminLayout({ children }: { children: ReactNode }) {
  // Get all cookies to forward to backend
  const cookieStore = await cookies();
  const allCookies = cookieStore.toString();
  
  // Verify admin role via backend (signature verified, role from database)
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080';

  // Only the backend call sits in try/catch. redirect() works by throwing
  // NEXT_REDIRECT, so calling it inside the try had the catch swallow it: a
  // signed-in non-admin was sent to /login instead of home, and every expired
  // session logged a false "backend auth check failed" (audit 2026-12-21).
  let response: Response | null = null;
  let userData: { success?: boolean; user?: { id?: string; role?: string; name?: string; email?: string } } | null = null;
  try {
    response = await fetch(`${apiUrl}/api/v1/auth/me`, {
      method: 'GET',
      headers: {
        'Cookie': allCookies,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',  // Never cache auth checks
      // A hung backend must not hang every admin page until the function limit.
      signal: AbortSignal.timeout(AUTH_CHECK_TIMEOUT_MS),
    });
    if (response.ok) userData = await response.json();
  } catch (error) {
    // Backend unreachable, timed out or replied with garbage → deny (fail closed).
    console.error(
      `[Admin Layout] Backend auth check failed | Error: ${error instanceof Error ? error.message : 'Unknown'}`
    );
    redirect('/login?redirect=/admin');
  }

  // Token invalid/expired/revoked → login
  if (!response?.ok || !userData) {
    console.log(`[Admin Layout] Auth check failed: ${response?.status ?? 'no response'}`);
    redirect('/login?redirect=/admin');
  }

  // Signed in, but not an admin (role from the trusted backend) → home
  if (!userData.success || userData.user?.role !== 'admin') {
    console.warn(`[Admin Layout] Non-admin access attempt | User: ${userData.user?.id || 'unknown'}`);
    redirect('/');
  }

  // Admin verified by backend → render admin layout
  return <AdminLayoutClient userName={userData.user.name || userData.user.email || ''}>{children}</AdminLayoutClient>;
}
