import { getTranslations } from "next-intl/server";
import { Users } from "lucide-react";

import { Card } from "@/components/ui/Card";
import { Explain } from "@/components/app/premium/grammar";
import { SectionHead } from "@/components/app/premium/section-head";
import { PersonPresence } from "@/components/app/work-world/primitives";
import { Link } from "@/lib/i18n/navigation";
import { learnerInviteHref } from "@/lib/navigation/work-areas";
import { readInstitutionLearners } from "@/lib/education/institution-learners";
import { OUTCOMES_K_ANONYMITY_FLOOR, readInstitutionLearnerOutcomes } from "@/lib/education/institution-outcomes";

/**
 * Institution learners — participation state for an education institution
 * (Track C slice 1, FIRST REAL ECOSYSTEM USE 2026-09-03). Server component;
 * renders on the company workspace ONLY for organisations that declared the
 * `training_provider` capability.
 *
 * Shows exactly what the institution may see (least-privilege ruling
 * 2026-08-27): how many learners are connected, and the student invitations
 * it sent with their state — the names/e-mails it typed itself. Never a
 * learner's journal, skills or profile. Honest degradation: an unavailable
 * read says so instead of showing "no learners".
 */
export async function InstitutionLearnersSection({
  organizationId,
}: {
  readonly organizationId: string;
}) {
  const t = await getTranslations("roleDashboards.company.learners");
  const tDisclosure = await getTranslations("common.disclosure");
  const [read, outcomes] = await Promise.all([
    readInstitutionLearners(organizationId),
    readInstitutionLearnerOutcomes(organizationId),
  ]);

  return (
    <Card compact>
    <section
      className="flex flex-col gap-3"
      data-testid="institution-learners"
      aria-labelledby="institution-learners-title"
    >
      <SectionHead as="h1" id="institution-learners-title" icon={Users} title={t("title")} />

      {read.status === "unavailable" ? (
        <p className="text-sm leading-relaxed text-text-muted" data-testid="institution-learners-unavailable">
          {t("unavailable")}
        </p>
      ) : (
        <>
          <ul className="flex flex-wrap gap-2 text-xs" data-testid="institution-learners-counts">
            <li className="rounded-full border border-state-success/40 bg-state-success/10 px-2.5 py-1 text-text-primary">
              {t("connected", { count: read.connectedCount })}
            </li>
            <li className="rounded-full border border-ink-500 bg-ink-800 px-2.5 py-1 text-text-secondary">
              {t("pending", { count: read.counts.pending })}
            </li>
            {read.counts.declined + read.counts.expired + read.counts.revoked > 0 ? (
              <li className="rounded-full border border-ink-500 bg-ink-800 px-2.5 py-1 text-text-muted">
                {t("declined", {
                  count: read.counts.declined + read.counts.expired + read.counts.revoked,
                })}
              </li>
            ) : null}
          </ul>

          {/* OUTCOMES — a report from real state (owner contract §19), through
              the ONE aggregate function. Counts only; below the k-anonymity
              floor the function suppresses them and the section SAYS so —
              never zeros pretending to be an answer. Unavailable stays
              silent here: the participation read above already carries the
              honest unavailable line for the section. */}
          {outcomes.status === "ok" ? (
            <div className="flex flex-col gap-1" data-testid="institution-learner-outcomes">
              <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">{t("outcomesTitle")}</h3>
              {outcomes.outcomes.suppressed ? (
                <p className="text-sm leading-relaxed text-text-muted" data-testid="institution-learner-outcomes-suppressed">
                  {t("outcomesSuppressed", { count: outcomes.outcomes.learnersConnected, floor: OUTCOMES_K_ANONYMITY_FLOOR })}
                </p>
              ) : (
                <ul className="flex flex-wrap gap-2 text-xs" data-testid="institution-learner-outcomes-counts">
                  <li className="rounded-full border border-ink-500 bg-ink-800 px-2.5 py-1 text-text-secondary">
                    {t("outcomesActive", { count: outcomes.outcomes.activeLast30d ?? 0 })}
                  </li>
                  <li className="rounded-full border border-ink-500 bg-ink-800 px-2.5 py-1 text-text-secondary">
                    {t("outcomesInterest", { count: outcomes.outcomes.withInterestSignals ?? 0 })}
                  </li>
                  <li className="rounded-full border border-ink-500 bg-ink-800 px-2.5 py-1 text-text-secondary">
                    {t("outcomesBookings", { count: outcomes.outcomes.withAcceptedBookings ?? 0 })}
                  </li>
                  <li className="rounded-full border border-state-success/40 bg-state-success/10 px-2.5 py-1 text-text-primary">
                    {t("outcomesEngagements", { count: outcomes.outcomes.withActiveEngagements ?? 0 })}
                  </li>
                </ul>
              )}
            </div>
          ) : null}

          {read.invitations.length === 0 ? (
            <p className="text-sm leading-relaxed text-text-muted" data-testid="institution-learners-empty">
              {t("none")}
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-ink-600" data-testid="institution-learners-list">
              {read.invitations.slice(0, 50).map((row) => (
                <li
                  key={row.id}
                  className="flex items-center justify-between gap-3 py-2 text-xs"
                  data-testid={`institution-learner-${row.status}`}
                >
                  {/* A learner invitation is a PRESENCE (work-world grammar)
                      built ONLY from what the institution typed itself — the
                      name it entered, the e-mail beneath it — never from the
                      learner's profile (least-privilege ruling 2026-08-27). */}
                  {/* min-w-0: a long e-mail used to push the status past the
                      phone's right edge (owner phone report 2026-11-20). */}
                  <div className="min-w-0 flex-1">
                    <PersonPresence
                      name={row.invitedName ?? row.invitedEmail}
                      role={row.invitedName ? row.invitedEmail : null}
                      size={28}
                    />
                  </div>
                  <span className="shrink-0 font-mono text-meta text-text-muted">
                    {t(
                      row.status === "accepted"
                        ? "statusAccepted"
                        : row.status === "pending"
                          ? "statusPending"
                          : row.status === "declined"
                            ? "statusDeclined"
                            : row.status === "revoked"
                              ? "statusRevoked"
                              : "statusExpired",
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {/* The learners view's own next step (newcomer walk 2026-12-13): the
          page's invite button stands only on the education menu, so this view
          (and its "no students invited yet" state) ended without a way on.
          The SAME deep link into the ONE invitation panel. */}
      <Link
        href={learnerInviteHref(organizationId) as "/dashboard/network"}
        className="inline-flex min-h-11 w-fit items-center text-sm font-semibold text-brand-blue hover:underline"
        data-testid="institution-learners-view-invite"
      >
        {t("invite")} →
      </Link>

      <Explain summary={tDisclosure("details")}>
        <p>{t("subtitle")}</p>
      </Explain>
    </section>
    </Card>
  );
}
