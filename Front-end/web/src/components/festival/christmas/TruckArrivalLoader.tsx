'use client';

import { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { loadOptionalChunk } from '@/lib/loadOptionalChunk';
import { useFestival } from '@/components/festival/FestivalThemeContext';
import { prefersReducedMotion } from '@/components/festival/loadEngine';
import { claimOnce, TRUCK_ARRIVAL_KEY } from '@/lib/festival/christmasOnce';

/** The arrival itself is its own chunk: nothing ships unless it actually plays. */
const TruckArrival = dynamic(loadOptionalChunk(() => import('./TruckArrival')), { ssr: false });

/**
 * Plays "Santa's truck drives in" over the Christmas hero — only while the
 * Christmas theme is live on this page, never under reduced motion, and once
 * per visit (sessionStorage; storage blocked → it simply does not play).
 */
export default function TruckArrivalLoader() {
  const festival = useFestival();
  const christmas = festival?.tokens.style === 'christmas';
  const [play, setPlay] = useState(false);

  useEffect(() => {
    if (!christmas || prefersReducedMotion()) return;
    if (claimOnce(TRUCK_ARRIVAL_KEY)) setPlay(true);
  }, [christmas]);

  const done = useCallback(() => setPlay(false), []);
  if (!christmas || !play) return null;
  return <TruckArrival onDone={done} />;
}
