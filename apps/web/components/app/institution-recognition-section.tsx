import { getLocale, getTranslations } from "next-intl/server";

import { Card } from "@/components/ui/Card";
import { PageTitle } from "@/components/app/premium/page-title";
import { Link } from "@/lib/i18n/navigation";
import { learnerInviteHref } from "@/lib/navigation/work-areas";
import { readInstitutionPrograms } from "@/lib/education/programs";
import { readRecognitionEvidence } from "@/lib/education/recognition-evidence";
import { readRequirementCatalogue } from "@/lib/education/recognition-requirements";
import { REQUIREMENT_READ_LIMIT } from "@/lib/education/recognition-requirements-model";

import { RecordRecognitionForm, type RecognitionFormLabels } from "./institution-recognition-form";

/**
 * SKL-9 — the assessor's door, beside (never inside) the programmes section:
 * a recognition is a formal act and stays a separate thing from the cohort
 * grammar. Learners are the same eligible set the cohort assign form offers
 * (an active `student` relationship + the invitation label the institution
 * typed itself), so no learner data is read. The form says up front that the
 * register is not released yet; nothing here pretends a recognition was saved.
 */
export async function InstitutionRecognitionSection({ organizationId }: { readonly organizationId: string }) {
  const t = await getTranslations("roleDashboards.company.programs.recognition");
  const tLearning = await getTranslations("learning");
  const read = await readInstitutionPrograms(organizationId);
  if (read.status !== "ok" || read.assignable.length === 0) {
    const programs = await getTranslations("roleDashboards.company.programs");
    return <Card compact>
      <PageTitle>{t("title")}</PageTitle>
      <p className="text-sm text-text-secondary">{programs(read.status === "ok" ? "noLearnersYet" : "unavailable")}</p>
      {read.status === "ok" && <Link href={learnerInviteHref(organizationId) as "/dashboard/network"} className="inline-flex min-h-11 items-center text-brand-blue">
        {programs("inviteLearners")}
      </Link>}
    </Card>;
  }
  // The entries the assessor may cite, read under the institution's own RLS.
  // `null` = could not be read (never shown as "none yet", SEP-7).
  // The requirement is picked from the existing registries (document types,
  // skills, professions) by name — never a hand-typed slug.
  const [evidenceRead, requirementRead] = await Promise.all([
    readRecognitionEvidence(organizationId),
    readRequirementCatalogue(await getLocale()),
  ]);
  const evidence = evidenceRead.status === "ok" ? evidenceRead.bySubject : null;

  const labels: RecognitionFormLabels = {
    title: t("title"),
    hint: t("hint"),
    subject: t("subject"),
    chooseSubject: t("chooseSubject"),
    kind: t("kind"),
    kindDocument: t("kindDocument"),
    kindSkill: t("kindSkill"),
    kindProfession: t("kindProfession"),
    key: t("key"),
    keySearch: t("keySearch"),
    keyChoose: t("keyChoose"),
    keyNoMatch: t("keyNoMatch"),
    keyCatalogueUnavailable: t("keyCatalogueUnavailable"),
    keyManual: t("keyManual"),
    keyUseList: t("keyUseList"),
    keyManualHint: t("keyManualHint"),
    keyListCapped: t("keyListCapped", { count: REQUIREMENT_READ_LIMIT }),
    country: t("country"),
    evidence: t("evidence"),
    evidenceHint: t("evidenceHint"),
    evidenceChooseLearner: t("evidenceChooseLearner"),
    evidenceNone: t("evidenceNone"),
    evidenceReviewLink: tLearning("managerContextLink"),
    evidenceUnavailable: t("evidenceUnavailable"),
    evidenceRecorded: t("evidenceRecorded"),
    evidenceConfirmed: t("evidenceConfirmed"),
    decision: t("decision"),
    recognised: t("recognised"),
    notRecognised: t("notRecognised"),
    validFrom: t("validFrom"),
    validUntil: t("validUntil"),
    note: t("note"),
    submit: t("submit"),
    saving: t("saving"),
    ok: t("ok"),
    needsMigration: t("needsMigration"),
    forbidden: t("forbidden"),
    invalid: t("invalid"),
    error: t("error"),
  };

  return (
    <Card compact>
      <RecordRecognitionForm organizationId={organizationId} learners={read.assignable} evidence={evidence} requirements={requirementRead.catalogue} requirementsTruncated={requirementRead.truncated} labels={labels} />
    </Card>
  );
}
