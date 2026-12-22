import { getTranslations } from "next-intl/server";
import { History } from "lucide-react";

import { Card } from "@/components/ui/Card";
import { Link } from "@/lib/i18n/navigation";
import { HistoryContextBlock } from "@/components/app/history-context-block";
import { readRecordHistoryContexts } from "@/lib/organization-evidence/history-context-read";
import { PeriodMonthlyShare } from "@/components/app/period-monthly-share";
import {
  EvidenceState,
  type EvidenceStanding,
} from "@/components/app/work-world/primitives";
import { createClient } from "@/lib/supabase/server";
import { listAllEvidenceRecords } from "@/lib/organization-evidence/evidence-pagination";
import type { EvidenceRecordView } from "@/lib/organization-evidence/import-core";
import {
  formatHoursAsStated,
  periodProvenance,
  readPeriodEvidence,
  recordWhen,
} from "@/lib/organization-evidence/period-provenance";

/**
 * WHAT THIS ORGANIZATION HAS ON RECORD ABOUT THE PERSON — imported history
 * on the company's person page (2026-09-20).
 *
 * The page read `workers`, `worker_skills` and `engagement_contexts` and
 * nothing from `organization_evidence_records`: a manager who had just
 * imported 800 h about a worker opened that worker's page and saw none of
 * it. This composes the ONE evidence read (`listEvidenceRecords`) through
 * the person's LINKED roster row — the same row the subject's own profile
 * and the work model read through — and renders it with the shared
 * evidence primitives. No second store, no new authority: RLS on
 * `organization_people` and on the records decides what a manager sees.
 *
 * Honesty: a failed read is said (`unavailable`), never rendered as "no
 * history"; no linked roster row or no record renders NOTHING — a person
 * without imported history does not get a box saying so. A period record
 * is drawn through the ONE period reading (`readPeriodEvidence`, owner rule
 * 2026-09-23): a DERIVED monthly share only for a period the source stated;
 * a span a person chose at import at month precision, labelled, with no
 * monthly figure — never as days; a day record shows its day. Every standing
 * comes through `EvidenceState`, so an import never wears verification green.
 */
/**
 * THE 50-RECORD CAP IS GONE (2026-10-07). A person with hundreds of stated
 * days was shown their newest 50 with no word that the rest existed. The read
 * pages to the end; the only bound left is a DISPLAY bound on the draw, and it
 * is disclosed (`companyPerson.shown`) — never a silent drop.
 */
const DISPLAY_LIMIT = 300;
const MAX_LINKED_PEOPLE = 20;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function db(c: unknown): any {
  return c;
}

