import type { ComponentPropsWithRef } from "react";
import { useLocale } from "next-intl";
import { getPathname } from "@/lib/i18n/navigation";

/**
 * A plain localized anchor: a tap is a DOCUMENT load, never a router
 * transition. Used ONLY by the signed-in home goal rail (DashboardGoalRail).
 *
 * Production walk M-6 (runs 47941337318, 47944883782; 375 and 390 px): after
 * a092714 made the home rail's categories client navigations, a tap from the
 * home to `/dashboard?category=<goal>` changed the URL and finished its RSC
 * request, but the dashboard section loading state stayed and the function
 * rail never rendered. That tap is the one client navigation that both changes
 * only the search params of the same page AND switches DashboardChrome from
 * the conversation home to the panel chrome, remounting the routed subtree
 * inside the transition. The same step passed five runs as a document load,
 * so the home rail goes back to one. Menu → category (panel to panel) stays a
 * client navigation (LocalizedDocumentLink).
 */
export function NativeDocumentLink({ href, ...rest }: ComponentPropsWithRef<"a"> & { href: string }) {
  const locale = useLocale();
  return <a {...rest} href={getPathname({ href, locale })} />;
}
