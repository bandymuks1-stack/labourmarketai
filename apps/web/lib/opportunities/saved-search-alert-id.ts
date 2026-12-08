import { deterministicEntityId } from "@/lib/notifications/deterministic-entity-id";
import { isoWeekKey } from "@/lib/worker/weekly-intelligence-model";

export function savedSearchMatchEntityId(savedSearchId: string, dayIso: string): string {
  return deterministicEntityId(`saved_search:${savedSearchId}:${isoWeekKey(dayIso)}`);
}
