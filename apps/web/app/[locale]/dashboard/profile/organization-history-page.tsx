import { getTranslations } from "next-intl/server";
import { OrganizationEvidenceSection } from "@/components/app/organization-evidence-section";
import { Link } from "@/lib/i18n/navigation";
import type { DomainCaller } from "@/lib/domain/caller";
import { listMyOrganizationEvidence } from "@/lib/organization-evidence/import-core";
import { subjectHistoryHref, type SubjectHistoryPosition } from "@/lib/organization-evidence/subject-history-page";

export async function OrganizationHistoryPage({ caller, after }: { caller: DomainCaller; after: SubjectHistoryPosition }) {
  const [history, t, page, skills] = await Promise.all([
    listMyOrganizationEvidence(caller, { page: { after } }),
    getTranslations("evidenceImport.mine"),
    getTranslations("publicServices"),
    getTranslations("skills"),
  ]);
  return (
    <section id="organization-history" className="flex flex-col gap-4" aria-labelledby="history-page-title">
      <h1 id="history-page-title" className="font-display text-xl font-bold">{t("title")}</h1>
      <Link href="/dashboard/profile#organization-history" prefetch={false} className="ui-link min-h-11 self-start">{page("page", { page: 1 })}</Link>
      {history.kind !== "ok" ? (
        <p role="status">{history.kind === "needs-migration" ? t("notEnabled") : skills("profileReadUnavailable")}</p>
      ) : (
        <>
          {history.records.length > 0 ? (
            <OrganizationEvidenceSection records={history.records} organizationNames={history.organizationNames}
              contexts={history.contexts} needsMigration={false} showTitle={false} />
          ) : history.nextPage ? null : <p>{t("summaryRecords", { count: 0 })}</p>}
          {history.nextPage ? (
            <Link href={subjectHistoryHref(history.nextPage)} prefetch={false} className="ui-link min-h-11 self-start">
              {page("next")} →
            </Link>
          ) : null}
        </>
      )}
    </section>
  );
}
