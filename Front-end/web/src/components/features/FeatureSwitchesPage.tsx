'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import { featureKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { useAuth } from '@/context/AuthContext';
import { useChatStream, type ChatStreamEvent } from '@/hooks/useChatStream';

/**
 * "Feature switches" — turn a feature of any of our apps on or off without a deploy.
 *
 * Only the Developer head may change a switch; an admin sees the page read only. The
 * API enforces both (routes/features.js) — this page only mirrors it.
 *
 * A risky switch (e.g. clock-in) asks for its name to be typed before it turns off.
 * Another tab's change arrives over the panel's live stream and reloads the list.
 */

export interface FeatureSwitch {
  key: string;
  label: string;
  description: string;
  risky: boolean;
  defaultEnabled: boolean;
  enabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface FeatureApp {
  app: string;
  label: string;
  audience: 'public' | 'staff';
  flags: FeatureSwitch[];
}

type Pending = { app: string; flag: FeatureSwitch } | null;

export default function FeatureSwitchesPage() {
  const { user } = useAuth();
  const canChange = user?.role === 'staff' && user.staff?.team === 'developer' && !!user.staff?.isHead;

  const qc = useQueryClient();
  const query = useQuery({
    queryKey: featureKeys.manage(),
    queryFn: () => apiClient.get<{ apps: FeatureApp[] }>('/features/manage'),
    staleTime: 0,
  });
  const apps = query.data?.apps ?? [];
  const [picked, setPicked] = useState<string>('');
  const tab = picked || apps[0]?.app || '';
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Pending>(null);
  const [typed, setTyped] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: featureKeys.all });
  const loadError = query.error ? (query.error instanceof Error ? query.error.message : 'Could not load feature switches') : null;
  const error = actionError || loadError;

  useChatStream({
    enabled: true,
    onMessage: (event: ChatStreamEvent) => { if (event.type === 'features') void refresh(); },
    onConnect: () => { void refresh(); },
  });

  const save = async (app: string, flag: FeatureSwitch, enabled: boolean, confirm?: string) => {
    const id = `${app}:${flag.key}`;
    setSaving(id);
    setActionError(null);
    try {
      await apiClient.patch(`/features/manage/${app}/${flag.key}`, { enabled, ...(confirm ? { confirm } : {}) });
      await refresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not change the switch');
    } finally {
      setSaving(null);
    }
  };

  const onToggle = (app: string, flag: FeatureSwitch) => {
    if (!canChange) return;
    const next = !flag.enabled;
    if (flag.risky && !next) {
      setTyped('');
      setConfirming({ app, flag });
      return;
    }
    void save(app, flag, next);
  };

  const current = apps.find((a) => a.app === tab);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Feature switches</h1>
        <p className="mt-1 text-sm text-gray-600">
          Turn a part of any app on or off — no code change, no deploy. The staff panel updates within seconds;
          the website and phone apps within about a minute, or straight away when reopened.
          {!canChange && ' You can view these switches; only the Developer head can change them.'}
        </p>
      </div>

      {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div role="tablist" aria-label="Apps" className="flex flex-wrap gap-2">
        {apps.map((a) => {
          const off = a.flags.filter((f) => !f.enabled).length;
          return (
            <button
              key={a.app}
              type="button"
              role="tab"
              aria-selected={tab === a.app}
              onClick={() => setPicked(a.app)}
              className={`rounded-full border px-3 py-1.5 text-sm ${tab === a.app ? 'border-green-700 bg-green-700 text-white' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}
            >
              {a.label}{off > 0 && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 text-xs text-amber-800">{off} off</span>}
            </button>
          );
        })}
      </div>

      {query.isLoading && <p className="text-sm text-gray-500">Loading…</p>}

      {current && (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
          {current.flags.map((flag) => {
            const id = `${current.app}:${flag.key}`;
            return (
              <li key={flag.key} className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900">
                    {flag.label}
                    {flag.risky && <span className="ml-2 rounded bg-red-50 px-1.5 py-0.5 text-xs text-red-700">Asks to confirm</span>}
                  </p>
                  <p className="text-sm text-gray-600">{flag.description}</p>
                  {flag.updatedAt && (
                    <p className="mt-0.5 text-xs text-gray-400">
                      Turned {flag.enabled ? 'on' : 'off'}{flag.updatedBy ? ` by ${flag.updatedBy}` : ''} · {formatDateTimeIST(flag.updatedAt)}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={flag.enabled}
                  aria-label={`${flag.label}: ${flag.enabled ? 'on' : 'off'}`}
                  disabled={!canChange || saving === id}
                  onClick={() => onToggle(current.app, flag)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${flag.enabled ? 'bg-green-600' : 'bg-gray-300'}`}
                >
                  <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${flag.enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {confirming && (
        <div role="dialog" aria-modal="true" aria-labelledby="ff-confirm-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
            <h2 id="ff-confirm-title" className="text-base font-semibold text-gray-900">Turn off {confirming.flag.label}?</h2>
            <p className="mt-2 text-sm text-gray-600">{confirming.flag.description}</p>
            <label className="mt-4 block text-sm text-gray-700">
              Type <span className="font-semibold">{confirming.flag.label}</span> to confirm
              <input
                autoFocus
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirming(null)} className="rounded-md border border-gray-300 px-3 py-1.5 text-sm">Cancel</button>
              <button
                type="button"
                disabled={typed.trim().toLowerCase() !== confirming.flag.label.trim().toLowerCase()}
                onClick={() => { const c = confirming; setConfirming(null); void save(c.app, c.flag, false, typed); }}
                className="rounded-md bg-red-600 px-3 py-1.5 text-sm text-white disabled:opacity-40"
              >
                Turn off
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
