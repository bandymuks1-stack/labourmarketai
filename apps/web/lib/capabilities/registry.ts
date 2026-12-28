import { isStatedPayFigure, statedPayOf } from "@/lib/worker/stated-pay";
import "server-only";

import { withoutCounterpartyRows } from "@/lib/journal/review-status";
import { z } from "zod";
import { isIsoCountry, resolveCountryCode } from "@/lib/location/country-model";
import { getTranslations } from "next-intl/server";

import {
  createJournalEntryCore,
  projectsToChooseFrom,
} from "@/lib/journal/journal-write-core";
import { alreadyRecordedJournalEntry } from "@/lib/journal/confirmed-draft-replay";
import { journalChainFingerprint } from "@/lib/journal/journal-chain-fingerprint";
import { fd } from "@/lib/conversation/executor-contract";
import { readProfileRow } from "@/lib/auth/session-profile";
import { readHeldProfileRoles } from "@/lib/auth/profile-roles";
import { readWorkerCoreRow, readWorkerSkillRows } from "@/lib/data/worker-core";
import { decodeJournalCursor, listJournalEntries } from "@/lib/journal/journal-list-core";
import { WORK_PERIOD_KEYS } from "@/lib/journal/work-intelligence";
import { CONFIRMED_HOURS_STEPS, confirmedHoursStanding } from "@/lib/journal/confirmed-hours-steps";
import { loadWorkIntelligence } from "@/lib/journal/work-intelligence-read";
import {
  readWorkspaceMemberships,
  resolveActiveWorkspaceForCaller,
} from "@/lib/company/active-organization";
import { workspaceLabeller } from "@/lib/capabilities/workspace-labels";
import { switchActiveWorkspaceCore } from "@/lib/company/workspace-switch-core";
import { followWorkspaceRoleCore } from "@/lib/auth/active-role-core";
import {
  expressInterestCore,
  interestStateFingerprint,
  listVisibleDemandsForCaller,
} from "@/lib/opportunities/interest";
import { safeApprovedCompanyName } from "@/lib/opportunities/opportunity-fit";

import {
  capabilityTokenIssuedAt,
  mintCapabilityConfirmation,
  verifyCapabilityConfirmation,
} from "./confirmable";
import { demandContextRefusal } from "./employer-context-refusal";
import { EMPLOYER_OPERATIONS_CAPABILITIES } from "./employer-operations-capabilities";
import { COUNTERPARTY_REVIEW_CAPABILITIES } from "./counterparty-review-capabilities";
import { JOURNAL_CORRECTION_CAPABILITIES } from "./journal-correction-capabilities";
import { MARKETPLACE_CAPABILITIES } from "./marketplace-capabilities";
import { TEAM_ASSIGNMENT_CAPABILITIES } from "./team-assignment-capabilities";
import { MESSAGING_CAPABILITIES } from "./messaging-capabilities";
import { COMPANY_INGEST_CAPABILITIES } from "./company-ingest-capabilities";
import { COMPANY_CLAIM_CAPABILITIES } from "./company-claim-capabilities";
import { EVIDENCE_IMPORT_CAPABILITIES } from "./evidence-import-capabilities";
import { PEOPLE_INGEST_CAPABILITIES } from "./people-ingest-capabilities";
import { CONVERSATION_ACTION_BRIDGE_CAPABILITIES } from "./conversation-action-bridge";
import { WORKSPACE_READ_CAPABILITIES } from "./workspace-read-capabilities";
import { DOMAIN_ACTION_CAPABILITIES } from "./domain-action-capabilities";
import { PUBLIC_JOBS_CAPABILITIES } from "./public-jobs-capabilities";
import { ACCOUNT_HISTORY_READ_CAPABILITIES } from "./account-history-read-capabilities";
import { ORGANIZATION_OFFER_CAPABILITIES } from "./organization-offer-capabilities";
import { FORECAST_CAPABILITIES } from "./forecast-capabilities";
import { WORK_HOURS_CAPABILITIES } from "./work-hours-capabilities";
import {
  workerExpressInterestSchema,
  workerLogWorkSchema,
  workerSaveWorkCardFields,
  workerSaveWorkCardSchema,
} from "@/lib/conversation/worker-schemas";
import {
  normalizeCountry,
  normalizeCountryList,
  saveWorkerCardCore,
  workCardStateFingerprint,
} from "@/lib/worker/work-card-core";
import {
  demandStateFingerprint,
  submitDemandRequestCore,
} from "@/lib/demand/demand-request";
import { requireEmployerCompanyForCaller } from "@/lib/company/employer-company-context";
import { whoIsAvailableCore } from "@/lib/conversation/capacity-core";
import { companyCreateDemandFields } from "@/lib/conversation/company-schemas";
import {
  INTENT_DIRECTION_CONFLICT_MESSAGE,
  isIntentDirectionConflict,
  structuredV2FromDeclaredDemand,
} from "@/lib/demand/structured-demand-v2";
import { logWorkFields } from "@/lib/journal/log-work-fields";
import {
  activeOrganizationOf,
  orderContextsForChoice,
  resolveEngagementContext,
  type EngagementCandidate,
} from "@/lib/journal/engagement-context-selection";
import {
  composeDistinctEngagementLabels,
  unnamedOrganizationKind,
} from "@/lib/journal/engagement-label";
import { PROFESSIONAL_HISTORY_RELATIONSHIPS } from "@/lib/player-card/work-history-model";
import { orgDisplayName } from "@/lib/company/org-display";
import type { ExecResult } from "@/lib/conversation/executor-contract";
import type {
  CapabilityCaller,
  CapabilityDescriptor,
} from "./contract";

/**
 * THE capability registry — one entry per domain action an external client
 * may invoke. Additions happen here, in review, never dynamically.
 *
 * Every handler runs on the CALLER'S OWN client (RLS decides), reuses the
 * same tables/helpers the web routes read, and derives nothing the product
 * derives elsewhere — `profile.get` returns recorded facts, not a second
 * completeness score (the Player Card readiness model stays the ONE
 * completeness source and is cookie-coupled today; threading it to bearer
 * callers is the recorded shared-core refactor, not a thing to fake here).
 */

// ── profile.get ────────────────────────────────────────────────────────────

const profileGet: CapabilityDescriptor = {
  id: "profile.get",
  kind: "read",
  title: "My LabourMarket profile",
  description:
    "The caller's own profile record: account id, name, email address, " +
    "locale, country, onboarding state, active role, whether a worker " +
    "profile exists (and its id), and the roles the account actually " +
    "holds. Facts as recorded — no derived scores, and a read that failed " +
    "is reported as unavailable rather than as an absence.",
  exposed: true,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: z.object({}).strict(),
  run: async (caller): Promise<ExecResult> => {
    // G4 bridge: the SAME profile-row core the web session shell reads
    // (`getSessionProfile` → readProfileRow) and the SAME workers-row core
    // every web navigation reads (`getWorkerCoreRow` → readWorkerCoreRow) —
    // one query contract per table, no capability-side re-implementation.
    //
    // CONCURRENT, because they are independent: both are keyed on the
    // caller's own id (`profiles.id` and `workers.profile_id`), so neither
    // read's query depends on the other's result. Run sequentially they cost
    // two round trips — measured at 417 ms of pure waiting in the real
    // ChatGPT trace of 2026-09-10 (profiles 10:29:59.952 → workers
    // 10:30:00.369), which was most of this capability's server time.
    //
    // Authorization is untouched: both still execute under the caller's own
    // RLS-scoped client. The only behavioural difference is that the workers
    // read is also issued when the profile turns out to be missing or
    // unreadable — a wasted query in a rare case, never a disclosed one,
    // because RLS answers it exactly as before.
    const [read, workerRead, heldRolesRead] = await Promise.all([
      readProfileRow(caller),
      readWorkerCoreRow(caller),
      // The PLURAL of `activeRole`. Same subject — the caller's own identity
      // facts — so it rides this capability rather than a second round trip a
      // phone would have to make on every launch. Through the canonical
      // `profile_roles` core, never a query written here: this registry is
      // exactly the transport adapter `g4-domain-core-reuse` keeps out of the
      // tables the web already owns.
      readHeldProfileRoles(caller),
    ]);
    if (!read.ok) {
      // A failed read is "unavailable", never "you have no profile" (#1314).
      return { ok: false, code: "unavailable", message: "Profile read failed." };
    }
    const profile = read.value;
    if (!profile) {
      return { ok: false, code: "not_found", message: "No profile row for this account." };
    }

    return {
      ok: true,
      data: {
        profile: {
          id: profile.id,
          fullName: profile.full_name,
          email: profile.email,
          locale: profile.locale,
          country: profile.country,
          onboarded: profile.onboarded,
          activeRole: profile.active_role,
        },
        // Three-valued on purpose: unknown ≠ absent.
        worker: !workerRead.ok
          ? { status: "unavailable" as const }
          : workerRead.value
            ? { status: "exists" as const, workerId: workerRead.value.id }
            : { status: "none" as const },
        // Same reason, and the reason this is not simply an array: a failed
        // roles read that arrived as `[]` would tell a person who manages
        // three companies that they hold nothing. That defect was live on the
        // web shell on 2026-08-28 and is why the core throws rather than
        // returning empty. `roles` is the RBAC set as recorded — it carries
        // `admin`, which is not a participation mode, so a consumer mapping
        // these to modes must FILTER rather than assume.
        heldRoles: heldRolesRead.ok
          ? { status: "known" as const, roles: heldRolesRead.value }
          : { status: "unavailable" as const },
      },
    };
  },
};

// ── living_cv.skills.get ───────────────────────────────────────────────────

