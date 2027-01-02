'use client';

import { useState } from 'react';
import { Copy } from 'lucide-react';

/** Sign-in details shown once, after making a login or setting a new password. */
export type Credentials = { name: string; username: string; password: string; reset: boolean };

/** Passwords are never saved in a readable form, so this is the only time one is on screen. */
export function OneTimePassword({ credentials, onHide }: { credentials: Credentials; onHide: () => void }) {
  return (
    <div className="rounded-lg border border-green-300 bg-green-50 p-4 text-sm text-green-900" role="status">
      <p className="font-semibold">
        {credentials.reset ? `New password for ${credentials.name}` : `Account created for ${credentials.name}`}
      </p>
      <p className="mt-1">Give them these details now. The password is shown only this once and nobody can look it up later. If it is lost, set a new one.</p>
      <dl className="mt-3 grid max-w-md grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2">
        <dt className="text-green-800">Username</dt>
        <dd className="font-mono font-semibold">{credentials.username}</dd>
        <CopyButton value={credentials.username} label="Copy username" />
        <dt className="text-green-800">Password</dt>
        <dd className="font-mono font-semibold">{credentials.password}</dd>
        <CopyButton value={credentials.password} label="Copy password" />
      </dl>
      <p className="mt-3 text-xs text-green-800">Sign-in page: autobacsindia.com/login</p>
      <button type="button" onClick={onHide} className="mt-3 text-xs font-semibold underline">Done — hide these details</button>
    </div>
  );
}

/** Copy one credential to the clipboard, confirming briefly. */
function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch { /* clipboard blocked — the value is on screen to copy by hand */ }
      }}
      className="inline-flex items-center gap-1 rounded border border-green-400 px-2 py-0.5 text-xs font-medium hover:bg-green-100"
    >
      <Copy className="h-3 w-3" /> {copied ? 'Copied' : 'Copy'}
    </button>
  );
}
