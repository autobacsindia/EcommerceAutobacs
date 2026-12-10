'use client';

import Link from 'next/link';
import SprocketChat from '@/components/sprocket/SprocketChat';

/** Sprocket for the admin: the company-wide view (the admin oversees; holds no soup). */
export default function AdminSprocketPage() {
  return (
    <div className="flex flex-col gap-3">
      <p className="mx-auto w-full max-w-3xl text-right text-sm">
        <Link href="/admin/sprocket/facts" className="text-sky-700 hover:underline">Business facts Sprocket uses on calls →</Link>
      </p>
      <SprocketChat />
    </div>
  );
}