const livingCvSkillsGet: CapabilityDescriptor = {
  id: "living_cv.skills.get",
  kind: "read",
  title: "My Living CV skills",
  description:
    "The caller's own declared and journal-backed skills with their " +
    "verification state and source — the same rows the web Living CV reads — " +
    "and, per skill, what the caller's own Work Journal records for it " +
    "(`practice`, the same figures the Living CV chip shows): the skill's OWN " +
    "hours (`attributedHours`, of which `confirmedHours` a manager confirmed), " +
    "`involvedUnattributedHours` — time of entries the skill took part in " +
    "that could not be attributed to it (shared with other skills, or split " +
    "between kinds of work without saying where; its own part is unknown — " +
    "never split, never a total, never added to attributed hours) — entries, " +
    "days, first and last worked day, " +
    "the evidence tier of the skill row and how the links came to be. " +
    "`practiceStatus` is `unavailable` when the journal could not be read " +
    "(unknown, never zero).",
  exposed: true,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: z.object({}).strict(),
  run: async (caller): Promise<ExecResult> => {
    // G4 bridge: the same workers-row core the web reads (readWorkerCoreRow).
    const workerRead = await readWorkerCoreRow(caller);
    if (!workerRead.ok) {
      return { ok: false, code: "unavailable", message: "Worker read failed." };
    }
    const worker = workerRead.value;
    if (!worker) {
      return {
        ok: false,
        code: "no_worker",
        message: "This account has no worker profile, so it has no Living CV skills.",
      };
    }

    // G4 bridge: THE canonical worker_skills core — the same rows every web
    // navigation reads through `getWorkerSkillRows` (and the web Living CV).
    const skillsRead = await readWorkerSkillRows(caller, worker.id);
    if (!skillsRead.ok) {
      return { ok: false, code: "unavailable", message: "Skills read failed." };
    }

    // P0-B parity: the Living CV chip's figures come from the ONE work
    // intelligence reader; MCP reads the same model, so a skill's hours are
    // the same number on the web, in the app and to an assistant. A failed
    // read is UNKNOWN (`practiceStatus: unavailable`), never zero (SEP-7).
    const wi = await loadWorkIntelligence(caller, worker.id).catch(() => null);
    const practiceBySlug = new Map((wi?.skills ?? []).map((sk) => [sk.slug, sk] as const));

    return {
      ok: true,
      data: {
        workerId: worker.id,
        practiceStatus: wi ? ("known" as const) : ("unavailable" as const),
        skills: skillsRead.value.map((r) => {
          const slug = r.skills?.slug ?? null;
          const sk = wi && slug ? (practiceBySlug.get(slug) ?? null) : null;
          return {
            skillId: r.skill_id,
            slug,
            verified: r.verified,
            source: r.source,
            verifiedAt: r.verified_at,
            practice: !wi
              ? null
              : sk
                ? {
                    attributedHours: sk.attributedHours,
                    confirmedHours: sk.confirmedHours,
                    involvedUnattributedHours: sk.sharedHours,
                    entries: sk.entries,
                    days: sk.days,
                    firstWorkedDay: sk.firstWorkedDay,
                    lastWorkedDay: sk.lastWorkedDay,
                    tier: sk.tier,
                    linkProvenance: sk.provenance,
                  }
                : {
                    attributedHours: 0,
                    confirmedHours: 0,
                    involvedUnattributedHours: 0,
                    entries: 0,
                    days: 0,
                    firstWorkedDay: null,
                    lastWorkedDay: null,
                    tier: null,
                    linkProvenance: null,
                  },
          };
        }),
      },
    };
  },
};

// ── journal.list ───────────────────────────────────────────────────────────

const journalListInput = z
  .object({
    cursor: z.string().max(128).refine((value) => decodeJournalCursor(value) !== null).optional(),
    limit: z.number().int().min(1).max(50).optional(),
    entryId: z.uuid().optional(),
  })
  .strict()
  .refine(({ entryId, cursor, limit }) => entryId === undefined || (cursor === undefined && limit === undefined), {
    message: "Pass entryId alone to select one entry.",
  });

const journalList: CapabilityDescriptor = {
  id: "journal.list",
  kind: "read",
  title: "My Work Journal entries",
  description:
    "The caller's own most recent Work Journal entries — the same live rows " +
    "the web journal page shows: entry text, creation time, recorded metrics " +
    "(including the work_date metric), and confirmation count. Newest first. " +
    "`limit` bounds the read (default 20, max 50); a page may carry fewer " +
    "live rows when entries were corrected. Pass nextCursor as cursor to read older entries. " +
    "Alternatively pass entryId alone to read one of your own live entries.",
  exposed: true,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: journalListInput,
  run: async (caller, input): Promise<ExecResult> => {
    const parsed = journalListInput.parse(input);
    // G4 bridge: THE canonical journal-list core — the exact read the web
    // journal page performs (v3 lifecycle select + legacy fallback).
    const options =
      parsed.entryId !== undefined
        ? { entryId: parsed.entryId }
        : { limit: parsed.limit ?? 20, cursor: parsed.cursor ?? null };
    const read = await listJournalEntries(caller, options);
    if (!read.ok) {
      return read.code === "no_worker"
        ? {
            ok: false,
            code: "no_worker_profile",
            message: "This account has no worker profile, so it has no Work Journal.",
          }
        : { ok: false, code: "unavailable", message: "Journal read failed." };
    }
    return {
      ok: true,
      data: {
        workerId: read.workerId,
        nextCursor: read.nextCursor,
        entries: read.entries.map((e) => ({
          entryId: e.id,
          text: e.original_text,
          createdAt: e.created_at,
          engagementContextId: e.engagement_context_id ?? null,
          metrics: (e.journal_entry_metrics ?? []).map((m) => ({
            slug: m.metric_slug,
            valueText: m.value_text,
            valueNumeric: m.value_numeric,
            unitSlug: m.unit_slug,
          })),
          // Employer-path decisions only (decision 0018): a client's acceptance
          // is not an employer confirmation.
          confirmations: withoutCounterpartyRows(e.journal_entry_confirmations).length,
        })),
      },
    };
  },
};

// ── journal.work_intelligence.get ──────────────────────────────────────────

const journalWorkIntelligenceInput = z
  .object({
    period: z.enum(WORK_PERIOD_KEYS).optional(),
  })
  .strict();

const journalWorkIntelligenceGet: CapabilityDescriptor = {
  id: "journal.work_intelligence.get",
  kind: "read",
  title: "My work in numbers",
  description:
    "What the caller's own Work Journal adds up to — the SAME figures the " +
    "web 'work in numbers' section shows, from the one work-time rule: hours, " +
    "confirmed hours, entries and days worked per period (today / 7 / 30 / " +
    "365 days / all, UTC calendar days ending today); per skill the hours it " +
    "can claim (attributed), the confirmed part, hours shared with other " +
    "skills (involvement — never a total), share of attributed hours, " +
    "entries, days, contexts, first and last worked day and a 30-day trend; " +
    "hours per kind of work with the part another party confirmed and its " +
    "`division` — the confirmed-hours step that kind of work has reached " +
    `(${CONFIRMED_HOURS_STEPS.join(" / ")} h; \`step\` null below the ` +
    "first), the next step and the hours left to it; one division per kind " +
    "of work, never combined across kinds of work, and `division` is null " +
    "(not stated) for a windowed period or a read that stopped short; and " +
    "`coverage` — how many entries the figures " +
    "rest on and whether a bounded read stopped short. `period` scopes the " +
    "skill and activity sections (default `all`); `scope` names it. No " +
    "score, rating or rank; nothing about other people or organizations.",
  exposed: true,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: journalWorkIntelligenceInput,
  run: async (caller, input): Promise<ExecResult> => {
    const parsed = journalWorkIntelligenceInput.parse(input);
    // G4 bridge: the same workers-row core the web reads (readWorkerCoreRow).
    const workerRead = await readWorkerCoreRow(caller);
    if (!workerRead.ok) {
      return { ok: false, code: "unavailable", message: "Worker read failed." };
    }
    const worker = workerRead.value;
    if (!worker) {
      return {
        ok: false,
        code: "no_worker_profile",
        message: "This account has no worker profile, so it has no Work Journal.",
      };
    }
    // THE one reader the section, the Living CV and the chat use — the
    // canonical journal-list read + the link read + the declared skills,
    // under the caller's own RLS. A failed read is UNKNOWN (unavailable),
    // never an empty model that reads as "no work" (SEP-7).
    const wi = await loadWorkIntelligence(caller, worker.id, {
      focus: parsed.period ?? "all",
    });
    if (!wi) {
      return { ok: false, code: "unavailable", message: "Work intelligence read failed." };
    }
    // The person's OWN figures only. The organization's hour ledger
    // (`organizationRecords`), context ids, and plausibility checks are
    // deliberately not exposed here — they name other parties' records.
    return {
      ok: true,
      data: {
        workerId: worker.id,
        scope: wi.scope,
        periods: wi.periods.map((p) => ({
          key: p.key,
          startIso: p.startIso,
          endIso: p.endIso,
          hours: p.hours,
          confirmedHours: p.confirmedHours,
          dayUnits: p.dayUnits,
          entries: p.entries,
          daysWorked: p.daysWorked,
        })),
        skills: wi.skills.map((sk) => ({
          slug: sk.slug,
          attributedHours: sk.attributedHours,
          confirmedHours: sk.confirmedHours,
          sharedHours: sk.sharedHours,
          share: sk.share,
          entries: sk.entries,
          days: sk.days,
          contexts: sk.contexts,
          firstWorkedDay: sk.firstWorkedDay,
          lastWorkedDay: sk.lastWorkedDay,
          trend: sk.trend,
          // P0-B parity with the Living CV: the evidence tier of the skill
          // row and how its links came to be (recognized / manual /
          // confirmed / unrecorded) — counts, never a person score.
          tier: sk.tier,
          linkProvenance: sk.provenance,
        })),
        activities: wi.activities.map((a) => ({
          key: a.key,
          hours: a.hours,
          // Decision 0035: the part another party confirmed, and the
          // division of THIS kind of work. A step is stated only from the
          // whole history: a window or a cut-short read gives none.
          confirmedHours: a.confirmedHours,
          division:
            wi.scope === "all" && !wi.coverage.truncated ? confirmedHoursStanding(a.confirmedHours) : null,
          share: a.share,
          entries: a.entries,
          lastWorkedDay: a.lastWorkedDay,
          trend: a.trend,
        })),
        coverage: {
          entriesRead: wi.coverage.entriesRead,
          truncated: wi.coverage.truncated,
          linksTruncated: wi.coverage.linksTruncated,
        },
      },
    };
  },
};

// ── journal.create_draft / journal.confirm ─────────────────────────────────
// (Confirmation wiring lives in ./confirmable — ONE minting/verification
// semantics for every bridged write capability, G4 tail wagon 1.)

