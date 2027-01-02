'use client';

import { useQuery } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';

/**
 * The "waiting" number on Leave requests, for the HR and admin menus. A first
 * page is enough to say "25+"; an undeployed endpoint just shows no badge.
 */
export function useHrWaiting(enabled = true): number | undefined {
  const inbox = useQuery({ queryKey: hrKeys.leaveBadge(), queryFn: () => hrApi.leaveInbox(), retry: false, enabled });
  // Work-from-home and on-duty requests sit on the same page, so they count too:
  // someone at home cannot clock in until HR sees theirs.
  const away = useQuery({ queryKey: hrKeys.onDutyBadge(), queryFn: () => hrApi.onDutyInbox(), retry: false, enabled });
  // Leave early requests are usually for today, so they count as well.
  const early = useQuery({ queryKey: hrKeys.earlyLeaveBadge(), queryFn: () => hrApi.earlyLeaveInbox(), retry: false, enabled });
  const lists = [inbox.data, away.data, early.data].filter((d) => !!d);
  return enabled && lists.length ? lists.reduce((n, d) => n + d.items.length, 0) : undefined;
}
