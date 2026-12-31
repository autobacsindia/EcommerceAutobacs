'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { useFeatureFlags } from '@/lib/features/useFeature';
import { loadOptionalChunk } from '@/lib/loadOptionalChunk';
import { whenIdleOrInteract } from '@/lib/whenIdleOrInteract';
import { isCountedPath } from '@/components/live/liveRoutes';
import { setAsking, useVisitChoice } from '@/lib/journey/choice';
import { allowNotes, dropNotes, note } from '@/lib/journey/notes';
import type { Recorder } from '@/lib/journey/recorder';

const VisitChoiceBar = dynamic(loadOptionalChunk(() => import('./VisitChoiceBar')), { ssr: false });

/**
 * "Customer behaviour" on the website: notes each page, starts the recorder and asks the
 * question. All of it only while the feature switch is on, never on staff screens and
 * never for our own signed-in staff. Off = no code downloaded, nothing sent, nobody asked.
 */
export default function JourneyLoader() {
  const flags = useFeatureFlags('storefront');
  // undefined = the switches have not arrived yet.
  const on = flags && flags['customer-behaviour'] === true;
  const pathname = usePathname() || '/';
  const { user, isLoading } = useAuth();
  const choice = useVisitChoice();
  const recorder = useRef<Recorder | null>(null);
  const [ready, setReady] = useState(false);

  const staff = !!user && user.role !== 'customer';
  const counted = isCountedPath(pathname);
  const wanted = on === true && counted && !isLoading && !staff;
  const userId = user && !staff ? user._id : null;
  const latestUser = useRef(userId);

  useEffect(() => { if (on !== undefined) setAsking(on); }, [on]);

  useEffect(() => {
    if (on === false || staff || !counted) dropNotes();
    else allowNotes();
  }, [on, staff, counted]);

  // After the effect above, so the first page after a staff screen is noted.
  useEffect(() => { if (counted) note('page', { p: pathname }); }, [pathname, counted]);

  useEffect(() => {
    latestUser.current = userId;
    recorder.current?.setUser(userId);
  }, [userId]);

  useEffect(() => {
    if (!wanted) return undefined;
    let gone = false;
    const cancel = whenIdleOrInteract(() => {
      import('@/lib/journey/recorder')
        .then(({ startRecorder }) => {
          if (gone) return;
          recorder.current = startRecorder(latestUser.current);
          setReady(true);
        })
        .catch(() => { /* not worth a retry: the page is fine without it */ });
    });
    return () => {
      gone = true;
      cancel();
      recorder.current?.stop();
      recorder.current = null;
      setReady(false);
    };
  }, [wanted]);

  return wanted && ready && choice === null ? <VisitChoiceBar pathname={pathname} /> : null;
}