// The confirmation token's state fingerprint is the caller's JOURNAL CHAIN
// HEAD (`journalChainFingerprint`, lib/journal/journal-chain-fingerprint) —
// the ONE fingerprint the conversation dispatcher binds `worker.log-work` to
// as well, so both transports' tokens are one-time against the same fact.

/**
 * A CONFIRMATION HASH MUST NOT DEPEND ON null-vs-absent. The draft side may
 * receive `siteName` as absent while the confirming client copies the
 * preview's explicit `null` back (that is exactly what an MCP model does) —
 * JSON drops the absent key and keeps the null one, so the same draft would
 * hash differently and every confirm would die as `input_mismatch`. Both
 * sides hash THIS normalized shape.
 */
function normalizedDraftForHash(draft: {
  engagementContextId: string;
  notes: string;
  workDate: string;
  siteName?: string | null;
  projectId?: string | null;
  voice?: { language: string; disclosureVersion: string } | null;
}): Record<string, unknown> {
  return {
    engagementContextId: draft.engagementContextId,
    notes: draft.notes,
    workDate: draft.workDate,
    siteName: draft.siteName ?? null,
    // The project the hours belong to ("none" = deliberately not project
    // work) is part of what the human confirmed, so it is part of the hash.
    projectId: draft.projectId ?? null,
    // Voice provenance is bound too, but only when stated: a typed draft's
    // hash is unchanged, and a confirm cannot add a voice label the draft
    // never carried (AI-3).
    ...(draft.voice ? { voice: { language: draft.voice.language, disclosureVersion: draft.voice.disclosureVersion } } : {}),
  };
}

/**
 * WHICH ENGAGEMENT CONTEXT — capability edition (§18 of the chat-first
 * audit: a user must never need an internal UUID to get value).
 *
 * `engagementContextId` is an internal id no external client can discover, so
 * the draft capability resolves it the SAME way the web work-log flow does:
 * the caller's own active professional contexts under their own RLS, decided
 * by the canonical rule hierarchy (`resolveEngagementContext`, rules W/B/C/D)
 * — with the SAME active-workspace signal the web surfaces pass (rule W, owner
 * P0 2026-10-29), resolved by the one transport-neutral workspace core.
 * On real ambiguity (rule C) it returns the labeled options and mints NO
 * token — the client must ask the human, exactly like the web flow. A
 * requested id that is NOT one of the caller's own contexts gets the same
 * labeled-options answer, never a token: the write core would refuse the
 * draft anyway, and a token for an unconfirmable draft is a lie in waiting.
 */
type DraftEngagementOutcome =
  | { kind: "selected"; id: string; label: string | null; activeWorkspaceNotice?: string | null }
  | {
      kind: "choice";
      reason: "ambiguous" | "unknown_requested_id";
      options: { id: string; label: string }[];
      activeWorkspaceNotice?: string | null;
    }
  | { kind: "refused"; result: ExecResult };

async function resolveDraftEngagementContext(
  caller: CapabilityCaller,
  workDate: string,
  requestedId: string | undefined,
): Promise<DraftEngagementOutcome> {
  const { data: rows, error } = await caller.supabase
    .from("engagement_contexts")
    .select(
      "id, relationship_slug, title, is_primary, organization_id, status, started_at, ended_at, organizations(display_name, legal_name, organization_type)",
    )
    .eq("profile_id", caller.userId)
    .eq("status", "active")
    .in("relationship_slug", [...PROFESSIONAL_HISTORY_RELATIONSHIPS])
    .order("is_primary", { ascending: false });
  if (error) {
    return {
      kind: "refused",
      result: { ok: false, code: "unavailable", message: "Engagement context read failed." },
    };
  }

  const tRelationships = await getTranslations({
    locale: caller.locale,
    namespace: "relationshipTypes",
  });
  const relationshipLabel = (slug: string): string =>
    tRelationships.has(slug) ? tRelationships(slug) : slug;
  const tJournal = await getTranslations({ locale: caller.locale, namespace: "journal" });

  type Row = {
    id: string;
    relationship_slug: string;
    title: string | null;
    is_primary: boolean | null;
    organization_id: string | null;
    status: string | null;
    started_at: string | null;
    ended_at: string | null;
    organizations: {
      display_name: string | null;
      legal_name: string | null;
      organization_type?: string | null;
    } | null;
  };

  // The ACTIVE WORKSPACE, from the one transport-neutral core (the same one
  // `context.list` reads). `identity: null` — a bearer token carries no
  // person/company signal, so an unset pointer stays personal and no
  // organization is inferred. A failed read is no signal: the rules then run
  // exactly as before.
  let activeOrganizationId: string | null = null;
  let actingWorkspace: { name: string; organizationType?: string } | null = null;
  try {
    const workspace = await resolveActiveWorkspaceForCaller(caller, null);
    activeOrganizationId = activeOrganizationOf(workspace);
    actingWorkspace = workspace.workspaces.find((w) => w.id === activeOrganizationId) ?? null;
  } catch {
    activeOrganizationId = null;
  }

  // The ONE choice order (owner P0 2026-10-29): the active workspace's
  // organization first, other organizations next, personal last.
  const contexts = orderContextsForChoice(
    (rows ?? []) as unknown as Row[],
    activeOrganizationId,
    (r) => r.organization_id,
  );

  // THE ONE LABEL COMPOSER (lib/journal/engagement-label.ts) — the same one
  // the journal composer and the web work-log selector use, so an MCP client
  // reads a context by the very name the person sees on the web. An
  // organization without a name says so ("Agency without a name · Owner"),
  // never its bare type or relationship alone — that read like a real choice.
  const labels = composeDistinctEngagementLabels(
    contexts.map((row) => ({
      orgName: orgDisplayName(row.organizations?.display_name, row.organizations?.legal_name),
      orgTypeLabel: row.organizations
        ? tJournal(
            `unnamedOrganization.${unnamedOrganizationKind(row.organizations.organization_type)}`,
          )
        : null,
      title: row.title,
      relationshipLabel: relationshipLabel(row.relationship_slug),
      personalEntryLabel: tJournal("personalEntry"),
      isPersonal: !row.organizations,
      startedAt: row.started_at,
    })),
  );
  const labelById = new Map<string, string>(contexts.map((row, i) => [row.id, labels[i]]));

  // An explicitly named context must be one of the caller's OWN — the real
  // ChatGPT write E2E (2026-08-30) showed a model fabricating a nil-UUID id,
  // and passing it through minted a confirmation token for a draft the write
  // core could never accept. A fabricated/foreign id gets the caller's real
  // labeled options back instead of a dead-end token.
  if (requestedId) {
    const named = contexts.find((r) => r.id === requestedId);
    if (named) {
      return {
        kind: "selected",
        id: requestedId,
        label: labelById.get(named.id) ?? null,
      };
    }
    if (contexts.length > 0) {
      return {
        kind: "choice",
        reason: "unknown_requested_id",
        options: contexts.map((r) => ({ id: r.id, label: labelById.get(r.id)! })),
      };
    }
    return {
      kind: "refused",
      result: {
        ok: false,
        code: "no_engagement_context",
        message:
          "The given engagementContextId does not belong to this account, and the account has no active work context to offer instead.",
      },
    };
  }

  const candidates: EngagementCandidate[] = contexts.map((r) => ({
    id: r.id,
    relationshipSlug: r.relationship_slug,
    organizationId: r.organization_id,
    status: r.status ?? "active",
    startedAt: r.started_at,
    endedAt: r.ended_at,
    isPrimary: r.is_primary === true,
  }));
  const resolution = resolveEngagementContext({
    candidates,
    workDay: workDate,
    activeOrganizationId,
  });
  // Acting for an organization with no recorded work relationship: said
  // plainly to the client (and so to the human), never silently omitted.
  const activeWorkspaceNotice = resolution.activeWorkspaceWithoutContext
    ? tJournal("activeWorkspaceNoRelationship", {
        org:
          actingWorkspace?.name ||
          tJournal(
            `unnamedOrganization.${unnamedOrganizationKind(actingWorkspace?.organizationType)}`,
          ),
      })
    : null;
  if (resolution.selectedId) {
    return {
      kind: "selected",
      id: resolution.selectedId,
      label: labelById.get(resolution.selectedId) ?? null,
      activeWorkspaceNotice,
    };
  }
  if (resolution.rule === "C") {
    const applicable = new Set(resolution.candidateIds);
    return {
      kind: "choice",
      reason: "ambiguous",
      options: contexts
        .filter((r) => applicable.has(r.id))
        .map((r) => ({ id: r.id, label: labelById.get(r.id)! })),
      activeWorkspaceNotice,
    };
  }
  return {
    kind: "refused",
    result: {
      ok: false,
      code: "no_engagement_context",
      message:
        "No active engagement context can hold this entry — the account has no usable work context.",
    },
  };
}

/** Capability-level draft input: `engagementContextId` becomes OPTIONAL here
 *  (and only here) — when absent the capability resolves it by the canonical
 *  rule hierarchy above. The conversation dispatcher's contract is untouched. */
const journalDraftInput = workerLogWorkSchema.extend({
  engagementContextId: z.uuid().optional(),
});

