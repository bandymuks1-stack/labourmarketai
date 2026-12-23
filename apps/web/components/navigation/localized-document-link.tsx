import type { ComponentPropsWithRef } from "react";
import { Link } from "@/lib/i18n/navigation";

/**
 * The dashboard's category, area and menu-group entries.
 *
 * These were plain `<a>` elements (#3850), so every click from the menu
 * reloaded the whole document: a new server render of the root and dashboard
 * layouts, the full HTML with the dashboard's client messages (about 180 kB
 * compressed in lt), and a fresh hydration. Production walk role-routes
 * 46161084029 measured those document loads at a median 683 ms to first byte.
 *
 * They are now client navigations: the layouts and the messages stay, only
 * the target page renders, the dashboard's `loading.tsx` answers the click at
 * once, and a `NavLinkPending` inside the link shows its pending state. Back
 * still works after a reload: the entries carry the router's state, and the
 * opener memory (`rememberGoalOpener`) stays in its own history entry. Never
 * prefetched, like every other signed-in dashboard link, so the server sees
 * no extra requests.
 */
export function LocalizedDocumentLink({ href, ...rest }: ComponentPropsWithRef<"a"> & { href: string }) {
  return <Link {...rest} href={href} prefetch={false} />;
}
