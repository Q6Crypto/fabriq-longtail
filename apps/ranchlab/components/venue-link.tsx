import type { Pool } from "@fabriq/ranchlab-contracts";
import { ArrowUpRight } from "lucide-react";
import { poolVenue } from "../lib/venue-link";
import "./venue-link.css";

export function VenueLink({ pool }: { pool: Pool }) {
  const venue = poolVenue(pool);
  if (!venue) {
    return null;
  }
  return (
    <a
      aria-label={`View on ${venue.name} (opens pool in a new tab)`}
      className="pool-venue-link"
      href={venue.href}
      rel="noopener noreferrer"
      target="_blank"
      title="Open this pool on the venue. Your simulation settings stay here."
    >
      View on {venue.name}
      <ArrowUpRight aria-hidden size={14} />
    </a>
  );
}
