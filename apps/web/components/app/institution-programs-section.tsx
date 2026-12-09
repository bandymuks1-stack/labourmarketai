import { getLocale, getTranslations } from "next-intl/server";
import { BookOpen } from "lucide-react";

import { PlaceTimeStamp } from "@/components/app/work-world/primitives";
import { learnerInviteHref } from "@/lib/navigation/work-areas";
import { Card } from "@/components/ui/Card";
import { SectionHead } from "@/components/app/premium/section-head";
import { Link } from "@/lib/i18n/navigation";
import {
  cohortJoinRequestsAnchorId,
  programActiveMemberIds,
  programsWithPendingRequests,
  readInstitutionPrograms,
} from "@/lib/education/programs";
import { PROFESSION_SLUGS } from "@/lib/taxonomy/profession-skills";
import { EDUCATION_TYPE_SLUGS } from "@/lib/worker/worker-education-model";
import { MissingCohortNote, TargetedCohortNote } from "@/components/app/cohort-anchor-notes";

import {
  AssignLearnerForm,
  DecideJoinRequest,
  EditProgramForm,
  JoinRequestsToggle,
  CreateCohortForm,
  CreateProgramForm,
  RemoveMemberButton,
  type ProgramFormLabels,
} from "./institution-program-forms";

/**
 * Institution programmes & cohorts (Track C slice 2, RED batch B). The
 * institution → programme (pointed at a labour-market direction) → cohort →
 * learner chain, with REAL demand per programme from the public vacancy pool.
 * Learners are assigned from the institution's own accepted invitations —
 * names it typed itself; no learner data is read (least-privilege ruling).
 * Until the batch is applied the section says so and offers nothing fake.
 */