const journalCreateDraft: CapabilityDescriptor = {
  id: "journal.create_draft",
  kind: "draft",
  title: "Draft a Work Journal entry",
  description:
    "Validates a Work Journal entry and returns the exact preview that " +
    "would be saved, plus a one-time confirmation token. NOTHING is written. " +
    "engagementContextId may be omitted: the entry's work context is then " +
    "resolved from the caller's own active contexts, and on real ambiguity " +
    "the labeled options are returned so the user can choose by name. " +
    "Uses the same input contract as the web chat work-log form.",
  // Exposed since the journal-write extraction landed (owner-approved
  // 2026-08-29 §6): journal.confirm now performs the real canonical write,
  // so the draft it prepares leads somewhere true.
  exposed: true,
  // Read-only is HONEST here: a draft mints a token and writes NOTHING —
  // the write happens only in journal.confirm.
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: journalDraftInput,
  run: async (caller, input): Promise<ExecResult> => {
    const draft = journalDraftInput.parse(input);
    const engagement = await resolveDraftEngagementContext(
      caller,
      draft.workDate,
      draft.engagementContextId,
    );
    if (engagement.kind === "refused") return engagement.result;
    if (engagement.kind === "choice") {
      // NOTHING preselected, NO token minted — the client must ask the human,
      // exactly like the web work-log flow. Two ways here: real ambiguity
      // (rule C) or a requested id that is not one of the caller's own.
      return {
        ok: true,
        data: {
          status: "engagement_choice_required",
          options: engagement.options,
          ...(engagement.activeWorkspaceNotice
            ? { activeWorkspaceNotice: engagement.activeWorkspaceNotice }
            : {}),
          note:
            engagement.reason === "unknown_requested_id"
              ? "The given engagementContextId is not one of this account's active work contexts — nothing was drafted. Ask the user to choose one of these options, then draft again with the chosen engagementContextId."
              : "This entry could belong to more than one work context. Ask the user to choose, then draft again with the chosen engagementContextId.",
        },
      };
    }
    if (!draft.projectId) {
      const choices = await projectsToChooseFrom(caller.supabase, caller.userId, engagement.id);
      if (choices === "unavailable") {
        return {
          ok: false,
          code: "unavailable",
          message: "The worker's active projects could not be read, so it is not known whether these hours need one. Nothing was drafted — try again.",
        };
      }
      if (choices) {
        // NOTHING preselected, NO token minted — same shape as the
        // engagement choice. "none" answers "not project work".
        return {
          ok: true,
          data: {
            status: "project_required",
            options: choices.map((p) => ({ projectId: p.id, label: p.label })),
            note: 'This worker has more than one active project here. Ask the user which project these hours belong to (or "not project work", projectId "none"), then draft again with projectId.',
          },
        };
      }
    }
    const state = await journalChainFingerprint(caller);
    if (!state.ok) return state.result;
    const resolved = {
      engagementContextId: engagement.id,
      notes: draft.notes,
      workDate: draft.workDate,
      siteName: draft.siteName ?? null,
      projectId: draft.projectId ?? null,
      // Dictated text keeps its provenance through confirm (AI-3).
      ...(draft.voice ? { voice: draft.voice } : {}),
    };
    const token = mintCapabilityConfirmation({
      actionId: "journal.confirm",
      input: normalizedDraftForHash(resolved),
      userId: caller.userId,
      stateFingerprint: state.fingerprint,
    });
    return {
      ok: true,
      data: {
        preview: {
          workDate: resolved.workDate,
          siteName: resolved.siteName,
          notes: resolved.notes,
          engagementContextId: resolved.engagementContextId,
          projectId: resolved.projectId,
          ...(draft.voice ? { inputOrigin: "voice" } : {}),
          // The RESOLVED context, named — the human must SEE which context
          // the entry will land in before confirming (preselect-and-show,
          // never silently assign).
          engagementLabel: engagement.label,
        },
        confirmationToken: token,
        ...(engagement.activeWorkspaceNotice
          ? { activeWorkspaceNotice: engagement.activeWorkspaceNotice }
          : {}),
        note: "Nothing was saved. Confirming requires journal.confirm with this exact draft and token.",
      },
    };
  },
};

/** THE FormData mapping journal.confirm sends to the write core — one
 *  function, so the "already recorded" lookup compares exactly what the
 *  confirm writes (every signed field). */
function journalConfirmFields(
  locale: string,
  draft: z.infer<typeof workerLogWorkSchema>,
): Record<string, string> {
  // THE ONE mapping the chat's worker.log-work sends too (AI-3): the stated
  // time becomes time on the record (#1689) and a dictated entry keeps its
  // voice provenance.
  return logWorkFields(locale, draft);
}

/**
 * The entry a refused confirm's draft ALREADY became, as a confirm result —
 * or null. Only for a GENUINE token of this caller for this exact draft
 * (signature, input, user, TTL all verified; only the state moved or the
 * token was spent), and only when a live entry with the draft's exact
 * engagement, words, day and project was recorded after the token was
 * issued (`findConfirmedDraftEntry`). Writes no entry: the skill pipeline it
 * re-reads is idempotent (the create core's duplicate path does the same).
 */
async function alreadyRecordedEntry(
  caller: CapabilityCaller,
  draft: z.infer<typeof workerLogWorkSchema>,
  confirmationToken: string,
): Promise<ExecResult | null> {
  const issuedAtMs = capabilityTokenIssuedAt({
    actionId: "journal.confirm",
    token: confirmationToken,
    input: normalizedDraftForHash(draft),
    userId: caller.userId,
  });
  if (issuedAtMs === null) return null;
  const found = await alreadyRecordedJournalEntry(caller, journalConfirmFields(caller.locale, draft), issuedAtMs);
  if (!found) return null;
  const { entryId, skills } = found;
  return {
    ok: true,
    data: {
      entryId,
      // This confirm wrote nothing: the entry was recorded by the first call.
      alreadyRecorded: true,
      skills: {
        status: skills.status,
        added: skills.added,
        strengthened: skills.strengthened,
        reviewNeeded: skills.reviewNeeded,
        claimsSaved: skills.claimsSaved,
        cvUpdated: skills.cvUpdated,
      },
    },
  };
}

const journalConfirmInput = workerLogWorkSchema.extend({
  confirmationToken: z.string().min(10),
});

const journalConfirm: CapabilityDescriptor = {
  id: "journal.confirm",
  kind: "confirm",
  title: "Confirm a drafted Work Journal entry",
  description:
    "Verifies the confirmation token against the exact draft, then performs " +
    "the canonical append-only journal write as the caller.",
  // The former honest gate is CLOSED: the canonical write was extracted into
  // the transport-neutral `createJournalEntryCore` (owner-approved 2026-08-29
  // §6), so a verified draft now becomes the SAME append-only, hash-chained,
  // pipeline-awaited save the web composer performs — as the caller, under
  // the caller's RLS, with the identical FormData mapping the conversation
  // executor uses (worker-executors.ts "worker.log-work"). No fork.
  exposed: true,
  // A real write — but APPEND-ONLY (never destroys data) and one-time-token
  // gated, so a duplicate retry with the same arguments cannot write twice.
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: journalConfirmInput,
  run: async (caller, input): Promise<ExecResult> => {
    const parsed = journalConfirmInput.parse(input);
    const { confirmationToken, ...draft } = parsed;
    const state = await journalChainFingerprint(caller);
    if (!state.ok) return state.result;
    const verdict = await verifyCapabilityConfirmation({
      actionId: "journal.confirm",
      token: confirmationToken,
      // Same null-vs-absent normalization the draft hashed — see
      // normalizedDraftForHash.
      input: normalizedDraftForHash(draft),
      userId: caller.userId,
      currentStateFingerprint: state.fingerprint,
    });
    if (!verdict.ok) {
      // A retry after a lost response (mobile network drop, client timeout):
      // the single-use token was spent by the FIRST call, which did write.
      // Answer with that entry instead of "not saved — draft again", which
      // invited a second copy of the same day (P0-A 2026-10-30).
      const replay =
        verdict.reason === "stale_state"
          ? await alreadyRecordedEntry(caller, draft, confirmationToken)
          : null;
      if (replay) return replay;
      return {
        ok: false,
        code: "confirmation_rejected",
        message: `Confirmation token rejected (${verdict.reason}). Draft again.`,
      };
    }

    const t = await getTranslations({
      locale: caller.locale,
      namespace: "journal.errors",
    });
    const result = await createJournalEntryCore(
      { supabase: caller.supabase, userId: caller.userId, t },
      fd(journalConfirmFields(caller.locale, draft)),
    );
    if (!result.ok) {
      if (result.code === "project_required" && result.projects) {
        // The write core is the net: surface the choices, never a bare error.
        return {
          ok: true,
          data: {
            status: "project_required",
            options: result.projects.map((p) => ({ projectId: p.id, label: p.label })),
            note: "Nothing was saved. Ask the user which project, then draft again with projectId.",
          },
        };
      }
      return { ok: false, code: result.code, message: result.message };
    }
    return {
      ok: true,
      data: {
        entryId: result.entryId,
        // The REAL awaited pipeline outcome — read through, never invented.
        skills: {
          status: result.skills.status,
          added: result.skills.added,
          strengthened: result.skills.strengthened,
          reviewNeeded: result.skills.reviewNeeded,
          claimsSaved: result.skills.claimsSaved,
          cvUpdated: result.skills.cvUpdated,
        },
      },
    };
  },
};

// ── interest.express_draft / interest.express_confirm ──────────────────────
// G4 tail wagon 1: the FIRST schema'd conversation write bridged through the
// capability architecture. `conversationActionId` links both halves to
// `worker.express-interest` — same zod schema, same confirmation tier
// (important_write → draft/confirm), same state fingerprint, same domain
// core (`expressInterestCore`). No parallel implementation anywhere.

/** Capability-level draft input: `requestId` becomes OPTIONAL here (and only
 *  here) — when absent or unknown the caller's VISIBLE demands come back as
 *  labeled options, so no external client ever needs to invent a UUID
 *  (#1360 lesson, applied before the defect this time). */
const interestDraftInput = workerExpressInterestSchema.extend({
  requestId: z.uuid().optional(),
});

/** The confirmation hash must not depend on null-vs-absent `note` — the
 *  journal pair's normalizedDraftForHash lesson, same rule here. */
function normalizedInterestForHash(draft: {
  requestId: string;
  note?: string | null;
}): Record<string, unknown> {
  return { requestId: draft.requestId, note: draft.note ?? null };
}

/** Human label for a board row — approved facts only (role text, the safe
 *  approved company name, the safe location label). Never free text from a
 *  non-approved route. */
function demandOptionLabel(row: Record<string, unknown>): string {
  const role =
    typeof row.role_text === "string" && row.role_text.trim() !== ""
      ? row.role_text.trim()
      : String(row.id);
  const company = safeApprovedCompanyName(row);
  const location =
    typeof row.location_label === "string" && row.location_label.trim() !== ""
      ? row.location_label.trim()
      : typeof row.country === "string" && row.country.trim() !== ""
        ? row.country.trim()
        : null;
  const suffix = [company, location].filter((v): v is string => v !== null);
  return suffix.length > 0 ? `${role} — ${suffix.join(", ")}` : role;
}

