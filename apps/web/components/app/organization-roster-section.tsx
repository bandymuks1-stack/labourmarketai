import { getTranslations } from "next-intl/server";
import { Explain } from "@/components/app/premium/grammar";

import { Link } from "@/lib/i18n/navigation";
import { PersonIdentityCard } from "@/components/app/identity/person-identity-card";
import { personMonogram } from "@/lib/visual/avatar-monogram";
import { Card } from "@/components/ui/Card";
import { createClient } from "@/lib/supabase/server";
import type { DomainCaller } from "@/lib/domain/caller";
import { withSessionWorkspacePointer } from "@/lib/company/active-organization";
import { listRosterPeople } from "@/lib/organization-evidence/import-core";
import {
  RosterLinkOfferForm,
  type RosterLinkCandidate,
} from "@/components/app/roster-link-offer-form";
import { RosterClaimInviteForm } from "@/components/app/roster-claim-invite-form";
import { HistoryClaimOfferForm } from "@/components/app/organization/history-claim-offer-form";
import { HistoryClaimInbox } from "@/components/app/organization/history-claim-inbox";
import { RosterUnlinkForm } from "@/components/app/organization/roster-unlink-form";
import { readHistoryClaims } from "@/lib/organization-evidence/history-claim-reads";
import { resolveEvidenceOrganization } from "@/lib/organization-evidence/evidence-org-context";

/**
 * THE ROSTER, READ BACK.
 *
 * `organization_people` could be written and never read. The import panel
 * showed an in-memory receipt that died on the next page load, and the only
 * consumer of `listRosterPeople` anywhere in the app built `<select>` options
 * inside the EVIDENCE importer — and only after a staged evidence session
 * existed. So a manager could bring forty people in and, one refresh later,
 * have no way to see that anything had happened.
 *
 * This is the missing read, over the SAME core function the MCP capability
 * calls, under the caller's own RLS. Nothing new is written, nothing new is
 * authorized: `listRosterPeople` resolves the organization from the caller's
 * own memberships and the `organization_people` policies decide the rest.
 *
 * WHAT IT DELIBERATELY IS NOT. Not a profile list. A roster person is not a
 * platform identity, so `link_state` is rendered exactly as stored and the
 * unlinked case is stated in words — an organization vouching for a name is
 * not the same as a person who has agreed to anything. No journal, no skills,
 * no CV, no e-mail: this section shows what the organization itself recorded
 * and nothing the person owns.
 *
 * A failed read is never an empty roster (§12 / SEP-7). Each refusal class
 * keeps its own message and travels as `data-reason`.
 */

const SECTION = "flex flex-col gap-3";
const HEADING = "font-display text-lg font-bold tracking-tight text-text-primary";

/** How many names one page of the roster shows. The core caps at 500. */
const ROSTER_LIMIT = 200;

/**
 * The consent lifecycle as the column's CHECK carries it. A value outside this
 * set is a state this UI has never been taught, so it falls back to the most
 * CONSERVATIVE reading — `unlinked`, which claims nothing about the person —
 * rather than to a missing key or to a stronger claim than the data supports.
 */
const LINK_STATES = new Set(["unlinked", "link_proposed", "linked"]);

function linkStateKey(raw: string | null): string {
  return raw && LINK_STATES.has(raw) ? raw : "unlinked";
}

