import { Wrench } from 'lucide-react';
import type { InstallerStatus } from './api';

const LOOK: Record<InstallerStatus, { text: string; cls: string }> = {
  needed: { text: 'Installer needed', cls: 'bg-orange-100 text-orange-900' },
  found: { text: 'Installer found', cls: 'bg-sky-100 text-sky-900' },
  done: { text: 'Fitting done', cls: 'bg-green-100 text-green-800' },
};

/** The marker on an order, wherever it is listed. Nothing when nobody asked for an installer. */
export default function InstallerMark({ status, className = '' }: { status?: InstallerStatus | null; className?: string }) {
  const look = status ? LOOK[status] : null;
  if (!look) return null;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${look.cls} ${className}`}>
      <Wrench className="h-3 w-3" aria-hidden /> {look.text}
    </span>
  );
}
