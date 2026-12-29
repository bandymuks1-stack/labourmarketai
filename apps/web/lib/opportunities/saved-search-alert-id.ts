import { deterministicEntityId } from "@/lib/notifications/deterministic-entity-id";
import { isoWeekKey } from "@/lib/worker/weekly-intelligence-model";

export function savedSearchMatchEntityId(savedSearchId: string, dayIso: string): string {
  return deterministicEntityId(`saved_search:${savedSearchId}:${isoWeekKey(dayIso)}`);
}

/** Older events stored the weekly entity ID before they carried the saved search ID. */
export function historicalMatchSearchId(entityId: string, createdAt: Date, ownIds: readonly string[]): string | undefined {
  const possibleDays = [createdAt.toISOString().slice(0, 10)];
  // A render started late on Sunday UTC can write after the new week begins.
  if (createdAt.getUTCDay() === 1) {
    possibleDays.push(new Date(createdAt.getTime() - 86_400_000).toISOString().slice(0, 10));
  }
  return ownIds.find(id => possibleDays.some(day => savedSearchMatchEntityId(id, day) === entityId));
}