const interestExpressDraft: CapabilityDescriptor = {
  id: "interest.express_draft",
  kind: "draft",
  conversationActionId: "worker.express-interest",
  title: "Draft expressing interest in a demand",
  description:
    "Validates expressing interest in a demand the caller can currently SEE " +
    "on their own opportunity board and returns a human-readable preview " +
    "plus a one-time confirmation token. NOTHING is sent or stored. " +
    "requestId may be omitted or unknown — the caller's visible demands " +
    "come back as labeled options to choose from. The signal is " +
    "internal-only: the demand's owner sees it on their own view; no email " +
    "or message leaves the platform.",
  exposed: true,
  // Read-only is HONEST: a draft reads the board and mints a token — the
  // write happens only in interest.express_confirm.
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: interestDraftInput,
  run: async (caller, input): Promise<ExecResult> => {
    const draft = interestDraftInput.parse(input);
    // THE board pipeline — the same visibility gate the write re-checks.
    const rows = await listVisibleDemandsForCaller(caller);
    if (rows === null) {
      return { ok: false, code: "unavailable", message: "Opportunity board read failed." };
    }
    const row = draft.requestId
      ? (rows.find((r) => String(r.id) === draft.requestId) ?? null)
      : null;
    if (!row) {
      if (rows.length === 0) {
        return {
          ok: false,
          code: "no_visible_demand",
          message:
            "No demands are visible to this account right now, so there is nothing to express interest in.",
        };
      }
      // Unknown, foreign, or omitted id — identical answer (no oracle):
      // the caller's own options, and NO token.
      return {
        ok: true,
        data: {
          status: "demand_choice_required",
          options: rows
            .slice(0, 20)
            .map((r) => ({ id: String(r.id), label: demandOptionLabel(r) })),
          note: "The given requestId is not one of the demands this account can see — nothing was drafted. Ask the user to choose one of these options, then draft again with the chosen id.",
        },
      };
    }

    // Eligibility: an account without a worker profile gets an honest
    // refusal, never a token for an unconfirmable draft.
    const workerRead = await readWorkerCoreRow(caller);
    if (!workerRead.ok) {
      return { ok: false, code: "unavailable", message: "Worker read failed." };
    }
    if (!workerRead.value) {
      return {
        ok: false,
        code: "no_worker_profile",
        message: "This account has no worker profile, so it cannot express interest.",
      };
    }

    const requestId = draft.requestId as string;
    // THE shared fingerprint — the same fact the conversation dispatcher
    // binds its confirmation to (lib/opportunities/interest).
    const fingerprint = await interestStateFingerprint(caller, requestId);
    const normalized = normalizedInterestForHash({ requestId, note: draft.note });
    const token = mintCapabilityConfirmation({
      actionId: "interest.express_confirm",
      input: normalized,
      userId: caller.userId,
      stateFingerprint: fingerprint,
    });
    return {
      ok: true,
      data: {
        preview: {
          requestId,
          demandLabel: demandOptionLabel(row),
          note: draft.note ?? null,
          // HONEST idempotency note: the domain treats a repeat express as a
          // snapshot refresh, and the human should know it is a repeat.
          alreadyExpressed: fingerprint === "interest:interested",
        },
        confirmationToken: token,
        note: "Nothing was sent. Confirming requires interest.express_confirm with this exact draft and token.",
      },
    };
  },
};

const interestConfirmInput = workerExpressInterestSchema.extend({
  confirmationToken: z.string().min(10),
});

const interestExpressConfirm: CapabilityDescriptor = {
  id: "interest.express_confirm",
  kind: "confirm",
  conversationActionId: "worker.express-interest",
  title: "Confirm expressing interest in a demand",
  description:
    "Verifies the confirmation token against the exact draft, then performs " +
    "the canonical express-interest write as the caller. Idempotent by " +
    "domain design: re-expressing refreshes the stored snapshot and keeps " +
    "the status. The demand's visibility is re-checked at write time.",
  exposed: true,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: interestConfirmInput,
  run: async (caller, input): Promise<ExecResult> => {
    const parsed = interestConfirmInput.parse(input);
    const { confirmationToken, ...draft } = parsed;
    const fingerprint = await interestStateFingerprint(caller, draft.requestId);
    const verdict = await verifyCapabilityConfirmation({
      actionId: "interest.express_confirm",
      token: confirmationToken,
      input: normalizedInterestForHash(draft),
      userId: caller.userId,
      currentStateFingerprint: fingerprint,
    });
    if (!verdict.ok) {
      return {
        ok: false,
        code: "confirmation_rejected",
        message: `Confirmation token rejected (${verdict.reason}). Draft again.`,
      };
    }

    // THE canonical core — the identical write the web chat confirmation and
    // the board button perform. Every precondition re-runs inside it.
    const result = await expressInterestCore(caller, {
      requestId: draft.requestId,
      note: draft.note ?? null,
    });
    if (result.kind !== "ok") {
      const code =
        result.kind === "no-worker"
          ? "no_worker_profile"
          : result.kind === "not-visible"
            ? "not_visible"
            : result.kind === "needs-migration"
              ? "needs_migration"
              : result.kind === "invalid"
                ? "invalid"
                : "unavailable";
      const message =
        result.kind === "not-visible"
          ? "That demand is not visible to this account (it may have closed)."
          : result.kind === "no-worker"
            ? "This account has no worker profile, so it cannot express interest."
            : result.kind === "needs-migration"
              ? "The interest signal store is not enabled on this environment."
              : result.kind === "invalid"
                ? "Invalid request."
                : "Express-interest failed.";
      return { ok: false, code, message };
    }
    return {
      ok: true,
      data: {
        status: result.status,
        // Where the richer UI shows the same fact (the action registry's
        // advanced route for worker.express-interest).
        structuredDestination: "/dashboard/opportunities",
      },
    };
  },
};

// ── context.switch ─────────────────────────────────────────────────────────

const contextSwitchInput = z
  .object({
    /** "personal", a workspace id, or an organization name from the
     *  caller's own memberships. */
    workspace: z.string().min(1).max(200),
  })
  .strict();

/**
 * WHICH WORKSPACES AM I IN — the READ half of the context pair.
 *
 * `context.switch` could already be made to list the options, by handing it a
 * value it cannot resolve. That is not a read: its `readOnlyHint` is false and
 * a strict MCP client is entitled to ask a human before every call to it. A
 * client that only wants to SHOW a person which workspaces they hold — the
 * mobile settings screen is the first — needs an answer it can fetch without
 * proposing a write.
 *
 * It opens NO new path. The list is `readWorkspaceMemberships`, the same
 * RLS-scoped sources behind the web workspace chip, `context.switch` and
 * `switchActiveWorkspaceCore`; the labels are the canonical builder, through
 * the same `workspaceLabeller` the switch uses. There is no second membership
 * source and no second set of names to drift.
 *
 * It reports the ACTIVE workspace as the durable pointer records it, so a
 * client can show which one a write would land in — the thing a phone could
 * not tell anyone before this existed. An open browser session may hold its
 * own in-session choice; that is stated rather than guessed at.
 */
const contextList: CapabilityDescriptor = {
  id: "context.list",
  kind: "read",
  title: "Which workspaces I hold",
  description:
    "The caller's own workspaces — their personal space and every " +
    "organization they are a member of — with the label a person actually " +
    "reads, and which one the DURABLE pointer currently makes active. " +
    "Membership as recorded; no derived authority and no score.",
  exposed: true,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: z.object({}).strict(),
  run: async (caller): Promise<ExecResult> => {
    // `resolveActiveWorkspaceForCaller` is THE transport-neutral core — its
    // own note says it exists so that "acting for organization X" means one
    // thing for the web session, this capability layer and mobile alike. It
    // returns the membership list AND the resolved pointer, so there is no
    // second read and no second resolution rule here.
    //
    // `identity: null` is correct for a bearer caller: it is the web session's
    // person/company signal, which a token does not carry. Its only effect is
    // the single-organization default for a COMPANY identity; withholding it
    // means an unset pointer resolves to the personal workspace rather than
    // inferring an organization this caller never chose.
    const { workspaces, activeWorkspaceId, pointerAvailable, membershipsComplete } =
      await resolveActiveWorkspaceForCaller(caller, null);
    // A SHORTER LIST IS NOT A SMALLER TRUTH. The three membership sources
    // degrade a failure to omitted rows, so without this an ordinary
    // PostgREST or RLS blip would answer `ok` with some of the caller's
    // organizations missing — and a person would read "these are your
    // workspaces" with no hedge at all. Refusing is the #1314 rule: absence
    // of an answer is never rendered as an answer of absence.
    if (membershipsComplete === false) {
      return {
        ok: false,
        code: "unavailable",
        message:
          "Your workspaces could not be read in full, so this list would be missing some. Nothing was changed.",
      };
    }
    const labelOf = await workspaceLabeller(caller.locale, workspaces);
    return {
      ok: true,
      data: {
        workspaces: workspaces.map((w) => ({
          id: w.id,
          label: labelOf(w),
          kind: w.kind,
          organizationType: w.kind === "organization" ? (w.organizationType ?? null) : null,
          relationship: w.relationship ?? null,
          active: w.id === activeWorkspaceId,
        })),
        activeWorkspaceId,
        // `pointerAvailable: false` means the owner-gated pointer migration is
        // unapplied on this environment, so `activeWorkspaceId` is the
        // RESOLVER's default rather than a recorded choice, and a bearer
        // client cannot switch. Saying so is the difference between a client
        // showing the truth and one showing a confident wrong answer about
        // where a write will land.
        pointerAvailable,
        note: pointerAvailable
          ? "This is the DURABLE pointer. An organization chosen here wins in every session; choosing personal here clears the durable pointer, and a browser that holds its own choice keeps it until switched there."
          : "No durable active-workspace pointer is recorded on this environment: the active workspace shown is the resolver's default, not a stored choice, and a bearer client cannot switch yet.",
      },
    };
  },
};