export async function OrganizationRosterSection({
  locale,
  linkCandidates = [],
}: {
  readonly locale: string;
  /** The workers already in an active relationship with this organization —
   *  the only people a roster name may be OFFERED to (the database's rule). */
  readonly linkCandidates?: readonly RosterLinkCandidate[];
}) {
  const t = await getTranslations("organizationRoster");
  const tDisclosure = await getTranslations("common.disclosure");
  // The relationship vocabulary has ONE home. Reusing it here means the roster
  // and the evidence importer can never disagree about what a word means.
  const tRel = await getTranslations("evidenceImport.relationship");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const shell = (children: React.ReactNode) => (
    <div
      className="flex w-full flex-col gap-4"
      data-testid="organization-roster-section"
      id="organization-roster"
    >
      <header className="flex flex-col gap-1">
        <h2 className={HEADING}>{t("title")}</h2>
        {/* One row, the detail one tap away (coordinator decision 2026-11-22, item 5). */}
        <Explain summary={tDisclosure("details")} testId="organization-roster-explain">
          <p>{t("intro")}</p>
        </Explain>
      </header>
      {children}
    </div>
  );

  const notice = (
    reason: string,
    options?: readonly { readonly id: string; readonly name: string }[],
  ) =>
    shell(
      <section
        data-testid="organization-roster-notice"
        data-reason={reason}
        className="flex flex-col gap-2 rounded-lg border border-state-warning/40 bg-state-warning/5 px-4 py-3"
      >
        <p className="text-sm leading-relaxed text-text-primary">
          {t(`context.${reason}` as never)}
        </p>
        {options && options.length > 0 ? (
          <ul className="flex flex-col gap-1 text-xs text-text-secondary">
            {options.map((o) => (
              <li key={o.id}>{o.name}</li>
            ))}
          </ul>
        ) : null}
      </section>,
    );

  if (!user) return notice("unauthenticated");
  // Cookie transport: carries the session pointer, so the organization named
  // here is the one the chip shows.
  const caller: DomainCaller = await withSessionWorkspacePointer({
    supabase,
    userId: user.id,
    locale,
  });

  // ACTING CONTEXT FIRST, exactly as the evidence importer does it: the
  // organization and the authority over it are settled before any row is
  // read, so a personal workspace can never be shown a roster at all.
  const org = await resolveEvidenceOrganization(caller, null);
  if (!org.ok) {
    const reason =
      org.reason === "personal-workspace"
        ? "personalWorkspace"
        : org.reason === "no-organization"
          ? "noOrganization"
          : org.reason === "not-a-member"
            ? "notAMember"
            : org.reason === "choice-required"
              ? "chooseOrganization"
              : org.reason === "not-authorized"
                ? "notAuthorized"
                : org.reason === "needs-migration"
                  ? "needsMigration"
                  : "unavailable";
    return notice(reason, org.options);
  }

  // The roster and the organization's live history claims are independent
  // reads: ONE wave, never one after the other (request budget:
  // lib/perf/dashboard-render-request-count.test.ts).
  const [res, claims] = await Promise.all([
    listRosterPeople(caller, {
      organizationId: org.organizationId,
      limit: ROSTER_LIMIT,
    }),
    readHistoryClaims(org.organizationId),
  ]);
  if (res.kind !== "ok") {
    // A store that is not provisioned, a refusal, and a broken read are three
    // different statements. None of them is "this organization has nobody".
    const reason =
      res.kind === "needs-migration"
        ? "needsMigration"
        : res.kind === "choice-required"
          ? "chooseOrganization"
          : res.kind === "not-authorized"
            ? "notAuthorized"
            : "unavailable";
    return notice(reason, res.kind === "choice-required" ? res.options : undefined);
  }

  // `claims`: who was offered a history link and who came for one. A failed
  // read is unknown, never "none" (SEP-7).
  const claimLabels = {
    title: t("historyClaim.title"),
    intro: t("historyClaim.intro"),
    none: t("historyClaim.none"),
    unavailable: t("historyClaim.unavailable"),
    waiting: t("historyClaim.waiting"),
    open: t("historyClaim.open"),
    openHint: t("historyClaim.openHint"),
    came: t("historyClaim.came"),
    approve: t("historyClaim.approve"),
    reject: t("historyClaim.reject"),
    revoke: t("historyClaim.revoke"),
    noteLabel: t("historyClaim.noteLabel"),
    notePlaceholder: t("historyClaim.notePlaceholder"),
    approved: t("historyClaim.approved"),
    rejected: t("historyClaim.rejected"),
    revoked: t("historyClaim.revoked"),
    expires: t("historyClaim.expires"),
    errors: {
      auth: t("historyClaim.errors.auth"),
      invalid: t("historyClaim.errors.invalid"),
      not_found: t("historyClaim.errors.notFound"),
      not_awaiting_decision: t("historyClaim.errors.notAwaitingDecision"),
      cannot_decide_own: t("historyClaim.errors.cannotDecideOwn"),
      no_longer_possible: t("historyClaim.errors.noLongerPossible"),
      already_on_roster: t("historyClaim.errors.alreadyOnRoster"),
      not_live: t("historyClaim.errors.notLive"),
      needs_migration: t("historyClaim.errors.needsMigration"),
      // The offer's own refusals (create_roster_history_claim_v1).
      invalid_email: t("historyClaim.errors.invalidEmail"),
      already_linked: t("historyClaim.errors.alreadyLinked"),
      awaiting_decision: t("historyClaim.errors.awaitingDecision"),
      rate_limited: t("historyClaim.errors.rateLimited"),
      error: t("historyClaim.errors.error"),
    },
  } as const;

  const actingFor = (
    <p className="text-xs text-text-muted" data-testid="organization-roster-acting-for">
      {t("actingFor")}:{" "}
      <span className="text-text-secondary">{org.organizationName}</span>
    </p>
  );

  if (res.people.length === 0) {
    // HONEST EMPTY, and it is genuinely empty: the read succeeded. It says so,
    // and points at the one panel that fills it rather than dead-ending.
    return shell(
      <Card compact>
        <section className={SECTION} data-testid="organization-roster-empty">
          {actingFor}
          <p className="text-sm leading-relaxed text-text-secondary">{t("empty")}</p>
          <a
            href="#people-import"
            className="w-fit text-sm font-medium text-brand-blue hover:underline"
            data-testid="organization-roster-import-link"
          >
            {t("emptyAction")} →
          </a>
        </section>
      </Card>,
    );
  }

  return shell(
    <Card compact>
      <section className={SECTION}>
        {actingFor}
        <p className="text-sm text-text-secondary" data-testid="organization-roster-count">
          {t("count", { count: res.people.length })}
          {res.people.length >= ROSTER_LIMIT ? ` ${t("truncated", { limit: ROSTER_LIMIT })}` : ""}
        </p>
        <ul className="flex flex-col divide-y divide-ink-700" data-testid="organization-roster-list">
          {res.people.map((p) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
              data-testid={`organization-roster-person-${p.id}`}
            >
              {/* A person reads as a presence, not a bare string (work-world
                  PersonPresence). The relationship is their role beside them;
                  an unknown slug renders as itself — a gap to see, not hide. */}
              <PersonIdentityCard
                variant="roster-person"
                density="compact"
                testid={`roster-identity-${p.id}`}
                name={p.displayName}
                initials={personMonogram(p.displayName)}
                professions={
                  p.relationshipKind
                    ? [tRel.has(p.relationshipKind) ? tRel(p.relationshipKind) : p.relationshipKind]
                    : []
                }
                meta={[]}
              />
              {p.externalRef ? (
                <span className="font-mono text-meta text-text-muted">{p.externalRef}</span>
              ) : null}
              <span
                className="text-meta uppercase tracking-wide text-text-muted"
                data-link-state={linkStateKey(p.linkState)}
              >
                {t(`linkState.${linkStateKey(p.linkState)}` as never)}
              </span>
              {/* THE HISTORICAL PERSON CARD: what this organization recorded
                  about the person is already a card here, linked account or not. */}
              <Link
                href={`/dashboard/company/people/${p.id}` as "/dashboard"}
                className="text-sm font-medium text-brand-blue hover:underline"
                data-testid={`organization-roster-history-${p.id}`}
              >
                {t("openHistory")} →
              </Link>
              {/* The OFFER: the missing half of the link. A roster name reaches a
                  person's own history only after the manager offers the link
                  and the person accepts it on their profile. */}
              {linkStateKey(p.linkState) === "unlinked" && linkCandidates.length > 0 ? (
                <RosterLinkOfferForm
                  personId={p.id}
                  candidates={linkCandidates}
                  labels={{
                    label: t("offer.label"),
                    choose: t("offer.choose"),
                    offer: t("offer.offer"),
                    offered: t("offer.offered"),
                    error: t("offer.error"),
                  }}
                />
              ) : null}
              {/* A person who no longer works here cannot be offered the
                  link the ordinary way (the offer above needs a live
                  relationship) and cannot be invited as an employee, which
                  would read as a current job. This gives them a one-time
                  link instead; the organization then confirms who came and
                  the person still accepts on their own profile. */}
              {linkStateKey(p.linkState) === "unlinked" ? (
                <HistoryClaimOfferForm
                  personId={p.id}
                  locale={locale}
                  labels={{
                    offer: t("historyClaim.offer"),
                    offering: t("historyClaim.offering"),
                    recipientLabel: t("historyClaim.recipientLabel"),
                    created: t("historyClaim.created"),
                    linkLabel: t("historyClaim.linkLabel"),
                    onceOnly: t("historyClaim.onceOnly"),
                    expires: t("historyClaim.expires"),
                    errors: claimLabels.errors,
                  }}
                />
              ) : null}
              {/* The organization withdraws an offer, or a link the person
                  never confirmed, with a reason, on the audit trail. History
                  the person ACCEPTED is theirs: no control here (owner
                  decision 2026-12-09 #1); only they can remove it. */}
              {linkStateKey(p.linkState) !== "unlinked" &&
              !(linkStateKey(p.linkState) === "linked" && p.linkMethod === "worker_confirmed") ? (
                <RosterUnlinkForm
                  personId={p.id}
                  labels={{
                    open: t("historyClaim.unlink.open"),
                    reasonLabel: t("historyClaim.unlink.reasonLabel"),
                    reasonPlaceholder: t("historyClaim.unlink.reasonPlaceholder"),
                    confirm: t("historyClaim.unlink.confirm"),
                    cancel: t("historyClaim.unlink.cancel"),
                    done: t("historyClaim.unlink.done"),
                    note: t("historyClaim.unlink.note"),
                    errors: {
                      auth: claimLabels.errors.auth,
                      invalid: claimLabels.errors.invalid,
                      reason_required: t("historyClaim.unlink.reasonRequired"),
                      not_found: claimLabels.errors.not_found,
                      not_linked: t("historyClaim.unlink.notLinked"),
                      person_confirmed: t("historyClaim.unlink.personConfirmed"),
                      needs_migration: claimLabels.errors.needs_migration,
                      error: claimLabels.errors.error,
                    },
                  }}
                />
              ) : null}
              {/* The FIRST step for a name with no account: the ordinary
                  invitation. It links nothing; the offer above and the
                  person's own answer still decide. */}
              {linkStateKey(p.linkState) === "unlinked" ? (
                <RosterClaimInviteForm
                  personId={p.id}
                  locale={locale}
                  labels={{
                    label: t("claim.label"),
                    placeholder: t("claim.placeholder"),
                    invite: t("claim.invite"),
                    sent: t("claim.sent"),
                    created: t("claim.created"),
                    deliveryFailed: t("claim.deliveryFailed"),
                    hint: t("claim.hint"),
                    errors: {
                      generic: t("claim.errors.generic"),
                      duplicate_pending: t("claim.errors.duplicate_pending"),
                      rate_limited: t("claim.errors.rate_limited"),
                      limit_reached: t("claim.errors.limit_reached"),
                      not_authorized: t("claim.errors.not_authorized"),
                      invalid_relationship: t("claim.errors.invalid_relationship"),
                      invalid_email: t("claim.errors.invalid_email"),
                      needs_migration: t("claim.errors.needs_migration"),
                    },
                  }}
                />
              ) : null}
            </li>
          ))}
        </ul>
        <HistoryClaimInbox rows={claims.rows} unavailable={claims.unavailable} labels={claimLabels} />
        <p className="text-xs leading-relaxed text-text-muted" data-testid="organization-roster-meaning">
          {t("meaning")}
        </p>
      </section>
    </Card>,
  );
}