export async function InstitutionProgramsSection({
  organizationId,
  pendingOnly = false,
}: {
  readonly organizationId: string;
  /** `?pending=1` (the brief's door when requests wait in several groups): only the groups holding them. */
  readonly pendingOnly?: boolean;
}) {
  const locale = await getLocale();
  const t = await getTranslations("roleDashboards.company.programs");
  const tProf = await getTranslations("professions");
  const tEdu = await getTranslations("cvSections.educationTypes");
  const tRoot = await getTranslations();
  const read = await readInstitutionPrograms(organizationId);
  const shown = read.status === "ok" ? (pendingOnly ? programsWithPendingRequests(read.programs) : read.programs) : [];

  const labels: ProgramFormLabels = {
    programName: t("form.programName"),
    targetProfession: t("form.targetProfession"),
    noProfession: t("form.noProfession"),
    educationType: t("form.educationType"),
    noType: t("form.noType"),
    description: t("form.description"),
    createProgram: t("form.createProgram"),
    editProgram: t("form.editProgram"),
    saveProgram: t("form.saveProgram"),
    setDirectionHint: t("form.setDirectionHint"),
    cohortName: t("form.cohortName"),
    startsOn: t("form.startsOn"),
    endsOn: t("form.endsOn"),
    createCohort: t("form.createCohort"),
    assignLearner: t("form.assignLearner"),
    chooseLearner: t("form.chooseLearner"),
    assign: t("form.assign"),
    remove: t("form.remove"),
    openRequests: t("form.openRequests"),
    closeRequests: t("form.closeRequests"),
    requestsOpenHint: t("form.requestsOpenHint"),
    accept: t("form.accept"),
    acceptConfirm: t("form.acceptConfirm"),
    cancel: t("form.cancelDecision"),
    decline: t("form.decline"),
    saving: t("form.saving"),
    saved: t("form.saved"),
    forbidden: t("form.forbidden"),
    invalid: t("form.invalid"),
    error: t("form.error"),
  };
  const professions = PROFESSION_SLUGS.map((slug) => ({
    slug,
    label: tProf.has(slug as never) ? tProf(slug as never) : slug.replace(/-/g, " "),
  })).sort((a, b) => a.label.localeCompare(b.label));
  const educationTypes = EDUCATION_TYPE_SLUGS.map((slug) => ({ slug, label: tEdu(slug) }));
  const profLabel = (slug: string | null) =>
    slug ? (tProf.has(slug as never) ? tProf(slug as never) : slug.replace(/-/g, " ")) : null;

  return (
    <Card compact>
      <section className="flex flex-col gap-4" data-testid="institution-programs" aria-labelledby="institution-programs-title">
        <SectionHead as="h1" id="institution-programs-title" icon={BookOpen} title={t("title")} />

        {read.status === "unavailable" ? (
          <p className="text-sm leading-relaxed text-text-muted" data-testid="institution-programs-unavailable">{t("unavailable")}</p>
        ) : (
          <>
            {/* A link to one group (the brief's door) that this view no longer
                shows, because the group or its programme was archived since. */}
            {/* Past the read's bound a group may exist unshown: not "no longer available". */}
            {read.listMayBeIncomplete ? null : (
              <MissingCohortNote
                renderedAnchorIds={shown.flatMap((p) => p.cohorts.map((c) => cohortJoinRequestsAnchorId(c.id)))}
                text={t("groupUnavailable")}
              />
            )}
            {(() => {
              // Adoption nudge: learners already accepted (and eligible) who sit
              // in no cohort while a cohort is still empty. Derived from the
              // same read as the assign dropdown - no extra query.
              const inACohort = new Set(
                read.programs.flatMap((p) =>
                  p.cohorts.flatMap((c) => c.members.filter((m) => m.status === "active").map((m) => m.profileId)),
                ),
              );
              const waiting = read.assignable.filter((l) => !inACohort.has(l.profileId)).length;
              const hasEmptyCohort = read.programs.some((p) =>
                p.cohorts.some((c) => c.members.every((m) => m.status !== "active")),
              );
              return read.membersVisible && waiting > 0 && hasEmptyCohort ? (
                <p className="text-sm leading-relaxed text-state-warning" data-testid="institution-learners-not-in-cohort">
                  {t("unassignedLearners", { count: waiting })}
                </p>
              ) : null;
            })()}
            {read.programs.length === 0 ? (
              <p className="text-sm leading-relaxed text-text-muted" data-testid="institution-programs-empty">{t("empty")}</p>
            ) : pendingOnly && !read.membersVisible ? (
              // `?pending=1` for someone who cannot read the queue (not the
              // institution's own decider): the existing access state, never
              // "nothing is waiting" — the requests are not known (decision 0022).
              <p className="text-sm leading-relaxed text-text-muted" data-testid="institution-programs-pending-not-for-role">{t("membersNotForRole")}</p>
            ) : shown.length === 0 && read.listMayBeIncomplete ? (
              // The read stopped at its bound: a request may wait in a group past it.
              <p className="text-sm leading-relaxed text-text-muted" data-testid="institution-programs-pending-incomplete">
                {tRoot("evidenceMedia.import.truncated")}
              </p>
            ) : shown.length === 0 ? (
              // `?pending=1` once every request was answered: said, not widened into the whole list.
              <p className="text-sm leading-relaxed text-text-muted" data-testid="institution-programs-no-pending">{t("noPendingRequests")}</p>
            ) : (
              <>
              {pendingOnly && read.listMayBeIncomplete ? (
                // Some requests are listed, but the read stopped at its bound: more may wait past it.
                <p className="text-sm leading-relaxed text-text-muted" data-testid="institution-programs-pending-incomplete">
                  {tRoot("evidenceMedia.import.truncated")}
                </p>
              ) : null}
              <ul
                className="flex flex-col gap-4"
                data-testid="institution-programs-list"
                data-pending-only={pendingOnly ? "true" : undefined}
              >
                {shown.map((p) => {
                  // From the WHOLE programme, before the pending filter narrowed its groups.
                  const memberIds = programActiveMemberIds(read.programs.find((full) => full.id === p.id) ?? p);
                  return (
                    <li key={p.id} className="flex flex-col gap-3 rounded-md border border-ink-600 p-3" data-testid={`program-${p.id}`}>
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="flex flex-col">
                          <span className="font-display text-sm font-semibold text-text-primary">{p.name}</span>
                          <span className="text-xs text-text-secondary">
                            {profLabel(p.targetProfessionSlug) ?? t("noDirection")}
                            {p.educationTypeSlug ? ` · ${tEdu(p.educationTypeSlug as never)}` : ""}
                          </span>
                        </div>
                        {p.targetProfessionSlug ? (
                          <span
                            className="rounded-full border border-brand-blue/40 bg-brand-blue/10 px-2.5 py-1 text-xs text-text-primary"
                            data-testid={`program-demand-${p.id}`}
                          >
                            {p.demandCount === null ? t("demandUnknown") : t("demand", { count: p.demandCount })}
                          </span>
                        ) : null}
                      </div>

                      {/* Correcting a programme was impossible before this: the
                          table had one writer and no update path, so a target
                          profession skipped at creation could never be added —
                          and that field is what turns the demand count on. */}
                      <EditProgramForm
                        program={{
                          id: p.id,
                          name: p.name,
                          targetProfessionSlug: p.targetProfessionSlug,
                          educationTypeSlug: p.educationTypeSlug,
                          description: p.description,
                        }}
                        professions={professions}
                        educationTypes={educationTypes}
                        labels={labels}
                      />

                      {p.cohorts.length > 0 ? (
                        <ul className="flex flex-col gap-2">
                          {p.cohorts.map((c) => (
                            <li
                              key={c.id}
                              className="flex flex-col gap-2 rounded-md bg-ink-800/60 p-2"
                              data-testid={`cohort-${c.id}`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="text-text-primary">{c.name}</span>
                                <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                                  {read.membersVisible ? t("members", { count: c.members.filter((m) => m.status === "active").length }) : null}
                                  {/* The cohort's time span as a mono stamp
                                      (work-world grammar) — the dates the
                                      institution recorded, nothing derived. */}
                                  {c.startsOn ? (
                                    <>
                                      {" · "}
                                      <PlaceTimeStamp>
                                        {c.startsOn}
                                        {c.endsOn ? ` → ${c.endsOn}` : ""}
                                      </PlaceTimeStamp>
                                    </>
                                  ) : null}
                                </span>
                              </div>
                              {!read.membersVisible ? (
                                // J-12: an external manager reads the group, not its
                                // membership — unknown, never "0 members".
                                <p className="text-xs text-text-muted" data-testid={`cohort-members-not-for-role-${c.id}`}>
                                  {t("membersNotForRole")}
                                </p>
                              ) : null}
                              {c.members.filter((m) => m.status === "active").length > 0 ? (
                                <ul className="flex flex-wrap gap-1.5">
                                  {c.members
                                    .filter((m) => m.status === "active")
                                    .map((m) => (
                                      <li key={m.profileId} className="inline-flex items-center gap-1.5 rounded-full border border-ink-500 bg-ink-800 px-2 py-0.5 text-xs text-text-primary">
                                        {m.label}
                                        <RemoveMemberButton
                                          cohortId={c.id}
                                          profileId={m.profileId}
                                          removeName={t("form.removeMember", { name: m.label })}
                                          removeQuestion={t("form.removeMemberQuestion", { name: m.label })}
                                          labels={labels}
                                        />
                                      </li>
                                    ))}
                                </ul>
                              ) : null}
                              {/* J-12: learners' own requests to join, decided here by
                                  the institution's authorised person. The learner
                                  is named only by what they typed on the request. */}
                              {/* The brief's door lands HERE, on the group's request
                                  list, not on its header: on a phone a long roster
                                  above would hide the queue. Rendered even when
                                  nothing waits, so a link followed after the last
                                  answer still lands on this group. */}
                              <div id={cohortJoinRequestsAnchorId(c.id)} className="scroll-mt-20" data-testid={`cohort-join-requests-anchor-${c.id}`}>
                              {c.requests.length > 0 ? (
                                <ul className="flex flex-col gap-1.5" data-testid={`cohort-join-requests-${c.id}`}>
                                  {c.requests.map((r) => (
                                    <li
                                      key={r.profileId}
                                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-ink-600 px-2 py-1.5 text-xs"
                                      data-testid={`cohort-join-request-${c.id}-${r.profileId}`}
                                    >
                                      <span className="flex flex-col">
                                        <span className="text-text-primary">{t("requestFrom", { name: r.label })}</span>
                                        <span className="text-meta text-text-muted" data-testid={`cohort-join-request-unverified-${c.id}-${r.profileId}`}>
                                          {t("requestUnverified")}
                                        </span>
                                        {r.note ? <span className="text-text-secondary">{r.note}</span> : null}
                                      </span>
                                      <DecideJoinRequest cohortId={c.id} profileId={r.profileId} labels={labels} />
                                    </li>
                                  ))}
                                </ul>
                              ) : read.membersVisible ? (
                                // Only on the group a saved link named, after its last
                                // request was answered; every other empty group stays
                                // silent (decision 0032).
                                <TargetedCohortNote
                                  anchorId={cohortJoinRequestsAnchorId(c.id)}
                                  text={t("noPendingRequests")}
                                  testId={`cohort-join-requests-none-${c.id}`}
                                />
                              ) : null}
                              {c.requestsMayBeIncomplete ? (
                                // The list reached the server's row cap: more may wait.
                                <p className="text-meta text-text-muted" data-testid={`cohort-join-requests-incomplete-${c.id}`}>
                                  {tRoot("evidenceMedia.import.truncated")}
                                </p>
                              ) : null}
                              </div>
                              {read.membersVisible && c.joinRequestsOpen !== null ? (
                                <JoinRequestsToggle cohortId={c.id} open={c.joinRequestsOpen} labels={labels} />
                              ) : null}
                              {read.membersVisible ? (
                                <AssignLearnerForm
                                  cohortId={c.id}
                                  learners={read.assignable.filter((l) => !c.members.some((m) => m.profileId === l.profileId && m.status === "active"))}
                                  labels={labels}
                                />
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      <CreateCohortForm programId={p.id} labels={labels} />
                      {read.membersVisible && memberIds.size === 0 && read.assignable.length === 0 ? (
                        <p className="text-meta text-text-muted">
                          {t("noLearnersYet")}{" "}
                          <Link
                            href={learnerInviteHref(organizationId) as "/dashboard/network"}
                            className="text-brand-blue hover:underline"
                            data-testid="program-invite-learners"
                          >
                            {t("inviteLearners")} →
                          </Link>
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              </>
            )}
            {read.programs.length > 0 ? (
              <p className="text-xs leading-relaxed text-text-secondary">
                {/* CSV route handler — a file download, not a page (the
                    reports-page precedent: plain anchor with locale). The
                    link exists only with a programme to report on; an export
                    of nothing is a file that reads as "no programmes". */}
                <a
                  href={`/${locale}/dashboard/company/institution-report/export?org=${organizationId}`}
                  className="inline-flex min-h-11 items-center text-brand-blue hover:underline"
                  data-testid="institution-report-export"
                >
                  {t("exportReport")} →
                </a>
                <span className="ml-2 text-text-muted">{t("exportReportHint")}</span>
              </p>
            ) : null}
            {/* First session: with no programme yet the create form is the
                only door, so it starts open instead of hiding behind a
                collapsed disclosure. */}
            <details className="rounded-md border border-ink-600 p-3" open={read.programs.length === 0}>
              <summary className="min-h-11 cursor-pointer content-center text-xs font-semibold text-text-primary">{t("addProgram")}</summary>
              <div className="mt-3">
                <CreateProgramForm organizationId={organizationId} professions={professions} educationTypes={educationTypes} labels={labels} />
              </div>
            </details>
          </>
        )}
      </section>
    </Card>
  );
}
