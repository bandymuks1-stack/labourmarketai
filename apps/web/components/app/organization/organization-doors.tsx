"use client";

import { Building2 } from "lucide-react";
import { Link, usePathname } from "@/lib/i18n/navigation";
import { NavLinkPending } from "@/components/app/nav-link-pending";
import { NAV_CARD_ICONS } from "@/components/navigation/nav-card-icon";
import { dashboardGoalHref } from "@/lib/navigation/dashboard-goal";
import { ORGANIZATION_DOOR_ICONS } from "@/lib/navigation/nav-card-icons";
import type { OrganizationDoorId } from "@/lib/company/organization-doors";
import { cn } from "@/lib/utils";

export type OrganizationDoorItem = {
  readonly id: OrganizationDoorId;
  readonly href: string;
  readonly label: string;
};

function isActive(
  pathname: string,
  href: string,
  id: OrganizationDoorId,
): boolean {
  if (id === "now") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function OrganizationDoors({
  doors,
  ariaLabel,
  className,
}: {
  doors: readonly OrganizationDoorItem[];
  ariaLabel: string;
  className?: string;
}) {
  const pathname = usePathname();
  if (doors.length === 0) return null;
  return (
    <>
      <Link href={dashboardGoalHref("organization")} prefetch={false} data-testid="organization-areas-link"
        className="inline-flex min-h-11 w-fit max-w-full items-center gap-2 rounded-control border border-ink-500 px-3 py-2 text-support font-medium text-text-primary focus-visible:ring-2 focus-visible:ring-brand-blue sm:hidden">
        <Building2 aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{ariaLabel}</span>
      </Link>
      <nav aria-label={ariaLabel} data-testid="organization-doors" className={cn("hidden flex-wrap gap-1.5 pb-1 sm:flex", className)}>
        {doors.map((door) => {
          const Icon = NAV_CARD_ICONS[ORGANIZATION_DOOR_ICONS[door.id]];
          const active = isActive(pathname, door.href, door.id);
          return (
            <Link
              key={door.id}
              href={door.href as "/dashboard"}
              aria-current={active ? "page" : undefined}
              data-testid={`organization-door-${door.id}`}
              className={cn(
                "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-control border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan",
                active
                  ? "border-brand-orange/60 bg-brand-orange/10 text-text-primary"
                  : "border-ink-600 bg-ink-800/40 text-text-secondary hover:border-brand-blue hover:text-text-primary",
              )}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 [overflow-wrap:anywhere]">{door.label}</span>
              <NavLinkPending />
            </Link>
          );
        })}
      </nav>
    </>
  );
}