const contextSwitch: CapabilityDescriptor = {
  id: "context.switch",
  kind: "execute",
  title: "Switch my active workspace",
  description:
    "Switches the caller's DURABLE active-workspace pointer: an organization " +
    "chosen here wins in every session; choosing personal here clears the " +
    "durable pointer, and a browser that holds its own choice keeps it until " +
    "switched there. The caller's acting identity follows their relationship " +
    "to the workspace. " +
    "`workspace` is 'personal', a workspace id, or an organization name " +
    "from the caller's own memberships; an unknown or ambiguous value " +
    "returns the labeled options and switches NOTHING.",
  exposed: true,
  // A real write (the pointer row) — reversible, never destructive, and
  // repeating the same switch is a no-op.
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: contextSwitchInput,
  run: async (caller, input): Promise<ExecResult> => {
    const parsed = contextSwitchInput.parse(input);
    // G4 bridge: the SAME membership list the web workspace chip renders,
    // and the SAME switch core the web server actions run.
    //
    // The COMPLETE-aware read, because this capability SHOWS the list: on an
    // unresolvable value it answers `workspace_choice_required` with the
    // options a person then picks from. A degraded list is doubly wrong here —
    // a missing row can be the very reason the requested workspace failed to
    // match, so the person would be told their own workspace is not theirs and
    // handed a short list to choose from instead.
    const membershipRead = await readWorkspaceMemberships(caller);
    if (!membershipRead.complete) {
      return {
        ok: false,
        code: "unavailable",
        message:
          "Your workspaces could not be read in full, so nothing was switched and the options would be incomplete.",
      };
    }
    const memberships = membershipRead.workspaces;

    const labelOf = await workspaceLabeller(caller.locale, memberships);

    // Resolution is deliberately EXACT (id, the personal sentinel, or a
    // full case-insensitive name) — fuzzy sentence matching stays the web
    // chat's own presentation concern; anything else gets the options.
    const needle = parsed.workspace.trim().toLowerCase();
    const matches = memberships.filter(
      (w) =>
        w.id.toLowerCase() === needle ||
        (w.kind === "organization" && w.name.trim().toLowerCase() === needle),
    );
    if (matches.length !== 1) {
      return {
        ok: true,
        data: {
          status: "workspace_choice_required",
          options: memberships.map((w) => ({ id: w.id, label: labelOf(w) })),
          note: "The given workspace is not exactly one of the caller's own — nothing was switched. Ask the user to choose, then call again with the chosen workspace id.",
        },
      };
    }

    const target = matches[0];
    const result = await switchActiveWorkspaceCore(caller, target.id);
    if (!result.ok) {
      if (result.code === "needs-migration") {
        return {
          ok: false,
          code: "needs_migration",
          message:
            "The durable workspace pointer is not enabled on this environment, so a bearer client cannot switch yet. The web workspace switcher still works.",
        };
      }
      if (result.code === "not-member") {
        return {
          ok: false,
          code: "not_authorized",
          message: "Not a member of that workspace.",
        };
      }
      return { ok: false, code: "unavailable", message: "Workspace switch failed." };
    }
    // THE ACTING IDENTITY FOLLOWS THE WORKSPACE (owner program 2026-09-23,
    // d3) — through the SAME role core the web switch runs, from the SAME
    // verified membership row the switch core just accepted. Before this, a
    // switch here moved only the pointer, so the web session that read it
    // afterwards could act as an employer inside a workspace where the person
    // is an employee. A failed follow does not un-switch the pointer (it is the
    // truth now); it is reported, never hidden.
    const followed = await followWorkspaceRoleCore(caller, result.workspace);
    return {
      ok: true,
      data: {
        status: "switched",
        workspaceId: target.id,
        label: labelOf(target),
        durablePointer: true,
        actingRole: followed.ok ? followed.role : null,
        identityFollowed: followed.ok,
      },
    };
  },
};

// ── work_card.save draft → confirm (G4 tail wagon 2) ──────────────────────
//
// The worker's availability/location/salary card — the SAME
// `save_worker_card` RPC the web form and the chat `worker.save-work-card`
// form submit, through ONE domain core (`lib/worker/work-card-core`). The
// capability adds nothing of its own: partial saves stay the domain rule
// (an omitted field keeps its value), and the write happens only in the
// confirm leg after an explicit human confirmation.

/** Which of the card fields this draft actually provides — `undefined` means
 *  "keep the current value" and must survive the round trip untouched. */
const WORK_CARD_FIELDS = [
  "availabilityStatus",
  "availableFrom",
  "payUnit",
  "payBasis",
  "salaryMin",
  "salaryMax",
  "locationCountry",
  "preferredCountries",
] as const;

type WorkCardDraft = z.infer<typeof workerSaveWorkCardSchema>;

/** The pay is one statement: with a unit both figures are written, so a figure
 *  that is not sent is cleared, and the preview has to say so. */
function providedWorkCardFields(draft: WorkCardDraft): string[] {
  return WORK_CARD_FIELDS.filter(
    (f) => draft[f] !== undefined || (draft.payUnit != null && (f === "salaryMin" || f === "salaryMax")),
  );
}

/** The confirmation hash must not depend on null-vs-absent — absent fields
 *  are normalized to a sentinel that cannot collide with a real value, so
 *  "clear this field" (null) and "keep this field" (absent) stay DIFFERENT
 *  drafts (they are different writes). */
function normalizedWorkCardForHash(draft: WorkCardDraft): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of WORK_CARD_FIELDS) {
    out[f] = draft[f] === undefined ? "__keep__" : (draft[f] ?? null);
  }
  return out;
}

const workCardSaveDraft: CapabilityDescriptor = {
  id: "work_card.save_draft",
  kind: "draft",
  conversationActionId: "worker.save-work-card",
  title: "Draft a work-card update",
  description:
    "Validates an update to the caller's own work card (availability, " +
    "available-from date, pay expectation in euros with its unit (hour, day " +
    "or month; from and to replace the stored pay), location country, preferred " +
    "countries) and returns a preview of exactly what would change plus a " +
    "one-time confirmation token. NOTHING is saved. Omitted fields keep " +
    "their current values, and so does a field sent as null (the canonical " +
    "save keeps a null value), except the pay: with payUnit, salaryMin and " +
    "salaryMax replace the stored pay together and one that is missing or null " +
    "is cleared. To empty the preferred countries send an " +
    "empty list []. Confirming " +
    "requires work_card.save_confirm with this exact draft and token.",
  exposed: true,
  // Read-only is HONEST: the draft reads the current card and mints a token —
  // the write happens only in work_card.save_confirm.
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: workerSaveWorkCardSchema,
  run: async (caller, input): Promise<ExecResult> => {
    const draft = workerSaveWorkCardSchema.parse(input);
    const provided = providedWorkCardFields(draft);
    if (provided.length === 0) {
      return {
        ok: false,
        code: "nothing_to_save",
        message:
          "No card field was provided, so there is nothing to draft. Send at least one field.",
      };
    }
    const payUnit = draft.payUnit;
    if (payUnit != null && draft.salaryMin === undefined && draft.salaryMax === undefined) {
      return {
        ok: false,
        code: "pay_figures_missing",
        message: "A pay unit was sent without a figure. Send salaryMin and/or salaryMax with it; to clear the pay send both as null.",
      };
    }
    if (payUnit != null && ![draft.salaryMin, draft.salaryMax].every((n) => isStatedPayFigure(n ?? null, payUnit))) {
      return { ok: false, code: "invalid", message: `The figure is outside what a pay per ${payUnit} can be.` };
    }

    // Eligibility + current values through THE canonical workers-row core.
    const workerRead = await readWorkerCoreRow(caller);
    if (!workerRead.ok) {
      return { ok: false, code: "unavailable", message: "Worker read failed." };
    }
    if (!workerRead.value) {
      return {
        ok: false,
        code: "no_worker_profile",
        message: "This account has no worker profile, so it has no work card to update.",
      };
    }
    const current = workerRead.value;

    // The honest change preview — current recorded value → drafted value,
    // only for the fields this draft provides.
    const pay = statedPayOf(current);
    const currentByField: Record<string, unknown> = {
      availabilityStatus: current.availability_status,
      availableFrom: current.available_from,
      payUnit: pay?.unit ?? null,
      payBasis: current.pay_basis_preference,
      salaryMin: pay?.min ?? null,
      salaryMax: pay?.max ?? null,
      locationCountry: current.current_location_country,
      preferredCountries: current.preferred_countries,
    };
    const changes = provided.map((field) => ({
      field,
      from: currentByField[field] ?? null,
      to:
        field === "preferredCountries"
          ? normalizeCountryList(draft.preferredCountries ?? null)
          : field === "locationCountry"
            // The preview shows the ISO code the save will write; a typed
            // country that does not resolve is shown as typed — the save
            // itself refuses it (`location_country`), never truncates it.
            ? (normalizeCountry(draft.locationCountry) ?? draft.locationCountry?.trim() ?? null)
            : (draft[field as keyof WorkCardDraft] ?? null),
    }));

    const fingerprint = await workCardStateFingerprint(caller);
    const token = mintCapabilityConfirmation({
      actionId: "work_card.save_confirm",
      input: normalizedWorkCardForHash(draft),
      userId: caller.userId,
      stateFingerprint: fingerprint,
    });
    return {
      ok: true,
      data: {
        preview: { changes },
        confirmationToken: token,
        note: "Nothing was saved. Confirming requires work_card.save_confirm with this exact draft and token. Omitted fields keep their current values; with payUnit the whole pay is replaced, as the preview shows.",
      },
    };
  },
};

const workCardConfirmInput = workerSaveWorkCardFields.extend({
  confirmationToken: z.string().min(10),
});

const workCardSaveConfirm: CapabilityDescriptor = {
  id: "work_card.save_confirm",
  kind: "confirm",
  conversationActionId: "worker.save-work-card",
  title: "Confirm the work-card update",
  description:
    "Verifies the confirmation token against the exact draft, then performs " +
    "the canonical work-card save as the caller (the same save_worker_card " +
    "write path as the web form). Partial by design: omitted fields keep " +
    "their current values; with payUnit the whole stored pay is replaced.",
  exposed: true,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: workCardConfirmInput,
  run: async (caller, input): Promise<ExecResult> => {
    const parsed = workCardConfirmInput.parse(input);
    const { confirmationToken, ...draft } = parsed;
    const fingerprint = await workCardStateFingerprint(caller);
    const verdict = await verifyCapabilityConfirmation({
      actionId: "work_card.save_confirm",
      token: confirmationToken,
      input: normalizedWorkCardForHash(draft),
      userId: caller.userId,
      currentStateFingerprint: fingerprint,
    });
    if (!verdict.ok) {
      return {
        ok: false,
        code: "confirmation_rejected",
        message: `Confirmation token rejected (${verdict.reason}). Draft again.`,
      };
    }

    // THE canonical core — the identical write the web form performs. The
    // token's field set maps 1:1 (absent = keep, the core's own rule).
    const result = await saveWorkerCardCore(caller, {
      availabilityStatus: draft.availabilityStatus,
      availableFrom: draft.availableFrom,
      salaryMin: draft.salaryMin,
      salaryMax: draft.salaryMax,
      payUnit: draft.payUnit,
      payBasis: draft.payBasis,
      locationCountry: draft.locationCountry,
      preferredCountries: draft.preferredCountries ?? null,
    });
    if (!result.ok) {
      return {
        ok: false,
        code: result.code,
        message:
          result.code === "needs_migration"
            ? "The work-card store is not enabled on this environment."
            : (result.message ?? "Work-card save failed."),
      };
    }
    return {
      ok: true,
      data: {
        status: "saved",
        savedFields: providedWorkCardFields(draft),
        structuredDestination: "/dashboard/profile",
      },
    };
  },
};

