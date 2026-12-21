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
import { redirect } from 'next/navigation';
import { fetchMe } from '@/app/team/staffSession';
import PanelUnavailable from '@/components/staff/PanelUnavailable';
import AdminLayoutClient from './AdminLayoutClient';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  // Signature verified and role read from the database. redirect() works by throwing,
  // so every decision is made here, outside fetchMe's try (audit 2026-12-21).
  const me = await fetchMe();

  // The backend could not answer: still no panel, but not a sign-out either.
  if (me?.unavailable) return <PanelUnavailable homeHref="/admin" />;

  // Token invalid/expired/revoked → login
  if (!me) redirect('/login?redirect=/admin');

  // Signed in, but not an admin → home
  if (!me.success || me.user?.role !== 'admin') {
    console.warn(`[Admin Layout] Non-admin access attempt | User: ${me.user?.id || 'unknown'}`);
    redirect('/');
  }

  // Admin verified by backend → render admin layout
  return <AdminLayoutClient userName={me.user.name || me.user.email || ''}>{children}</AdminLayoutClient>;
}
