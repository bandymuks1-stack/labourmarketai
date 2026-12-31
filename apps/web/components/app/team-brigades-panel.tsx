"use client";

import { useRef, useState, useTransition } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Check, Copy } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import { PersonName } from "@/components/app/identity/person-name";
import { Explain } from "@/components/app/premium/grammar";
import { Button } from "@/components/ui/Button";
import { InlineConfirm } from "@/components/ui/InlineConfirm";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import {
  createTeamAction,
  disbandTeamAction,
  inviteWorkerToTeamAction,
  setTeamMemberRoleAction,
} from "@/lib/company/team-brigade-actions";
import { endOrgMembership } from "@/lib/operations/org-membership";
import type { DisbandedTeam, TeamBrigade, TeamMemberRole } from "@/lib/company/team-brigades";
import { TeamDetailsForm } from "@/components/app/team-details-form";
import { TeamEnquiryInbox } from "@/components/app/team-enquiry-inbox";
import { TeamAssignForm } from "@/components/app/team-assign-form";
import { TeamDemandOfferForm } from "@/components/app/team-demand-offer-form";
import { useDisplayedWorkspaceId } from "@/components/app/workspace/displayed-workspace-field";

/**
 * Teams / brigades surface on the EXISTING company room (§8.3 + Trust
 * Connect Teams v1).
 *
 * - A brigade is an organizations row (organization_type='team') — no new
 *   dashboard, no parallel team system.
 * - CONSENT (gap 1): "add member" is GONE — the owner sends a canonical
 *   join_team invitation and the worker's own acceptance creates the
 *   membership. Provenance is shown honestly per member: joined by
 *   invitation vs added earlier without a recorded acceptance. Nothing is
 *   invented for pre-existing rows.
 * - DETAILS (gap 2) + ENQUIRIES (gap 3) are folded sections per team, each
 *   with an honest "prepared, not enabled" state until the owner applies the
 *   matching migration.
 * - The capability list (gap 4, beside availability) shows HONEST counts
 *   derived from members' existing worker_skills (declared vs
 *   manager-confirmed). It is not a team rating and never claims team-level
 *   verification.
 */
/** The name search appears once the list is longer than this. */
const SEARCH_FROM = 5;

/** The people whose name contains the typed text (any case). The person
 *  already chosen stays in the list, so a search never silently unpicks them. */
export function matchingAddable<T extends { workerId: string; name: string }>(
  addable: readonly T[],
  query: string | undefined,
  chosen: string | undefined,
): readonly T[] {
  const q = (query ?? "").trim().toLocaleLowerCase();
  if (!q) return addable;
  return addable.filter((w) => w.workerId === chosen || w.name.toLocaleLowerCase().includes(q));
}

const EDIT_IN_PLACE =
  "flex min-h-11 w-fit items-center rounded-md text-left transition-colors hover:bg-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan";

