import { getTranslations } from "next-intl/server";
import { HomeRetry } from "@/components/app/home/home-retry";
import { RosterLinkOffers, RosterLinkWithdrawals } from "@/components/app/organization-evidence-section";
import { PageTitle } from "@/components/app/premium/page-title";
import { Notice } from "@/components/ui/Notice";
import type { DomainCaller } from "@/lib/domain/caller";
import { listSubjectRosterLinks } from "@/lib/organization-evidence/import-core";

export async function RosterHistoryNotice({ caller, offerId, offersTitle, linksTitle }: {
  caller: DomainCaller;
  offerId: string;
  offersTitle: string;
  linksTitle: string;
}) {
  const roster = await listSubjectRosterLinks(caller, offerId);
  const link = roster.kind === "ok" ? roster.links[0] : null;
  if (link?.linkState === "link_proposed" || link?.linkState === "linked") {
    const proposed = link.linkState === "link_proposed";
    return (
      <section className="flex flex-col gap-4" data-testid="roster-link-notice">
        <PageTitle>{proposed ? offersTitle : linksTitle}</PageTitle>
        {proposed ? <RosterLinkOffers offers={[link]} /> : <RosterLinkWithdrawals links={[link]} />}
      </section>
    );
  }
  const notices = await getTranslations("auth.notifications");
  if (roster.kind !== "ok") {
    const retry = await getTranslations("homeRegions");
    return (
      <Notice tone="warning" title={<h1>{offersTitle}</h1>}
        action={<HomeRetry label={retry("retry")} pendingLabel={retry("retrying")} testid="roster-link-notice-retry" />}>
        {notices("recordReadFailed")}
      </Notice>
    );
  }
  const support = await getTranslations("communication.launcher");
  return (
    <Notice title={<h1>{offersTitle}</h1>}
      destination={{ href: "/dashboard/communication?support=access", label: support("openLabel") }}>
      {notices("recordUnavailable")}
    </Notice>
  );
}
