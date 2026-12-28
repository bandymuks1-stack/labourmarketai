"use client";

import { useActionState, useContext, useEffect, useId, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { useDisplayedWorkspaceId } from "@/components/app/workspace/displayed-workspace-field";
import { useLocale, useTranslations } from "next-intl";
import { MessageSquare } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { handOffTeamOfferAction, respondToTeamOfferAction } from "@/lib/company/team-offer-actions";
import { openTeamOfferConversationAction } from "@/lib/company/team-offer-conversation";
import { DisplayedWorkspaceField } from "@/components/app/workspace/displayed-workspace-field";
import { TeamOfferTerms } from "@/components/app/team-offer-terms";
import { KeptOfferAnswersContext, OfferAnswerStatus, UNANSWERED, useOfferAnswerWords, type LeftOffer } from "@/components/app/offer-answers-kept";
import { AssignedProjectLink } from "@/components/app/assigned-project-link";
import { OfferProgressPanel } from "@/components/app/offer-progress-panel";
import { OfferCandidatesPanel } from "@/components/app/offer-candidates-panel";
import type { OfferMatchView, ReceivedTeamOffer, TeamOfferAnswerState, TeamOfferRefusal } from "@/lib/market/team-offer-model";

/**
 * E6 - the RECEIVING side of "a brigade offered itself against your need".
 *
 * Shows team-level facts only: size, skills, availability, and how the team fits
 * THIS need (matchTeamToNeed on the team-aggregate basis, basis named). There is
 * no member row and no way to reach one from here: members appear on a project
 * only after the team is assigned to it, through the existing team-assignment
 * resolver, exactly as for any other team.
 *
 * message -> the negotiation thread with the person who made the offer (any
 * live status: ask, clarify, settle terms). accept = agreed IN PRINCIPLE, never
 * a signed contract; then assign to one of YOUR projects. No payment and no
 * extra confirmation step: the offer is the team's authorization, the
 * agreement + assignment are yours.
 */
export function TeamOffersReceived({
  requestId,
  demandTitle,
  offers,
  projects,
  needOpen,
  needTitle = null,
  workCountry,
  linkNeed = false,
}: {
  requestId: string;
  demandTitle?: string;
  /** The need's title, prefilled as the new project's name. */
  needTitle?: string | null;
  /** The need's work country: its requirements open beside the terms. */
  workCountry: string | null;
  /** `left`: answered here and gone from the list the others are still in. */
  offers: readonly { offer: ReceivedTeamOffer; match: OfferMatchView | null; left?: LeftOffer | null }[];
  projects: readonly { id: string; title: string | null }[];
  needOpen: boolean;
  /** The title opens the need: set where the offer is shown away from it. */
  linkNeed?: boolean;
}) {
  const workspaceId = useDisplayedWorkspaceId() ?? null;
  const t = useTranslations("teamDemandOffer");
  const locale = useLocale();
  const tSkill = useTranslations("skillNames");
  const tCriterion = useTranslations("opportunities.discovery.criterion");
  const router = useRouter();
  const uid = useId();
  const [pending, startTransition] = useTransition();
  const [revisions, setRevisions] = useState<Record<string, number>>({});
  const [projectByOffer, setProjectByOffer] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<Record<string, { ok: boolean; text: string }>>({});

  const skillLabel = (slug: string) => (tSkill.has(slug) ? tSkill(slug) : slug);
  // A criterion or missing-data code is never printed raw: a code without a
  // label is left out of the sentence rather than shown to the company.
  const criterionLabels = (codes: readonly string[]) =>
    codes.filter((c) => tCriterion.has(c)).map((c) => tCriterion(c));
  const missingLabels = (missing: readonly string[], missingData: readonly string[]) => [
    ...criterionLabels(missing),
    ...missingData.filter((c) => t.has(`received.missingData.${c}`)).map((c) => t(`received.missingData.${c}`)),
  ];
  const refusalText = (s: TeamOfferRefusal) => t(`refusal.${s}`);
  const note = (offerId: string, ok: boolean, text: string) => setMsg((m) => ({ ...m, [offerId]: { ok, text } }));

  // The other side's terms version each offer has ON SCREEN, and the signal
  // that unfolds its terms box.
  const [shownVersion, setShownVersion] = useState<Record<string, number | null>>({});
  const [openTerms, setOpenTerms] = useState<Record<string, number>>({});
  const showTerms = (offerId: string) => setOpenTerms((o) => ({ ...o, [offerId]: (o[offerId] ?? 0) + 1 }));

  function assign(offerId: string) {
    const projectId = projectByOffer[offerId];
    if (!projectId) return;
    startTransition(async () => {
      const r = await handOffTeamOfferAction({ offerId, projectId, requestId });
      if (r.status === "ok") {
        note(offerId, true, t(`received.outcome.${r.outcome === "created" ? "assigned" : "already_assigned"}`));
        router.refresh();
      } else {
        note(offerId, false, refusalText(r.status));
      }
    });
  }

  return (
    <section aria-labelledby={`${uid}-title`} className="flex flex-col gap-3 rounded-lg border border-ink-600 p-4" data-testid="scouting-team-offers">
      <header className="flex flex-col gap-1">
        <h2 id={`${uid}-title`} className="font-display text-base font-semibold text-text-primary">
          {linkNeed ? (
            <Link href={keepWorkspaceParam(`/${locale}/dashboard/company/scouting?request=${requestId}`, workspaceId)} className="inline-flex min-h-11 min-w-0 items-center break-words underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan" data-testid="team-offers-need">
              {demandTitle ?? t("received.title")}
            </Link>
          ) : (
            demandTitle ?? t("received.title")
          )}
        </h2>
        <p className="text-xs leading-relaxed text-text-secondary">{t("received.subtitle")}</p>
        <p className="text-meta leading-relaxed text-text-muted">{t("received.privacy")}</p>
      </header>
      <ul className="flex flex-col gap-3">
        {offers.map(({ offer, match, left = null }) => {
          const m = msg[offer.offerId];
          // One that left was answered: its facts and its answer stay, what it
          // was waiting for does not.
          const live = !left && (offer.status === "offered" || offer.status === "accepted" || offer.status === "assigned");
          const receiver = offer.mySide === "receiver";
          const size =
            offer.deployableMin !== null || offer.deployableMax !== null
              ? t("received.deployable", { min: offer.deployableMin ?? "?", max: offer.deployableMax ?? "?" })
              : null;
          return (
            <li
              key={offer.offerId}
              className="flex flex-col gap-3 rounded-md border border-ink-600 bg-ink-800/30 p-3"
              style={left ? { minHeight: left.height } : undefined}
              data-testid={`team-offer-received-${offer.offerId}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-display text-sm font-semibold text-text-primary">{offer.teamName}</span>
                {left ? null : (
                  <span className="rounded-full border border-ink-500 bg-ink-800 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-muted">
                    {t(`status.${offer.status}`)}
                  </span>
                )}
                {offer.offerKind === "organization" ? (
                  <span className="text-xs text-text-secondary" data-testid={`team-offer-kind-org-${offer.offerId}`}>
                    {t("received.kindOrganization")}
                  </span>
                ) : null}
                {offer.offerKind === "team" ? (
                  <span className="text-xs text-text-secondary">{t("received.members", { count: offer.memberCount })}</span>
                ) : null}
                {size ? <span className="text-xs text-text-secondary">{size}</span> : null}
              </div>

              <dl className="grid gap-2 text-xs sm:grid-cols-2">
                <div className="flex flex-col gap-0.5">
                  <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                    {t("received.availability")}
                  </dt>
                  <dd className="text-text-primary">
                    {offer.availabilityStatus === "available_now"
                      ? t("received.availableNow")
                      : offer.availabilityStatus === "available_from"
                        ? t("received.availableFrom", { date: offer.availableFrom ?? "-" })
                        : offer.availabilityStatus === "not_available"
                          ? t("received.notAvailable")
                          : t("received.availabilityUnknown")}
                  </dd>
                </div>
                {offer.offerKind === "team" ? (
                  <div className="flex flex-col gap-0.5">
                    <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t("received.consent")}
                    </dt>
                    <dd className="text-text-primary">
                      {t("received.consentValue", { consented: offer.consentedMembers, total: offer.memberCount })}
                    </dd>
                  </div>
                ) : null}
                {offer.offerKind === "team" ? (
                <div className="flex flex-col gap-0.5 sm:col-span-2">
                  <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                    {t("received.skills")}
                  </dt>
                  <dd>
                    {offer.skills.length === 0 ? (
                      <span className="text-text-muted">{t("received.skillsUnknown")}</span>
                    ) : (
                      <ul className="flex flex-wrap gap-1.5">
                        {offer.skills.map((s) => (
                          <li
                            key={s.slug}
                            className="rounded-md border border-ink-600 bg-ink-800/60 px-2 py-0.5 text-meta text-text-secondary"
                          >
                            <span className="text-text-primary">{skillLabel(s.slug)}</span> -{" "}
                            {t("received.skillCount", { declared: s.declared, confirmed: s.confirmed })}
                          </li>
                        ))}
                      </ul>
                    )}
                  </dd>
                </div>
                ) : null}
                {offer.languages.length > 0 ? (
                  <div className="flex flex-col gap-0.5 sm:col-span-2">
                    <dt className="font-mono text-meta uppercase tracking-label text-text-muted">
                      {t("received.languages")}
                    </dt>
                    <dd className="text-text-primary">
                      {offer.languages
                        .map((l) => `${l.code.toUpperCase()}${l.level ? ` ${l.level}` : ""} x${l.count}`)
                        .join(" / ")}
                    </dd>
                  </div>
                ) : null}
              </dl>

              {offer.offerKind === "organization" ? null : match ? (
                <div className="flex flex-col gap-1 rounded-md border border-ink-600 bg-ink-800/40 p-2" data-testid={`team-offer-match-${offer.offerId}`}>
                  <span className="text-xs text-text-primary">
                    {t("received.fit")}: {t(`received.matchStatus.${match.status}`)}
                    {match.coveredCount !== null && match.needTotal !== null
                      ? ` - ${t("received.coverage", { covered: match.coveredCount, total: match.needTotal })}`
                      : ""}
                  </span>
                  <span className="text-meta text-text-muted">
                    {t(`received.basis.${match.basis === "member_results" ? "members" : "aggregate"}`)}
                  </span>
                  {criterionLabels(match.blockers).length > 0 ? (
                    <span className="text-meta text-state-danger">
                      {t("received.blockers", { list: criterionLabels(match.blockers).join(", ") })}
                    </span>
                  ) : null}
                  {missingLabels(match.missing, match.missingData).length > 0 ? (
                    <span className="text-meta text-text-muted">
                      {t("received.missing", { list: missingLabels(match.missing, match.missingData).join(", ") })}
                    </span>
                  ) : null}
                </div>
              ) : (
                <p className="text-meta text-text-muted">{t("received.noNeedStructure")}</p>
              )}

              {offer.note ? (
                <p className="text-xs text-text-secondary">
                  <span className="text-text-muted">
                    {offer.offerKind === "organization" ? t("received.noteCompany") : t("received.note")}:
                  </span>{" "}
                  {offer.note}
                </p>
              ) : null}

              {live && !receiver && offer.status !== "assigned" ? (
                <p className="text-sm text-text-secondary" data-testid={`team-offer-receiver-guidance-${offer.offerId}`}>
                  {t(offer.mySide === "supplier" ? "received.supplierRepresentative" : "received.sideUnavailable")}
                </p>
              ) : null}

              {live && receiver ? (
                // The negotiation thread with the person who made the offer — the
                // action re-proves this caller is the need's receiver server-side.
                <form action={openTeamOfferConversationAction}>
                  <DisplayedWorkspaceField />
                  <input type="hidden" name="offerId" value={offer.offerId} />
                  <input type="hidden" name="requestId" value={requestId} />
                  <input type="hidden" name="locale" value={locale} />
                  <button
                    type="submit"
                    data-testid={`team-offer-message-${offer.offerId}`}
                    className="inline-flex min-h-11 items-center gap-1 rounded-md border border-brand-blue/50 bg-brand-blue/10 px-3 text-xs font-semibold text-brand-blue transition-colors hover:border-brand-blue"
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden />{" "}
                    {offer.offerKind === "organization" ? t("received.messageCompany") : t("received.message")}
                  </button>
                </form>
              ) : null}

              {live ? (
                <TeamOfferTerms
                  offerId={offer.offerId}
                  offerStatus={offer.status}
                  workCountry={workCountry}
                  canAgree={receiver}
                  readOnly={!receiver}
                  openSignal={openTerms[offer.offerId] ?? 0}
                  onProgressChange={() => setRevisions((s) => ({ ...s, [offer.offerId]: (s[offer.offerId] ?? 0) + 1 }))}
                  onShown={(version) => setShownVersion((s) => ({ ...s, [offer.offerId]: version }))}
                />
              ) : null}

              <OfferAnswer
                offerId={offer.offerId}
                open={live && receiver && offer.status === "offered"}
                needOpen={needOpen}
                shownVersion={shownVersion[offer.offerId] ?? null}
                onReadTerms={() => showTerms(offer.offerId)}
                silent={Boolean(m)}
                left={left}
              />

              {live && receiver && offer.offerKind === "organization" && (offer.status === "offered" || offer.status === "accepted") ? (
                // Candidates the agency named: a pseudonym and facts; the
                // client's choice proposes a booking to the worker.
                <OfferCandidatesPanel offerId={offer.offerId} side="receiver" />
              ) : null}

              {(offer.status === "accepted" || offer.status === "assigned") && offer.offerKind === "organization" ? (
                // Project hand-off uses authority over this need and its project,
                // separately from the negotiating side that confirms the terms.
                <div className="flex flex-col gap-2">
                  {receiver && offer.status === "accepted" ? (
                    <p className="text-xs text-text-secondary" data-testid={`team-offer-org-next-${offer.offerId}`}>
                      {t("received.orgNext")}
                    </p>
                  ) : null}
                  <OfferProgressPanel offerId={offer.offerId} side="receiver" requestId={requestId} needTitle={needTitle}
                    key={`${workspaceId}:${requestId}:${offer.offerId}`} revision={revisions[offer.offerId] ?? 0}
                    expectedWorkspaceId={workspaceId ?? undefined} />
                </div>
              ) : offer.status === "accepted" ? (
                projects.length === 0 ? (
                  <p className="text-xs text-text-muted">
                    {t("received.noProjects")}{" "}
                    <Link href={`/${locale}/dashboard/projects`} className="font-semibold text-brand-blue underline-offset-2 hover:underline">
                      {t("received.createProject")}
                    </Link>
                  </p>
                ) : (
                  <div className="flex flex-col gap-2" data-testid={`team-offer-assign-${offer.offerId}`}>
                    <p className="text-xs text-text-secondary">{t("received.assignIntro")}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="sr-only" htmlFor={`${uid}-${offer.offerId}`}>
                        {t("received.projectLabel")}
                      </label>
                      <select
                        id={`${uid}-${offer.offerId}`}
                        value={projectByOffer[offer.offerId] ?? ""}
                        onChange={(e) => setProjectByOffer((p) => ({ ...p, [offer.offerId]: e.target.value }))}
                        className="min-h-11 sm:min-h-9 rounded-md border border-ink-500 bg-ink-800 px-2 py-1 text-xs text-text-primary"
                      >
                        <option value="">{t("received.projectPlaceholder")}</option>
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title ?? p.id.slice(0, 8)}
                          </option>
                        ))}
                      </select>
                      <Button
                        type="button"
                        size="sm"
                        className="min-h-11 sm:min-h-9"
                        disabled={pending || !projectByOffer[offer.offerId]}
                        onClick={() => assign(offer.offerId)}
                        data-testid={`team-offer-assign-submit-${offer.offerId}`}
                      >
                        {t("received.assign")}
                      </Button>
                    </div>
                  </div>
                )
              ) : null}

              {offer.status === "assigned" ? (
                <div className="flex flex-col gap-1">
                  <p className="text-xs text-state-success">{t("received.assignedNote")}</p>
                  {offer.assignmentId ? <AssignedProjectLink assignmentId={offer.assignmentId} /> : null}
                </div>
              ) : null}

              {m ? (
                <p className={`text-xs ${m.ok ? "text-state-success" : "text-state-danger"}`} role="status">
                  {m.text}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const neverChanges = () => () => {};

/**
 * The answer to one offer. A form, so a press made before React attaches is
 * sent by the browser itself. It carries the terms version on the screen, or
 * none; the database refuses any other. Mounted also once answered: the
 * outcome is said here.
 */
function OfferAnswer({
  offerId,
  open,
  needOpen,
  shownVersion,
  onReadTerms,
  silent,
  left,
}: {
  offerId: string;
  open: boolean;
  needOpen: boolean;
  shownVersion: number | null;
  /** Unfolds the terms the answer was refused over. */
  onReadTerms: () => void;
  /** A later step's message has replaced this one. */
  silent: boolean;
  left: LeftOffer | null;
}) {
  const t = useTranslations("teamDemandOffer");
  const words = useOfferAnswerWords();
  // Every offer answers on its own: one being sent never holds another back.
  const [given, answer, pending] = useActionState(respondToTeamOfferAction, UNANSWERED);
  // Before React attaches the browser posts the list's form instead, where an
  // answered offer leaves the list: this card is not on the page that answers.
  const kept = useContext(KeptOfferAnswersContext);
  const attached = useSyncExternalStore(neverChanges, () => true, () => false);
  const posted = kept?.posted[0].offerId === offerId ? kept.posted[0] : UNANSWERED;
  const state = given.status === "idle" ? posted : given;
  useEffect(() => {
    if (state.status === "terms_unread" || state.status === "terms_changed" || state.status === "terms_await_other_side") onReadTerms();
    // Once per answer; `onReadTerms` is per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  // A refusal asks for something that cannot be done once the offer has left.
  const refused = left?.told ? !left.told.ok : !["idle", "ok", "demand_closed"].includes(state.status);
  const last: TeamOfferAnswerState = left && refused ? { status: "offer_not_open" } : state;
  const said = silent ? null : left?.told?.ok ? left.told.text : words(last);

  return (
    <>
      {open ? (
        <form
          action={attached || !kept ? answer : kept.posted[1]}
          onSubmit={() => kept?.answering(offerId)}
          className="flex flex-wrap gap-2"
        >
          <input type="hidden" name="offerId" value={offerId} readOnly />
          <input type="hidden" name="expectedVersion" value={shownVersion ?? ""} readOnly />
          <Button
            type="submit"
            name="decision"
            value="accept"
            size="sm"
            className="min-h-11 sm:min-h-9"
            disabled={pending || !needOpen}
            data-testid={`team-offer-accept-${offerId}`}
          >
            {t("received.accept")}
          </Button>
          <Button
            type="submit"
            name="decision"
            value="decline"
            size="sm"
            variant="ghost"
            className="min-h-11 sm:min-h-9"
            disabled={pending}
            data-testid={`team-offer-decline-${offerId}`}
          >
            {t("received.decline")}
          </Button>
        </form>
      ) : null}
      <OfferAnswerStatus
        said={said}
        ok={left?.told?.ok || last.status === "ok" || last.status === "terms_unread"}
        answer={left?.told ?? state}
      />
    </>
  );
}