export function TeamBrigadesPanel({
  teams,
  locale,
  invitationsApplied,
  detailsApplied,
  enquiriesApplied,
  rolesApplied = false,
  projects = [],
  disbanded = [],
  workerIdByProfile = {},
  teamWorkHref = null,
}: {
  teams: readonly TeamBrigade[];
  /** Brigades the owner disbanded — history, read-only. */
  disbanded?: readonly DisbandedTeam[];
  locale: string;
  invitationsApplied: boolean;
  detailsApplied: boolean;
  enquiriesApplied: boolean;
  /** Member roles are in the database and were read; else no choice is shown. */
  rolesApplied?: boolean;
  /** WRK-6 — the projects the caller manages, for assigning a whole team. */
  projects?: readonly { id: string; title: string | null }[];
  /** Members whose own page this viewer can open. */
  workerIdByProfile?: Readonly<Record<string, string>>;
  /** The recorded-work view of People; the team id is appended. */
  teamWorkHref?: string | null;
}) {
  const router = useRouter();
  const expectedWorkspaceId = useDisplayedWorkspaceId();
  const t = useTranslations("teamBrigades");
  const tDisclosure = useTranslations("common.disclosure");
  const tAssign = useTranslations("teamAssignment");
  const tSkill = useTranslations("skillNames");
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const removing = useRef(false);
  // A dropped reply is inconclusive. Keep each affected membership locked until
  // a deliberate refresh brings back a new server list, not a local role edit.
  const [uncertain, setUncertain] = useState<{
    ids: readonly string[];
    readFrom: readonly TeamBrigade[] | null;
  }>({ ids: [], readFrom: null });
  const blocked = !uncertain.readFrom || uncertain.readFrom === teams ? uncertain.ids : [];
  const [selected, setSelected] = useState<Record<string, string>>({});
  // The worker's address, typed by the owner when it cannot be read (profiles
  // are own-row-only). Asked for only after the server said so.
  const [askEmail, setAskEmail] = useState<Record<string, boolean>>({});
  const [emails, setEmails] = useState<Record<string, string>>({});
  // Find a person in a long list: narrows the picker by name, per team. The
  // list itself is unchanged (the company's own people, read by the server).
  const [search, setSearch] = useState<Record<string, string>>({});
  // The invitation link of the last invite — the delivery while e-mail is off.
  const [link, setLink] = useState<{ teamId: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmDisband, setConfirmDisband] = useState<string | null>(null);
  // The list the create action answered with, kept only while the page's own
  // list is the one it replaced: the next server render (router.refresh)
  // brings new props and takes over again.
  const [answered, setAnswered] = useState<{
    replaces: readonly TeamBrigade[];
    teams: readonly TeamBrigade[];
  } | null>(null);
  const shownTeams = answered && answered.replaces === teams ? answered.teams : teams;

  /** Pressing a team's availability opens the form that changes it. */
  function openDetails(teamId: string) {
    const form = document.getElementById(`team-details-${teamId}`);
    if (!(form instanceof HTMLDetailsElement)) return;
    form.open = true;
    form.scrollIntoView({ block: "nearest" });
    form.querySelector<HTMLElement>("input, select, textarea")?.focus({ preventScroll: true });
  }

  const skillLabel = (slug: string) => (tSkill.has(slug) ? tSkill(slug) : slug);

  function create() {
    const trimmed = name.trim();
    if (!trimmed) return;
    setMsg(null);
    startTransition(async () => {
      const res = await createTeamAction(trimmed, expectedWorkspaceId);
      if (res.outcome === "created") {
        setName("");
        setMsg(t("outcome.created"));
        if (res.teams) setAnswered({ replaces: teams, teams: res.teams });
      } else if (res.outcome === "invalid_team_name") {
        setMsg(t("outcome.invalidName"));
      } else if (res.outcome === "not_allowed") {
        setMsg(t("outcome.notAllowed"));
      } else if (res.outcome === "team_limit_reached") {
        setMsg(t("outcome.limitReached"));
      } else if (res.outcome === "needs_migration") {
        setMsg(t("outcome.needsMigration"));
      } else {
        setMsg(t("outcome.error"));
      }
      router.refresh();
    });
  }

  function disband(teamId: string) {
    setMsg(null);
    startTransition(async () => {
      const res = await disbandTeamAction(teamId, expectedWorkspaceId);
      setConfirmDisband(null);
      if (res.outcome === "disbanded" || res.outcome === "already_disbanded") setMsg(t("disband.done"));
      else if (res.outcome === "has_open_work") setMsg(t("disband.openWork"));
      else if (res.outcome === "needs_migration") setMsg(t("outcome.needsMigration"));
      else if (res.outcome === "not_found") setMsg(t("disband.notFound"));
      else setMsg(t("disband.failed"));
      router.refresh();
    });
  }

  /** One lead per team: naming a new one makes the previous lead a member. */
  function setRole(teamId: string, engagementId: string, role: TeamMemberRole) {
    setMsg(null);
    startTransition(async () => {
      const res = await setTeamMemberRoleAction(engagementId, role, expectedWorkspaceId);
      if (res.outcome !== "set" && res.outcome !== "unchanged") setMsg(t("memberRole.failed"));
      else
        setAnswered({
          replaces: teams,
          teams: shownTeams.map((team) =>
            team.id !== teamId
              ? team
              : {
                  ...team,
                  members: team.members.map((m) =>
                    m.engagementId === engagementId
                      ? { ...m, teamRole: role }
                      : role === "lead" && m.teamRole === "lead"
                        ? { ...m, teamRole: "member" as const }
                        : m,
                  ),
                },
          ),
        });
      router.refresh();
    });
  }

  function removeMember(engagementId: string) {
    if (pending || removing.current || blocked.includes(engagementId)) return;
    removing.current = true;
    setMsg(null);
    startTransition(async () => {
      try {
        const res = await endOrgMembership(engagementId, null);
        if (!res.ok && res.code === "error") {
          setUncertain({ ids: [...blocked, engagementId], readFrom: null });
          return;
        }
        if (res.ok) setMsg(t("removeMember.done"));
        else if (res.code === "not_authorized") setMsg(t("removeMember.notAllowed"));
        else if (res.code === "needs_migration") setMsg(t("outcome.needsMigration"));
        else setMsg(t("removeMember.failed"));
        router.refresh();
      } catch (cause) {
        unstable_rethrow(cause);
        setUncertain({ ids: [...blocked, engagementId], readFrom: null });
      } finally {
        removing.current = false;
      }
    });
  }

  function refreshMembers(teamId: string) {
    document.getElementById(`team-brigade-${teamId}`)?.querySelector("h3")?.focus();
    startTransition(() => {
      setUncertain({ ids: blocked, readFrom: teams });
      router.refresh();
    });
  }

  function invite(teamId: string) {
    const workerId = selected[teamId] ?? "";
    if (!workerId) return;
    setMsg(null);
    startTransition(async () => {
      const res = await inviteWorkerToTeamAction({
        teamId,
        workerId,
        locale,
        email: askEmail[teamId] ? (emails[teamId] ?? "") : null,
      });
      setAskEmail((a) => ({ ...a, [teamId]: res.outcome === "no_email" }));
      setLink(res.inviteLink ? { teamId, url: res.inviteLink } : null);
      setCopied(false);
      if (res.outcome === "sent") setMsg(t("inviteOutcome.sent"));
      else if (res.outcome === "created") setMsg(t("inviteOutcome.created"));
      else if (res.outcome === "delivery_failed")
        setMsg(t("inviteOutcome.deliveryFailed"));
      else if (res.outcome === "already_invited")
        setMsg(t(res.linkRenewed ? "inviteOutcome.alreadyInvitedNewLink" : "inviteOutcome.alreadyInvited"));
      else if (res.outcome === "rate_limited" || res.outcome === "limit_reached")
        setMsg(t("inviteOutcome.rateLimited"));
      else if (res.outcome === "not_authorized")
        setMsg(t("inviteOutcome.notAuthorized"));
      else if (res.outcome === "no_email") setMsg(t("inviteOutcome.askEmail"));
      else if (res.outcome === "needs_migration")
        setMsg(t("inviteOutcome.needsMigration"));
      else setMsg(t("inviteOutcome.error"));
      router.refresh();
    });
  }

  return (
    <section
      className="card-border flex flex-col gap-4 p-5"
      data-testid="team-brigades-panel"
    >
      <header className="flex flex-col gap-1">
        <h2 className="font-display text-lg font-semibold text-text-primary">
          {t("title")}
        </h2>
        {/* The explanation and its honest limits, one tap away (coordinator
            decision 2026-11-22, item 5): every fact stays, behind ONE row. */}
        <Explain summary={tDisclosure("details")} testId="team-brigades-explain">
          <p>{t("intro")}</p>
          <p>{t("honestNote")}</p>
        </Explain>
      </header>

      {shownTeams.length === 0 ? (
        <p className="text-sm text-text-muted" data-testid="team-brigades-empty">
          {t("noTeams")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {shownTeams.map((team) => (
            <li
              key={team.id}
              id={`team-brigade-${team.id}`}
              className="flex scroll-mt-20 flex-col gap-3 rounded-md border border-ink-600 bg-ink-800/40 p-4"
              data-testid={`team-brigade-${team.id}`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 tabIndex={-1} className="scroll-mt-20 font-display text-base font-semibold text-text-primary">
                  {teamWorkHref ? (
                    <Link
                      href={`${teamWorkHref}${teamWorkHref.includes("?") ? "&" : "?"}team=${team.id}` as "/dashboard"}
                      prefetch={false}
                      className="inline-flex min-h-11 items-center break-words underline-offset-4 transition-colors hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                      data-testid={`team-work-link-${team.id}`}
                    >
                      {team.name}
                    </Link>
                  ) : (
                    team.name
                  )}
                </h3>
                <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                  {t("memberCount", { count: team.members.length })}
                </span>
              </div>

              {/* Dead-UI rule B: member names are plain data, not the
                  tappable-pill language used by real chips elsewhere. The
                  provenance suffix is honest ledger truth: joined by
                  invitation vs added earlier (no recorded acceptance). */}
              {team.members.length === 0 ? (
                <p className="text-xs text-text-muted">{t("noMembers")}</p>
              ) : (
                <ul className="flex flex-col gap-0.5">
                  {team.members.map((m) => (
                    <li
                      key={m.engagementId}
                      className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-primary"
                      data-testid={`team-member-${m.engagementId}`}
                    >
                      <PersonName name={m.name} workerId={workerIdByProfile[m.profileId]} />
                      {m.provenance === "invited" && (
                        <span className="ml-1.5 text-meta text-state-success">
                          {t("provenance.invited")}
                        </span>
                      )}
                      {m.provenance === "direct" && (
                        <span className="ml-1.5 text-meta text-text-muted">
                          {t("provenance.direct")}
                        </span>
                      )}
                      {rolesApplied ? (
                        <Select
                          value={m.teamRole ?? "member"}
                          onChange={(e) => setRole(team.id, m.engagementId, e.target.value === "lead" ? "lead" : "member")}
                          disabled={pending || blocked.includes(m.engagementId)}
                          aria-label={t("memberRole.label", { name: m.name })}
                          className="min-h-11 w-auto"
                          data-testid={`team-member-role-${m.engagementId}`}
                        >
                          <option value="member">{t("memberRole.member")}</option>
                          <option value="lead">{t("structure.lead")}</option>
                        </Select>
                      ) : null}
                      {/* Remove ONE member (the team stays). The same canonical
                          membership end the organization's member list uses;
                          the database decides who may. Two steps, in place. */}
                      {blocked.includes(m.engagementId) ? (
                        <div className="flex w-full flex-wrap items-center gap-2 text-sm">
                          <span role="alert">{t("removeMember.unknown")}</span>
                          <button
                            type="button"
                            className="inline-flex min-h-11 items-center text-start text-brand-blue underline"
                            disabled={pending}
                            onClick={() => refreshMembers(team.id)}
                            data-testid={`team-removal-refresh-${m.engagementId}`}
                          >
                            {t("removeMember.refresh")}
                          </button>
                        </div>
                      ) : (
                        <InlineConfirm
                          label={t("removeMember.label")}
                          ariaLabel={`${t("removeMember.label")} · ${m.name} · ${team.name}`}
                          question={t("removeMember.question", { name: m.name })}
                          confirmLabel={t("removeMember.confirm")}
                          cancelLabel={t("removeMember.cancel")}
                          tier="important_write"
                          touch
                          disabled={pending}
                          onConfirm={() => removeMember(m.engagementId)}
                          className="ml-auto inline-flex min-h-11 items-center rounded-md px-2 text-meta text-text-secondary underline-offset-4 hover:text-text-primary hover:underline sm:min-h-9"
                          testId={`team-member-remove-${m.engagementId}`}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {/* Gap 4: availability + capability composition side by side. */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                    {t("capabilityHeading")}
                  </span>
                  {/*
                    UNKNOWN IS NOT ZERO (SEP-7). `null` means the capability
                    read did not answer; `[]` means it answered and the
                    members have declared nothing. Both used to print "no
                    declared skills among members yet" — a positive claim of
                    absence made on the strength of a failed read. `[]` is a
                    sound zero HERE and only here: this panel lists teams
                    filtered by `owner_profile_id = user.id`, so the RPC's
                    owner branch always passes and an empty answer cannot be
                    a silent refusal.
                  */}
                  {team.capability === null ? (
                    <p className="text-xs text-text-muted">{t("capabilityUnknown")}</p>
                  ) : team.capability.length === 0 ? (
                    <p className="text-xs text-text-muted">{t("capabilityEmpty")}</p>
                  ) : (
                    <ul
                      className="flex flex-wrap gap-1.5"
                      data-testid={`team-capability-${team.id}`}
                    >
                      {team.capability.map((c) => (
                        <li
                          key={c.slug}
                          className="rounded-md border border-ink-600 bg-ink-800/60 px-2 py-0.5 text-meta text-text-secondary"
                        >
                          <span className="text-text-primary">{skillLabel(c.slug)}</span>{" "}
                          · {t("declaredShort", { count: c.membersDeclared })}
                          {c.membersConfirmed > 0
                            ? ` · ${t("confirmedShort", { count: c.membersConfirmed })}`
                            : ""}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                    {t("availability.heading")}
                  </span>
                  {!detailsApplied ? (
                    <p
                      className="text-xs text-text-muted"
                      data-testid={`team-availability-not-enabled-${team.id}`}
                    >
                      {t("details.notEnabled")}
                    </p>
                  ) : team.details === null ? (
                    <button
                      type="button"
                      onClick={() => openDetails(team.id)}
                      className={`text-xs text-text-muted ${EDIT_IN_PLACE}`}
                      data-testid={`team-availability-empty-${team.id}`}
                    >
                      {t("availability.notSet")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openDetails(team.id)}
                      className={`flex-wrap gap-1.5 ${EDIT_IN_PLACE}`}
                      data-testid={`team-availability-${team.id}`}
                    >
                      <span className="rounded-md border border-ink-600 bg-ink-800/60 px-2 py-0.5 text-meta text-text-primary">
                        {team.details.availabilityStatus === "available_now"
                          ? t("details.status.availableNow")
                          : team.details.availabilityStatus === "available_from"
                            ? t("availability.from", {
                                date: team.details.availableFrom ?? "—",
                              })
                            : t("details.status.notAvailable")}
                      </span>
                      {team.details.accommodationNeeded && (
                        <span className="rounded-md border border-ink-600 bg-ink-800/60 px-2 py-0.5 text-meta text-text-secondary">
                          {t("availability.accommodationNeeded")}
                        </span>
                      )}
                      {team.details.transportOwn && (
                        <span className="rounded-md border border-ink-600 bg-ink-800/60 px-2 py-0.5 text-meta text-text-secondary">
                          {t("availability.ownTransport")}
                        </span>
                      )}
                      {team.details.maxTripDays != null && (
                        <span className="rounded-md border border-ink-600 bg-ink-800/60 px-2 py-0.5 text-meta text-text-secondary">
                          {t("availability.maxTripDays", {
                            count: team.details.maxTripDays,
                          })}
                        </span>
                      )}
                      {(team.details.deployableSizeMin != null ||
                        team.details.deployableSizeMax != null) && (
                        <span className="rounded-md border border-ink-600 bg-ink-800/60 px-2 py-0.5 text-meta text-text-secondary">
                          {t("availability.size", {
                            size:
                              team.details.deployableSizeMin != null &&
                              team.details.deployableSizeMax != null
                                ? team.details.deployableSizeMin ===
                                  team.details.deployableSizeMax
                                  ? String(team.details.deployableSizeMin)
                                  : `${team.details.deployableSizeMin}–${team.details.deployableSizeMax}`
                                : String(
                                    team.details.deployableSizeMin ??
                                      team.details.deployableSizeMax,
                                  ),
                          })}
                        </span>
                      )}
                      {team.details.destinationCountries &&
                        team.details.destinationCountries.length > 0 && (
                          <span className="rounded-md border border-ink-600 bg-ink-800/60 px-2 py-0.5 text-meta text-text-secondary">
                            {t("availability.countries", {
                              list: team.details.destinationCountries.join(", "),
                            })}
                          </span>
                        )}
                    </button>
                  )}
                </div>
              </div>

              {/* WRK-6 — assign the whole team to a project the caller manages:
                  ONE relationship (a single stored row); its members
                  resolve from the team itself. */}
              <details className="rounded-md border border-ink-600 bg-ink-800/30 p-3" data-testid="team-assign-section">
                <summary className="cursor-pointer text-xs font-medium text-text-secondary">
                  {tAssign("form.heading")}
                </summary>
                <div className="pt-3">
                  <TeamAssignForm teamId={team.id} memberCount={team.members.length} projects={projects} />
                </div>
              </details>

              {/* E6 — offer the whole team as ONE unit against ONE open demand.
                  The receiving company sees team-level aggregates only; no
                  member is disclosed by the offer itself. */}
              <TeamDemandOfferForm teamId={team.id} memberCount={team.members.length} />

              {/* Folded: edit team details (gap 2). */}
              {detailsApplied && (
                <details
                  id={`team-details-${team.id}`}
                  className="scroll-mt-20 rounded-md border border-ink-600 bg-ink-800/30 p-3"
                >
                  <summary className="cursor-pointer text-xs font-medium text-text-secondary">
                    {t("details.heading")}
                  </summary>
                  <div className="pt-3">
                    <TeamDetailsForm teamId={team.id} details={team.details} />
                  </div>
                </details>
              )}

              {/* Folded: enquiry inbox (gap 3). */}
              <details className="rounded-md border border-ink-600 bg-ink-800/30 p-3">
                <summary className="cursor-pointer text-xs font-medium text-text-secondary">
                  {t("enquiries.heading", {
                    count: team.enquiries.filter((e) => e.status === "created")
                      .length,
                  })}
                </summary>
                <div className="pt-3">
                  {enquiriesApplied ? (
                    <TeamEnquiryInbox teamId={team.id} enquiries={team.enquiries} />
                  ) : (
                    <p
                      className="text-xs text-text-muted"
                      data-testid={`team-enquiries-not-enabled-${team.id}`}
                    >
                      {t("enquiries.notEnabled")}
                    </p>
                  )}
                </div>
              </details>

              {/* Gap 1: membership by consent — send a join_team invitation;
                  the worker's own acceptance creates the membership. */}
              {!invitationsApplied ? (
                <p
                  className="text-meta text-text-muted"
                  data-testid={`team-invite-not-enabled-${team.id}`}
                >
                  {t("inviteNotEnabled")}
                </p>
              ) : team.addable === null ? (
                <p
                  role="alert"
                  className="text-meta text-text-secondary"
                  data-testid={`team-addable-unavailable-${team.id}`}
                >
                  {t("addableUnavailable")}
                </p>
              ) : team.addable.length === 0 ? (
                <p className="text-meta text-text-muted">{t("noAddable")}</p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {team.addable.length > SEARCH_FROM ? (
                    <Input
                      type="search"
                      autoComplete="off"
                      className="min-w-0 sm:w-auto sm:max-w-xs"
                      placeholder={t("addSearch")}
                      aria-label={t("addSearch")}
                      value={search[team.id] ?? ""}
                      onChange={(e) => setSearch((m) => ({ ...m, [team.id]: e.target.value }))}
                      data-testid={`team-add-search-${team.id}`}
                    />
                  ) : null}
                  {team.addable.length > SEARCH_FROM &&
                  matchingAddable(team.addable, search[team.id], selected[team.id]).length === 0 ? (
                    <p className="text-meta text-text-muted" role="status" data-testid={`team-add-search-none-${team.id}`}>
                      {t("addSearchNone")}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      className="text-xs text-text-secondary"
                      htmlFor={`team-add-${team.id}`}
                    >
                      {t("addLabel")}
                    </label>
                    <Select
                      id={`team-add-${team.id}`}
                      className="min-w-0 sm:w-auto sm:max-w-xs"
                      value={selected[team.id] ?? ""}
                      onChange={(e) =>
                        setSelected((s) => ({ ...s, [team.id]: e.target.value }))
                      }
                    >
                      <option value="">—</option>
                      {matchingAddable(team.addable, search[team.id], selected[team.id]).map((w) => (
                        <option key={w.workerId} value={w.workerId}>
                          {w.invitePending
                            ? t("invitePendingOption", { name: w.name })
                            : w.name}
                        </option>
                      ))}
                    </Select>
                    {askEmail[team.id] ? (
                      <Input
                        type="email"
                        autoComplete="off"
                        className="min-w-0 sm:w-auto sm:max-w-xs"
                        placeholder={t("emailPlaceholder")}
                        aria-label={t("emailPlaceholder")}
                        value={emails[team.id] ?? ""}
                        onChange={(e) => setEmails((m) => ({ ...m, [team.id]: e.target.value }))}
                        data-testid={`team-invite-email-${team.id}`}
                      />
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={pending || !(selected[team.id] ?? "")}
                      onClick={() => invite(team.id)}
                      data-testid={`team-invite-member-${team.id}`}
                    >
                      {t("addButton")}
                    </Button>
                  </div>
                  <p className="text-meta leading-relaxed text-text-muted">
                    {t("consentNote")}
                  </p>
                </div>
              )}

              {/* DISBAND (owner 2026-10-14 §3.3). Two steps: the first press
                  only explains what happens; the second does it. Nothing is
                  deleted — the brigade and its members' history stay. */}
              <div className="flex flex-col gap-1.5 border-t border-ink-600 pt-3">
                {confirmDisband === team.id ? (
                  <>
                    <p className="text-xs text-text-secondary" data-testid={`team-disband-explain-${team.id}`}>
                      {t("disband.explain", { count: team.members.length })}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={pending}
                        onClick={() => disband(team.id)}
                        data-testid={`team-disband-confirm-${team.id}`}
                      >
                        {t("disband.confirm")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={pending}
                        onClick={() => setConfirmDisband(null)}
                        data-testid={`team-disband-cancel-${team.id}`}
                      >
                        {t("disband.cancel")}
                      </Button>
                    </div>
                  </>
                ) : (
                  <div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      onClick={() => setConfirmDisband(team.id)}
                      data-testid={`team-disband-${team.id}`}
                    >
                      {t("disband.start")}
                    </Button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {disbanded.length > 0 && (
        <details className="text-xs text-text-secondary" data-testid="team-brigades-disbanded">
          <summary className="cursor-pointer text-text-muted">
            {t("disband.historyTitle", { count: disbanded.length })}
          </summary>
          <ul className="mt-2 flex flex-col gap-0.5">
            {disbanded.map((d) => (
              <li key={d.id} data-testid={`team-disbanded-${d.id}`}>
                {d.name}
                <span className="ml-1.5 text-meta text-text-muted">
                  {t("disband.historyLine", { date: d.disbandedAt.slice(0, 10) })}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="flex flex-wrap items-end gap-2 border-t border-ink-600 pt-3">
        <div className="flex min-w-0 flex-col gap-1 max-sm:w-full">
          <Label htmlFor="team-create-name">{t("createLabel")}</Label>
          <Input
            id="team-create-name"
            type="text"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("createPlaceholder")}
            className="min-w-0 sm:w-auto sm:min-w-64 max-sm:min-h-11 max-sm:text-base"
            data-testid="team-create-name"
          />
        </div>
        <Button
          type="button"
          size="sm"
          disabled={pending || name.trim().length < 2}
          onClick={create}
          data-testid="team-create-submit"
        >
          {pending ? t("creating") : t("createButton")}
        </Button>
      </div>

      {msg && (
        <p
          role="status"
          className="text-xs text-text-secondary"
          data-testid="team-brigades-msg"
        >
          {msg}
        </p>
      )}
      {link && (
        <div className="flex flex-col gap-1.5 rounded-md border border-brand-blue/40 bg-brand-blue/5 p-2" data-testid="team-invite-link">
          <p className="text-xs text-text-secondary">{t("inviteLinkNote")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="max-w-full truncate rounded bg-ink-800 px-2 py-1 text-meta text-text-primary">{link.url}</code>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-11"
              data-testid="team-invite-copy-link"
              onClick={() => {
                void navigator.clipboard?.writeText(link.url).then(
                  () => setCopied(true),
                  () => setCopied(false),
                );
              }}
            >
              {copied ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
              {copied ? t("inviteLinkCopied") : t("inviteLinkCopy")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
