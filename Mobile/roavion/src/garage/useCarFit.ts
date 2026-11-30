/**
 * The saved car as catalogue vehicle ids, for "Fits your car" badges.
 *
 * Shares the ['vehicles'] query with My vehicles, so the list (~100 cars) is
 * fetched once per session and every card reads it from the cache. Until it
 * arrives the ids are null and cards show no badge — never a guess.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchVehicles } from '../api/catalogue';
import { useApp } from '../store';
import { carVehicleIds } from './fitment';

/** The vehicle list changes when an admin adds a car — rare. */
const VEHICLES_STALE_MS = 60 * 60 * 1000;

export function useCarFit() {
  const { garage } = useApp();
  const vehicles = useQuery({
    queryKey: ['vehicles'],
    queryFn: () => fetchVehicles(),
    enabled: !!garage,
    staleTime: VEHICLES_STALE_MS,
  });
  const carIds = useMemo(() => carVehicleIds(garage, vehicles.data), [garage, vehicles.data]);
  return { car: garage, carIds };
}