// ── demand.create draft → confirm (G4 wagon 3) ────────────────────────────
//
// The employer's structured need onto the ONE canonical intake
// (`customer_requests`, doctrine §17) — the same `submitDemandRequestCore`
// write the web form and the chat `company.create-demand` action run,
// gated by the SAME employer-workspace chain (`requireEmployerCompanyForCaller`
// → `resolveEmployerCompanyCore`) the web resolves through. The capability
// "draft" is a token preview and persists NOTHING — the web chat's persisted
// `customer_requests` draft row (mode:"draft") stays a chat/web concern.

type DemandDraftInput = z.infer<typeof companyCreateDemandFields>;

const DEMAND_FIELDS = [
  "intent",
  "description",
  "role",
  "location",
  "skills",
  "urgency",
  "notes",
  "workType",
  "country",
  "teamSize",
  "accommodation",
  "transport",
  "opportunityType",
  // Bound by the token too: a confirm cannot swap in other dates or another
  // team split than the person saw in the draft.
  "startDate",
  "endDate",
  "teamCount",
  "perTeamSize",
] as const;

/** null-vs-absent must not change the hash for optional fields — absent and
 *  null both mean "not stated" to the canonical submit. */
/** The country as the person typed it — a code or a name in any supported
 *  language — resolved to ISO by the ONE canonical resolver, in the draft AND
 *  the confirm, so the token binds the resolved code both times. A name the
 *  resolver does not know stays as typed and is refused as `country_required`
 *  below: never a guessed market. */
function withResolvedCountry(draft: DemandDraftInput): DemandDraftInput {
  if (!draft.country) return draft;
  return { ...draft, country: resolveCountryCode(draft.country) ?? draft.country };
}

function normalizedDemandForHash(draft: DemandDraftInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of DEMAND_FIELDS) out[f] = draft[f] ?? null;
  return out;
}

const demandCreateDraft: CapabilityDescriptor = {
  id: "demand.create_draft",
  kind: "draft",
  conversationActionId: "company.create-demand",
  title: "Publish a need: workers or a subcontractor",
  description:
    "Drafts a NEED of the organization the caller is ACTING FOR (their active " +
    "workspace) and returns a human-readable preview naming that organization " +
    "plus a one-time confirmation token. NOTHING is created or sent. Four cases, " +
    "keep them apart: (1) looking for workers = intent hire_workers, " +
    "opportunityType employment / temporary_assignment / project_work / " +
    "internship / apprenticeship (or omitted); (2) looking for a subcontractor = " +
    "intent hire_workers, opportunityType subcontract or service_request (still a " +
    "need, shown to agencies and subcontractors); (3) offering this " +
    "organization's own people or teams as workforce = intent partner, no " +
    "opportunityType (partner together with opportunityType is refused as " +
    "intent_direction_conflict); (4) offering subcontracting services is NOT this " +
    "tool: use service_offering_create. `description` is the need in the " +
    "caller's own words (required) and `country` (required: ISO-3166 alpha-2 " +
    "code, or the country's name in any supported language, which is resolved " +
    "to the code, of the country where the work is; ASK the person when they " +
    "have not said it, never guess); role/location/skills/urgency/notes are " +
    "optional free text; workType/teamSize/accommodation/transport are " +
    "structured facts a board may later see. startDate/endDate (YYYY-MM-DD) and " +
    "teamCount × perTeamSize (teams of a stated size, only when they multiply " +
    "to teamSize) are kept only when the person stated them. Without a country " +
    "the draft returns missing: [\"country\"] and no token. Confirming requires " +
    "demand_create_confirm with this exact draft and token.",
  exposed: true,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: companyCreateDemandFields,
  run: async (caller, input): Promise<ExecResult> => {
    const draft = withResolvedCountry(companyCreateDemandFields.parse(input));
    // THE employer-workspace gate — same chain as the web (wagon 3 core).
    const employer = await requireEmployerCompanyForCaller(caller);
    if (!employer.ok) return demandContextRefusal(employer.reason);
    // OI-194: an offer (partner) carrying a demand-only field contradicts
    // itself. No token — the canonical core would refuse the confirm anyway,
    // and the caller must restate the direction, never have it guessed.
    if (isIntentDirectionConflict(draft.intent, draft.opportunityType)) {
      return {
        ok: false,
        code: "intent_direction_conflict",
        message: INTENT_DIRECTION_CONFLICT_MESSAGE,
      };
    }
    // No country, no token: the canonical submit refuses a need without one
    // (`country_required`), so the draft says what to ask before anything
    // could be confirmed. Never a guessed market.
    if (!draft.country || !isIsoCountry(draft.country.toUpperCase())) {
      return {
        ok: false,
        code: "country_required",
        missing: ["country"],
        message:
          "Ask the person which country the work is in and pass its ISO-3166 alpha-2 code as `country`. Nothing was drafted.",
      };
    }

    const fingerprint = await demandStateFingerprint(caller);
    const token = mintCapabilityConfirmation({
      actionId: "demand.create_confirm",
      input: normalizedDemandForHash(draft),
      userId: caller.userId,
      stateFingerprint: fingerprint,
    });
    return {
      ok: true,
      data: {
        preview: {
          actingFor: employer.organizationName,
          intent: draft.intent,
          role: draft.role ?? null,
          description: draft.description,
          teamSize: draft.teamSize ?? null,
          country: draft.country ?? null,
          workType: draft.workType ?? null,
          urgency: draft.urgency ?? null,
          startDate: draft.startDate ?? null,
          endDate: draft.endDate ?? null,
          teamCount: draft.teamCount ?? null,
          perTeamSize: draft.perTeamSize ?? null,
        },
        confirmationToken: token,
        note: "Nothing was created. Confirming requires demand.create_confirm with this exact draft and token; the demand will be created for the named organization.",
      },
    };
  },
};

const demandConfirmInput = companyCreateDemandFields.safeExtend({
  confirmationToken: z.string().min(10),
});

const demandCreateConfirm: CapabilityDescriptor = {
  id: "demand.create_confirm",
  kind: "confirm",
  conversationActionId: "company.create-demand",
  title: "Confirm publishing the need (workers or a subcontractor)",
  description:
    "Verifies the confirmation token against the exact draft, re-resolves " +
    "the caller's employer organization at write time, then performs the " +
    "canonical submit (status becomes 'submitted' on the one canonical " +
    "intake). intent hire_workers publishes a NEED (workers, or a " +
    "subcontractor with opportunityType subcontract / service_request); " +
    "intent partner publishes an OFFER of the organization's own people or " +
    "teams and is refused with an opportunityType (intent_direction_conflict). " +
    "Subcontracting services are offered with service_offering_create. NOT " +
    "idempotent by nature — the one-time token is what prevents a replay from " +
    "creating a second row.",
  exposed: true,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    // Honest: a demand submit is not idempotent; replay safety comes from the
    // one-time state-fingerprinted token, not from the write itself.
    idempotentHint: false,
    openWorldHint: false,
  },
  inputSchema: demandConfirmInput,
  run: async (caller, input): Promise<ExecResult> => {
    const parsed = demandConfirmInput.parse(input);
    const { confirmationToken, ...typed } = parsed;
    const draft = withResolvedCountry(typed);
    const fingerprint = await demandStateFingerprint(caller);
    const verdict = await verifyCapabilityConfirmation({
      actionId: "demand.create_confirm",
      token: confirmationToken,
      input: normalizedDemandForHash(draft),
      userId: caller.userId,
      currentStateFingerprint: fingerprint,
    });
    if (!verdict.ok) {
      return {
        ok: false,
        code: "confirmation_rejected",
        message: `Confirmation token rejected (${verdict.reason}). Draft again.`,
      };
    }

    // Employer context is re-resolved at WRITE time — a workspace switch
    // between draft and confirm must not create the demand for the old org
    // silently. (The fingerprint does not bind the org; this re-check plus
    // the preview's actingFor name is the honest contract.)
    const employer = await requireEmployerCompanyForCaller(caller);
    if (!employer.ok) return demandContextRefusal(employer.reason);

    const result = await submitDemandRequestCore(
      caller,
      employer,
      draft.intent,
      {
        description: draft.description,
        role: draft.role ?? undefined,
        location: draft.location ?? undefined,
        skills: draft.skills ?? undefined,
        urgency: draft.urgency ?? undefined,
        notes: draft.notes ?? undefined,
        workType: draft.workType ?? undefined,
        country: draft.country ?? undefined,
        teamSize: draft.teamSize ?? undefined,
        accommodation: draft.accommodation ?? undefined,
        transport: draft.transport ?? undefined,
        // The ONE mapper the chat uses too: opportunity type, start and end
        // day, team split. Absent when not stated; the canonical submit drops
        // a team that no longer explains teamSize.
        structuredV2: structuredV2FromDeclaredDemand(draft),
      },
    );
    if (!result.ok) {
      return {
        ok: false,
        code: result.code,
        message:
          result.code === "country_required"
            ? "The demand needs the country where the work is (ISO-3166 alpha-2 `country`). Nothing was created."
            : result.code === "intent_direction_conflict"
            ? INTENT_DIRECTION_CONFLICT_MESSAGE
            : result.code === "invalid_details"
            ? "The stated dates, team or opportunity type cannot be stored as they are. Nothing was created."
            : result.code === "needs_migration"
            ? "The demand intake is not enabled on this environment."
            : result.code === "no_company_context"
              ? "No employer company resolves for this caller."
              : result.code === "over_open_need_limit"
                ? result.next === "individual_plan"
                  ? "This organization has reached the active-position limit of its plan. Nothing was charged. Contact LabourMarket.ai."
                  : "This organization's free plan allows 1 active position. Close one, or activate the Organization plan in the organization account."
                : "Demand submit failed.",
      };
    }
    return {
      ok: true,
      data: {
        status: "submitted",
        requestId: result.requestId,
        actingFor: employer.organizationName,
        structuredDestination: "/dashboard/company",
      },
    };
  },
};


