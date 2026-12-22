/** What every screen does after the server saved a stock change: refresh what shows it, and say so when it is time to reorder. */
import { useCallback } from 'react';
import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import type { Listing, StockMove } from '../api/types';
import { useFeature } from '../featureFlags';
import { confirm, notify } from '../lib/dialog';
import { afterStockMove, storeListing } from './listingCache';
import { stockAlertText } from './stockAlert';

export function useStockSaved() {
  const qc = useQueryClient();
  const reorderOn = useFeature('reorder');
  return useCallback((r: { listing: Listing; move: StockMove }) => {
    storeListing(qc, r.listing);
    afterStockMove(qc);
    const a = stockAlertText(r.move, r.listing);
    if (!a) return;
    if (!reorderOn) return notify(a.title, a.message);
    void confirm({ ...a, ok: 'See reorder list', cancel: 'OK' }).then((yes) => { if (yes) router.push('/reorder'); });
  }, [qc, reorderOn]);
}