export async function PersonImportedHistory({
  workerId = "",
  organizationPersonIds,
  records: preloaded,
  showEmpty = false,
  narrowed,
  locale,
}: {
  /** The LINKED worker whose roster rows are read (the person's own page). */
  workerId?: string;
  /** The roster rows to read DIRECTLY — the company-side card keyed on
   *  `organization_people.id`, which works for an UNLINKED person. Wins over
   *  `workerId`. RLS still decides what comes back. */
  organizationPersonIds?: readonly string[];
  /** Records the caller already read (live, paged) — skips a second read. */
  records?: { readonly list: readonly EvidenceRecordView[]; readonly truncated: boolean };
  /** Say "no history stored" instead of rendering nothing (company card). */
  showEmpty?: boolean;
  /** The caller's records are only part of the person's: which part, and the way back to all. */
  narrowed?: { readonly label: string; readonly clearLabel: string; readonly clearHref: string };
  locale: string;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const t = await getTranslations("people");
  const tPerson = await getTranslations("companyPerson");
  const tRecords = await getTranslations("evidenceImport.records");
  const tState = await getTranslations("evidenceImport.evidenceState");

  const unavailable = (
    <section id="person-history" className="flex scroll-mt-20 flex-col gap-3" data-testid="person-history">
      <h2 className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
        <History className="h-3.5 w-3.5" aria-hidden />
        {t("historyTitle")}
      </h2>
      <Card variant="error" compact>
        <p className="text-sm text-text-secondary" data-testid="person-history-unavailable">
          {t("historyUnavailable")}
        </p>
      </Card>
    </section>
  );

  const narrowedLine = narrowed ? (
    <p className="flex flex-wrap items-center gap-x-3 text-sm text-text-primary" data-testid="person-history-narrowed">
      <span className="min-w-0 break-words font-medium">{narrowed.label}</span>
      <Link
        href={narrowed.clearHref as "/dashboard"}
        className="inline-flex min-h-11 items-center text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
      >
        {narrowed.clearLabel}
      </Link>
    </p>
  ) : null;

  let records: readonly EvidenceRecordView[];
  let truncated = false;
  if (preloaded) {
    records = preloaded.list.filter((r) => !r.withdrawn);
    truncated = preloaded.truncated;
  } else {
    let personIds: readonly string[] = organizationPersonIds ?? [];
    if (!organizationPersonIds) {
      // The LINKED roster rows for this worker — identity by consent, never by
      // a matching name. RLS: the viewer's own organizations' rows only.
      const people = await db(supabase)
        .from("organization_people")
        .select("id")
        .eq("linked_worker_id", workerId)
        .eq("link_state", "linked")
        // Identity by the PERSON's own confirmation, never a manager-made link.
        .eq("link_method", "worker_confirmed")
        .limit(MAX_LINKED_PEOPLE);
      if (people.error) {
        // A store that is not provisioned here is an honest nothing, not a failure.
        if (people.error.code === "42P01" || people.error.code === "PGRST205") return null;
        console.error("[people] roster-link read failed:", people.error.code);
        return unavailable;
      }
      personIds = ((people.data ?? []) as { id: string }[]).map((p) => p.id);
      if (personIds.length === 0) return null;
    }

    const res = await listAllEvidenceRecords(
      { supabase, userId: user.id, locale },
      { organizationPersonIds: personIds },
    );
    if (res.kind === "needs-migration") return null;
    if (res.kind !== "ok") return unavailable;
    records = res.records.filter((r) => !r.withdrawn);
    truncated = res.truncated;
  }
  if (records.length === 0) {
    if (!showEmpty) return null;
    return (
      <section id="person-history" className="flex scroll-mt-20 flex-col gap-3" data-testid="person-history" data-count={0}>
        <h2 className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
          <History className="h-3.5 w-3.5" aria-hidden />
          {t("historyTitle")} · 0
        </h2>
        {narrowedLine}
        <Card variant="empty" compact>
          <p className="text-sm text-text-secondary" data-testid="person-history-empty">
            {tPerson("empty")}
          </p>
        </Card>
      </section>
    );
  }
  const total = records.length;
  const shown = records.slice(0, DISPLAY_LIMIT);
  // The work behind each record, through the ONE context reading. Names are
  // looked up under the viewer's RLS; what does not resolve is not shown.
  const contexts = await readRecordHistoryContexts(supabase, shown);

  return (
    <section id="person-history" className="flex scroll-mt-20 flex-col gap-3" data-testid="person-history" data-count={total}>
      <h2 className="inline-flex items-center gap-2 font-mono text-meta uppercase tracking-label text-text-muted">
        <History className="h-3.5 w-3.5" aria-hidden />
        {t("historyTitle")} · {total}
      </h2>
      {narrowedLine}
      {shown.length < total ? (
        <p className="text-meta text-text-muted" data-testid="person-history-shown">
          {tPerson("shown", { shown: shown.length, total })}
        </p>
      ) : null}
      {truncated ? (
        <p className="text-meta text-text-muted" data-testid="person-history-truncated">
          {tPerson("truncated", { count: total })}
        </p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {shown.map((rec) => {
          // The ONE period reading (owner rule 2026-09-23): a monthly share
          // only for a period the SOURCE stated; a span a person chose at
          // import is shown at month precision, labelled, with no figure.
          const reading = rec.activityDate
            ? null
            : readPeriodEvidence({
                hours: rec.hours,
                periodStart: rec.periodStart,
                periodEnd: rec.periodEnd,
                derived: rec.derived,
                factFields: rec.factFields,
                sourceText: rec.text,
              });
          const standing = (
            rec.attestation
              ? rec.attestation.self
                ? "SELF_ATTESTED"
                : "ORGANIZATION_ATTESTED"
              : rec.state
          ) as EvidenceStanding;
          const when = recordWhen(rec, locale);
          const provenance = periodProvenance(rec);
          return (
            <li key={rec.id} data-testid="person-history-record" data-state={standing}>
              <Card compact className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {rec.contextLabel ? (
                    <span className="text-sm font-medium text-text-primary">{rec.contextLabel}</span>
                  ) : null}
                  {when ? (
                    <span
                      className="font-mono text-meta text-text-muted"
                      data-testid="person-history-when"
                      data-provenance={provenance}
                    >
                      {when}
                    </span>
                  ) : null}
                  {rec.activityDate === null && provenance !== "source" ? (
                    <span className="text-meta text-text-muted" data-testid="person-history-period-derived">
                      {provenance === "human_choice"
                        ? tRecords("periodDerivedHuman")
                        : tRecords("periodDerived")}
                    </span>
                  ) : null}
                  {rec.hours !== null && !reading ? (
                    <span className="font-mono text-meta text-text-secondary">{formatHoursAsStated(rec.hours)} h</span>
                  ) : null}
                  <EvidenceState
                    state={standing}
                    label={
                      rec.attestation
                        ? rec.attestation.self
                          ? tRecords("selfAttested")
                          : tRecords("attested")
                        : tState(rec.state as never)
                    }
                  />
                </div>
                {rec.text ? <p className="text-sm text-text-secondary">{rec.text}</p> : null}
                <HistoryContextBlock context={contexts.get(rec.id)} />
                {/* A period record: one figure over a span — never spread onto
                    days, and onto months only when the SOURCE stated the
                    period. The same renderer every period surface uses. */}
                {reading ? (
                  <PeriodMonthlyShare
                    hours={rec.hours}
                    periodStart={rec.periodStart}
                    periodEnd={rec.periodEnd}
                    derived={rec.derived}
                    factFields={rec.factFields}
                    sourceText={rec.text}
                    labels={{
                      monthlyShare: tRecords("monthlyShare"),
                      noMonthlyFigure: tRecords("noMonthlyFigure"),
                      provenance: null,
                      sourceStates: (words) => tRecords("sourceStates", { words }),
                      sourceDiffers: tRecords("sourceDiffers"),
                    }}
                  />
                ) : null}
                <p className="font-mono text-meta uppercase tracking-label text-text-muted">
                  {tRecords("notIndependentlyVerified")}
                </p>
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
