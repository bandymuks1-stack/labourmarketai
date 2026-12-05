import { getTranslations } from "next-intl/server";
import { ChevronRight, FolderKanban, UserSearch } from "lucide-react";

import { iconControl } from "@/components/app/conversation/chat/icon-scale";
import { NavLinkPending } from "@/components/app/nav-link-pending";
import type { HomeQuickAccessRows } from "@/lib/conversation/starter-signals";
import { Link } from "@/lib/i18n/navigation";
import { resolveDemandTitle } from "@/lib/demand/sanitize-demand-title";

const PROJECTS_HREF = "/dashboard/projects";
const NEEDS_HREF = "/dashboard/company/needs";
/** The Needs door's own readback of what the organization already asked for
 *  (`DemandRequestsReadback`) — not the intake section above it. */
const NEEDS_LIST_HREF = `${NEEDS_HREF}#demand-readback-title`;

const ROW =
  "flex min-h-11 items-center gap-2 rounded-lg px-2 text-support text-text-primary outline-none transition-colors duration-150 hover:bg-ink-700/60 focus-visible:ring-2 focus-visible:ring-brand-blue motion-reduce:transition-none";

export async function HomeQuickAccess({ projects, needs }: HomeQuickAccessRows) {
  const namedNeeds = needs.filter((need) => need.title?.trim());
  if (projects.length === 0 && namedNeeds.length === 0) return null;
  const [t, tReadback] = await Promise.all([
    getTranslations("companyModel.quickAccess"),
    getTranslations("demandReadback"),
  ]);

  return (
    <section aria-label={t("title")} data-testid="home-quick-access" className="flex flex-col gap-3">
      <h2 className="font-display text-lg font-semibold text-text-primary sm:text-xl">{t("title")}</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {projects.length > 0 && (
          <QuickList
            testId="home-quick-projects"
            heading={t("projects")}
            icon={<FolderKanban {...iconControl("text-text-secondary")} aria-hidden />}
            rows={projects.map((p) => ({
              key: p.id,
              href: `${PROJECTS_HREF}/${p.id}`,
              label: p.title ?? t("untitledProject"),
            }))}
            allHref={PROJECTS_HREF}
            allLabel={t("allProjects")}
          />
        )}
        {namedNeeds.length > 0 && (
          <QuickList
            testId="home-quick-needs"
            heading={t("needs")}
            icon={<UserSearch {...iconControl("text-text-secondary")} aria-hidden />}
            // A need saved without a role carries a stored English stand-in
            // title; the readback's own resolver shows the localized one and
            // leaves the person's own words untouched.
            rows={namedNeeds.map((n) => ({
              key: n.id,
              href: NEEDS_LIST_HREF,
              label: resolveDemandTitle(n.title, {
                hiringWorkers: tReadback("syntheticTitle.hiringWorkers"),
                agencyPartnership: tReadback("syntheticTitle.agencyPartnership"),
              }),
            }))}
            allHref={NEEDS_LIST_HREF}
            allLabel={t("allNeeds")}
          />
        )}
      </div>
    </section>
  );
}

function QuickList({
  testId,
  heading,
  icon,
  rows,
  allHref,
  allLabel,
}: {
  testId: string;
  heading: string;
  icon: React.ReactNode;
  rows: readonly { key: string; href: string; label: string }[];
  allHref: string;
  allLabel: string;
}) {
  return (
    <div data-testid={testId} className="flex flex-col gap-1 rounded-2xl border border-ink-600 bg-ink-900/60 p-2">
      <h3 className="flex items-center gap-2 px-2 pt-1 text-meta font-medium text-text-muted">
        {icon}
        {heading}
      </h3>
      <ul className="flex flex-col">
        {rows.map((row) => (
          <li key={row.key}>
            <Link href={row.href as "/dashboard"} prefetch={false} className={ROW} data-testid={`${testId}-row`}>
              {/* The person's own words (a project or need title): shown as
                  written, truncated, never translated or interpreted. */}
              <span className="min-w-0 flex-1 truncate">{row.label}</span>
              <NavLinkPending />
              <ChevronRight {...iconControl("flex-none text-text-muted")} aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      <Link
        href={allHref as "/dashboard"}
        prefetch={false}
        data-testid={`${testId}-all`}
        className={`${ROW} text-text-secondary`}
      >
        <span className="flex-1">{allLabel}</span>
        <NavLinkPending />
      </Link>
    </div>
  );
}
