import "server-only";

import { cache } from "react";

import { readMyNotificationEvents, type NotificationEventRow } from "@/lib/notifications/events";
import { createClient } from "@/lib/supabase/server";

/** The notification window the home reads. The activity centre keeps the
 *  complete list; the home only needs the freshest facts. */
export const HOME_EVENTS_WINDOW = 20;

// Both home regions and the Living CV trace use the same event rows.
// Share only within a server render. Neither region displays an unread total.
export const loadHomeEvents = cache(async (): Promise<readonly NotificationEventRow[] | null> => {
  try {
    const supabase = await createClient();
    const feed = await readMyNotificationEvents(supabase, HOME_EVENTS_WINDOW, { unreadTotal: false });
    return feed.kind === "ready" ? feed.events : null;
  } catch {
    return null;
  }
});