// ── workforce.availability ────────────────────────────────────────────────
//
// "Kas laisvas kitą savaitę?" — the FIRST of the owner's company questions to
// become an authorized canonical action rather than a chat-only answer.
//
// It is the SAME `whoIsAvailableCore` the chat calls, over the same three
// reads (roster, approved absences, committed work), under the caller's own
// RLS. That matters more here than anywhere: the defect this module carries a
// scar from was one surface disagreeing with another about who is free, and a
// second capacity implementation for agents would recreate it by construction.

const workforceAvailabilityInput = z.object({}).strict();

const workforceAvailability: CapabilityDescriptor = {
  id: "workforce.availability",
  kind: "read",
  title: "Who on my roster is free",
  description:
    "The caller's own active roster over the next 7 days, in three honest " +
    "states: free, committed (an accepted booking or an active project " +
    "assignment), or unavailable (approved leave — the reason is never " +
    "carried). COMMITTED IS NOT UNAVAILABLE: each row carries `constraint` " +
    "(none / commitment / hard_constraint) and `overridable`, because a " +
    "project booked A to B does not consume a person A to B — work runs at " +
    "variable rates and in parallel, so an overlap is a warning an authorized " +
    "actor may accept, not a refusal. Reports which of its inputs actually " +
    "answered, so an unread source is never presented as 'nobody is busy'. " +
    "Writes nothing.",
  exposed: true,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  inputSchema: workforceAvailabilityInput,
  run: async (caller): Promise<ExecResult> => {
    // The employer context is resolved by the caller's OWN chain — the same
    // gate the demand capabilities pass, never an id from the client.
    const employer = await requireEmployerCompanyForCaller(caller);
    if (!employer.ok) return demandContextRefusal(employer.reason);

    const result = await whoIsAvailableCore(employer.companyId, {
      supabase: caller.supabase,
      userId: caller.userId,
    });
    if (result.kind === "empty") {
      return {
        ok: true,
        data: {
          actingFor: employer.organizationName,
          rosterTotal: 0,
          rows: [],
          note: "This organization has no active roster members, so there is nobody to report on.",
        },
      };
    }
    if (result.kind !== "ok") {
      return result.kind === "no-company"
        ? demandContextRefusal("no-company-binding")
        : { ok: false, code: "unavailable", message: "The availability read failed." };
    }
    return {
      ok: true,
      data: {
        actingFor: employer.organizationName,
        from: result.from,
        to: result.to,
        rosterTotal: result.rosterTotal,
        rows: result.rows.map((r) => ({
          label: r.label,
          state: r.state,
          // WHAT KIND of thing this is, and whether a legitimate actor may go
          // ahead anyway. `committed` is real accepted work and is NOT a bar
          // to more: a project booked A→B does not consume a person A→B, so an
          // overlap is a warning to weigh, never an automatic refusal.
          constraint: r.constraint,
          overridable: r.overridable,
          notFreeUntil: r.unavailableUntil,
          committedTo: r.committedTo,
        })),
        // WHICH INPUTS ANSWERED. Reported rather than assumed: production
        // carried zero absence rows and three real commitments, so
        // "everybody is free" was once produced entirely from signals nobody
        // had checked. A client must be able to qualify the answer.
        absencesKnown: result.absencesKnown,
        commitmentsKnown: result.commitmentsKnown,
        structuredDestination: "/dashboard/company/planning",
      },
    };
  },
};

// ── the registry ───────────────────────────────────────────────────────────

const CAPABILITIES: readonly CapabilityDescriptor[] = [
  profileGet,
  livingCvSkillsGet,
  journalList,
  // The figures the section shows, for an authorized assistant (#1689,
  // lane B) — a read over the one reader, never a second derivation.
  journalWorkIntelligenceGet,
  journalCreateDraft,
  journalConfirm,
  // A worker corrects their OWN entry through the web journal's own
  // supersede (`journal-correction-capabilities.ts`, P0-A parity).
  ...JOURNAL_CORRECTION_CAPABILITIES,
  interestExpressDraft,
  interestExpressConfirm,
  workCardSaveDraft,
  workCardSaveConfirm,
  demandCreateDraft,
  demandCreateConfirm,
  contextList,
  contextSwitch,
  workforceAvailability,
  // Employer operations — what the organization needs, who it has, where
  // they work, what waits for its review — over the SAME cores and RPCs the
  // web company surfaces call (`employer-operations-capabilities.ts`).
  ...EMPLOYER_OPERATIONS_CAPABILITIES,
  // The counterparty of a worker's work (client / customer / contracting
  // party): list, read and decide the entries submitted to it, and the
  // worker's explicit submit - decision 0018, over the SAME core the web
  // queue uses (`counterparty-review-capabilities.ts`).
  ...COUNTERPARTY_REVIEW_CAPABILITIES,
  // A team assigned to a project / work object / task as ONE relationship:
  // draft -> confirm over the SAME core the web project page uses
  // (`team-assignment-capabilities.ts`, WRK-6).
  ...TEAM_ASSIGNMENT_CAPABILITIES,
  // The marketplace meeting point — candidate search and the shortlist over
  // the SAME scouting/shortlist cores the web page runs, plus the named
  // conditions that keep a person from being matchable or discoverable.
  ...MARKETPLACE_CAPABILITIES,
  // In-app conversations over the SAME core the web composer runs.
  ...MESSAGING_CAPABILITIES,
  // Real market companies in as DISCOVERED organizations (owner NULL) —
  // the marketplace_company_ingest capability only; import is never a claim.
  ...COMPANY_INGEST_CAPABILITIES,
  ...COMPANY_CLAIM_CAPABILITIES,
  // Organization evidence import — the FIFTEEN capabilities (thirteen steps;
  // attest and withdraw are each a draft→confirm pair) that give an
  // authorized assistant the same historical-import flow the web UI performs,
  // over the same domain core (`lib/organization-evidence/import-core.ts`).
  // Declared as a group because they are one flow, not fifteen unrelated
  // actions; each descriptor is still reviewed individually in its own file.
  ...EVIDENCE_IMPORT_CAPABILITIES,
  // Organization people ingestion — the roster half of the same architecture.
  // The evidence import READS the roster; this is what puts people on it, for
  // a company's employees, an agency's candidates and an institution's
  // learners alike. One flow (preview → answer → commit), one domain service
  // shared with the web import panel.
  ...PEOPLE_INGEST_CAPABILITIES,
  // The web chat's executable actions that had no capability yet, through the
  // ONE conversation dispatcher (same schema, role gate, tier, token and
  // executor as the web chat). Runs as the bearer caller via the bearer
  // caller scope. See conversation-action-bridge.ts.
  ...CONVERSATION_ACTION_BRIDGE_CAPABILITIES,
  // What the web chat already ANSWERS (calendar, conflicts, capacity, tasks,
  // stages, readiness, agency/client bridges, person reads), over the same
  // loaders, through the same bearer caller scope. See
  // workspace-read-capabilities.ts.
  ...WORKSPACE_READ_CAPABILITIES,
  // The web's typed canonical actions no earlier capability covered:
  // organization legal data, marketplace, commercial, bookings, notifications,
  // leave, hours review and reports. See domain-action-capabilities.ts.
  ...DOMAIN_ACTION_CAPABILITIES,
  // The PUBLIC vacancy board for a bearer client (the phone's Jobs screen,
  // 2026-10-16): the same read the website's /jobs page performs, in the same
  // anonymous projection. See public-jobs-capabilities.ts.
  ...PUBLIC_JOBS_CAPABILITIES,
  // Project FORECASTS (Stage 7, owner order 2026-10-24): the latest forecast
  // and its history for a managed project, and the organization's recompute
  // cadence (draft → confirm, administrators only, audited). See
  // forecast-capabilities.ts.
  ...FORECAST_CAPABILITIES,
  // What a person ASKS an assistant that had no named tool (owner P0, chat as
  // the one control layer): the one work history, the plan / subscription /
  // credit balance (read-only — no money operation exists on this door), and
  // the finder's own search over the caller's own records. See
  // account-history-read-capabilities.ts.
  ...ACCOUNT_HISTORY_READ_CAPABILITIES,
  // OI-195: the SUPPLY side answering another organization's need — browse
  // open needs, offer the organization itself, read the offers sent and the
  // negotiated terms, over the live board and the ONE dispatcher. See
  // organization-offer-capabilities.ts.
  ...ORGANIZATION_OFFER_CAPABILITIES,
  // Owner order 2026-12-19 (the conversation performs the action): recording
  // hours worked, draft → confirm, over the ONE core the web hours page runs
  // (`lib/work-hours/allocations-core.ts`). See work-hours-capabilities.ts.
  ...WORK_HOURS_CAPABILITIES,
];

export function listCapabilities(): readonly CapabilityDescriptor[] {
  return CAPABILITIES;
}

export function exposedCapabilities(): readonly CapabilityDescriptor[] {
  return CAPABILITIES.filter((c) => c.exposed);
}

/**
 * Validate and run one capability as `caller`. The ONLY execution path —
 * adapters translate protocol, they never reach a handler directly.
 */
export async function runCapability(
  id: string,
  caller: CapabilityCaller,
  rawInput: unknown,
): Promise<ExecResult> {
  const capability = CAPABILITIES.find((c) => c.id === id);
  if (!capability) {
    return { ok: false, code: "unknown_capability", message: `No capability "${id}".` };
  }
  const parsed = capability.inputSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      code: "invalid",
      message: parsed.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; "),
    };
  }
  try {
    return await capability.run(caller, parsed.data);
  } catch {
    // A thrown handler is an infrastructure fact, not a caller fact.
    return { ok: false, code: "unavailable", message: "Capability failed to run." };
  }
}
