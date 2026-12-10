'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { vehicleLinkHref } from '@/lib/vehicleUrl';
import VehicleImage from '@/components/vehicles/VehicleImage';

interface Vehicle {
  _id?: string;
  make: string;
  model: string;
  slug?: string;
  image?: { url?: string; alt?: string };
}

// Storefront route for a vehicle's parts: the canonical /vehicles/<make>/<model>.
const vehicleHref = (vehicle: Vehicle) => vehicleLinkHref(vehicle);

interface VehicleCardsProps {
  vehicles?: Vehicle[];
  /** vehicle id → "2016–2023" / "2020 onwards". Missing = years not known: shown without. */
  yearLabels?: Map<string, string>;
  /** Kept for callers; the card has one (light) look. */
  isDark?: boolean;
}

export default function VehicleCards({ vehicles, yearLabels }: VehicleCardsProps) {
  if (!vehicles || vehicles.length === 0) {
    return (
      <p className="py-6 text-center text-ink-muted">
        Universal fitment or specific compatibility data not available.
      </p>
    );
  }

  // No <section>/vertical padding of its own: the PDP section around it already
  // has the card padding and the heading margin. The old py-16 left a ~100px
  // blank band under "Vehicle Compatibility".
  return (
    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {vehicles.map((vehicle, index) => {
        const years = vehicle._id ? yearLabels?.get(String(vehicle._id)) : undefined;
        const name = `${vehicle.make} ${vehicle.model}`;
        return (
          <motion.div
            key={vehicle._id ?? index}
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ delay: index * 0.05 }}
            whileHover={{ y: -4 }}
            className="group overflow-hidden rounded-xl border border-hairline bg-white transition-colors hover:border-gold"
          >
            {/* Vehicle photo — or the same branded "Photo coming soon" tile the
                /vehicles pages use. It used to fall back to the generic product
                placeholder (a grey box with a grey circle), which read as a
                photo that never loaded. */}
            <div className="relative aspect-[16/9] overflow-hidden bg-obsidian-raised" data-testid="vehicle-card-photo">
              <VehicleImage
                src={vehicle.image?.url}
                alt={vehicle.image?.alt || name}
                make={vehicle.make}
                sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
              />

              <div className="absolute right-3 top-3 flex items-center gap-1 rounded-full bg-green-600/90 px-3 py-1 text-xs font-bold text-white backdrop-blur-sm">
                <Check className="h-3 w-3" aria-hidden="true" />
                Compatible
              </div>
            </div>

            <div className="space-y-3 p-5">
              <h3 className="text-lg font-bold text-ink">{name}</h3>
              {years && (
                <p className="text-sm text-ink-muted" data-testid="vehicle-fit-years">
                  Model years: <span className="font-semibold text-ink">{years}</span>
                </p>
              )}

              <Link
                href={vehicleHref(vehicle)}
                className="mt-4 block w-full rounded-lg bg-obsidian-raised px-4 py-2 text-center text-sm font-semibold text-ink transition-colors hover:bg-gold hover:text-white"
              >
                Shop parts for this vehicle
              </Link>
            </div>
          </motion.div>
        );
      })}
    </div>
  );
}
