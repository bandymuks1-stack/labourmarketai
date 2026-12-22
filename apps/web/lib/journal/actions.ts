"use server";

import "server-only";
import { createHash } from "node:crypto";
import { getTranslations } from "next-intl/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { recordEntrySkillDecision } from "@/lib/journal/entry-skill-retraction";
import { failedPipelineResult } from "@/lib/journal/skill-pipeline";
import {
  collectUnitSlugs,
  createJournalEntryCore,
  fragmentMetricRows,
  parseClockTime,
  parseFragments,
  parseRejectedSlugs,
  resolveEntryLanguage,
  resolveModuleMetricRows,
  runSkillPipeline,
  type CreateJournalEntryResult,
  type ParsedFragmentInput,
  type RpcMetricRow,
} from "@/lib/journal/journal-write-core";
import { MODULE_METRICS_FIELD } from "@/lib/journal/journal-module-fields";
import { checkWorkDate } from "@/lib/journal/work-date";
import { parseTypedNumber } from "@/lib/numbers/number-text";

// The write implementation and its whole vocabulary moved to
// `journal-write-core.ts` (owner-approved transport extraction, 2026-08-29
// §6) so the SAME save can run for a cookie session and a bearer caller.
// Existing import sites keep working through these type re-exports; the
// runtime behavior of every action in this file is unchanged.
export type {
  CreateJournalEntryResult,
  JournalSaveErrorCode,
} from "@/lib/journal/journal-write-core";

/** Request-locale translator over the `journal.errors` namespace — the same
 *  next-intl server pattern sibling actions use (e.g. skill-pipeline-actions,
 *  conversation/find-work), so every locale gets its OWN error copy instead
 *  of hardcoded Lithuanian. */
type Translator = Awaited<ReturnType<typeof getTranslations>>;

/**
 * Persist a reviewed work-journal entry (M1) — the WEB transport wrapper.
 *
 * Resolves the cookie session, then delegates to the ONE canonical write
 * (`createJournalEntryCore`), which is transport-neutral and also serves the
 * bearer boundary (the MCP/ChatGPT capability layer). The browser path is
 * behaviorally identical to the pre-extraction implementation: same
 * validation order, same error codes, same hash chain, same atomic RPC with
 * the same legacy fallback, same awaited skill pipeline, same revalidate.
 */
export async function createJournalEntry(
  formData: FormData,
): Promise<CreateJournalEntryResult> {
  const t = await getTranslations("journal.errors");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      ok: false,
      code: "not_authenticated",
      message: t("sessionExpired"),
    };
  }
  return createJournalEntryCore({ supabase, userId: user.id, t }, formData);
}

// ─────────────────────────────────────────────────────────────────────────
// v3 — correction / edit / delete lifecycle (migration 0018).
// ─────────────────────────────────────────────────────────────────────────

export type JournalLifecycleResult =
  | { ok: true }
  | { ok: false; code: JournalLifecycleErrorCode; message: string };

export type JournalLifecycleErrorCode =
  | "not_authenticated"
  | "entry_not_found"
  | "not_owner"
  | "already_confirmed"
  | "cannot_supersede_deleted"
  | "entry_superseded"
  | "rpc_unavailable"
  | "unknown_error";

/** Create a new entry that supersedes an existing one (v4 edit flow).
 *
 *  Routes through the `journal_entry_supersede` RPC from migration 0018.
 *  Pre-confirmation: the OLD row's `superseded_by` is set to the new id and
 *  the entries-list filter hides it. Post-confirmation: the new row's
 *  `correction_of` is set instead; the OLD row stays untouched and visible.
 *
 *  Shares the FormData contract with `createJournalEntry` — the composer can
 *  re-use the same submit code path with just `mode=supersede` + `old_id`.
 */
export async function supersedeJournalEntry(
  oldEntryId: string,
  formData: FormData,
): Promise<CreateJournalEntryResult> {
  const t = await getTranslations("journal.errors");
  if (!oldEntryId) {
    return {
      ok: false,
      code: "entry_insert_failed",
      message: t("missingOldEntryId"),
    };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      ok: false,
      code: "not_authenticated",
      message: t("sessionExpired"),
    };
  }

  const locale = resolveEntryLanguage(formData.get("locale"));
  const requestedEngagementId = String(formData.get("engagement_context_id") ?? "").trim();
  const siteName = String(formData.get("site_name") ?? "").trim();
  const workDirection = String(formData.get("work_direction") ?? "").trim();
  const quantityRaw = String(formData.get("quantity") ?? "").trim();
  const unitSlug = String(formData.get("unit_slug") ?? "square_meters").trim();
  const notes = String(formData.get("notes") ?? "").trim();
  const workDate = String(formData.get("work_date") ?? "").trim();
  const institutionName = String(formData.get("institution_name") ?? "")
    .trim()
    .slice(0, 200);
  const topic = String(formData.get("topic") ?? "").trim().slice(0, 500);
  const fragments = parseFragments(
    String(formData.get("fragments_json") ?? "") || null,
  );
  const rejectedSlugs = parseRejectedSlugs(
    String(formData.get("rejected_slugs_json") ?? ""),
  );
  // Unreadable text is NaN, so the check below refuses it.
  const quantity = quantityRaw === "" ? null : (parseTypedNumber(quantityRaw) ?? NaN);
  // The same time fields the create core reads (journal-write-core): the
  // entry-level quantity's provenance and the clock span. Before, an edit
  // turned an `ai_extracted` duration into the worker's input and dropped
  // the span's clock times (P0-A 2026-10-30).
  const quantitySource: RpcMetricRow["source"] =
    String(formData.get("quantity_source") ?? "") === "ai_extracted" ? "ai_extracted" : "worker_input";
  const workStart = parseClockTime(String(formData.get("work_start") ?? ""));
  const workEnd = parseClockTime(String(formData.get("work_end") ?? ""));
  const breakMinutesRaw = String(formData.get("break_minutes") ?? "").trim();
  const breakMinutes = /^\d{1,4}$/.test(breakMinutesRaw) ? Number(breakMinutesRaw) : null;
  const workTimeSource: RpcMetricRow["source"] =
    String(formData.get("work_time_source") ?? "") === "ai_extracted" ? "ai_extracted" : "worker_input";

  if (!requestedEngagementId) {
    return {
      ok: false,
      code: "engagement_required",
      message: t("engagementRequired"),
    };
  }
  if (!notes) {
    return {
      ok: false,
      code: "notes_required",
      message: t("notesRequired"),
    };
  }
  if (quantity !== null && (!Number.isFinite(quantity) || quantity < 0)) {
    return {
      ok: false,
      code: "quantity_invalid",
      message: t("quantityInvalid"),
    };
  }
  // A correction is still a FACT about work that happened (SEP-1): the same
  // date rule as the create path (independent review of #2432, 2026-10-16 —
  // an edit could set a future or malformed work_date past J-1).
  const workDateCheck = checkWorkDate(workDate, { requireDate: false, rejectFuture: true });
  if (workDateCheck) {
    return {
      ok: false,
      code: workDateCheck.code,
      message: t(
        workDateCheck.code === "work_date_required"
          ? "workDateRequired"
          : workDateCheck.reason === "future"
            ? "workDateFuture"
            : "workDateInvalid",
      ),
    };
  }

  // Stale-chain guard (post-merge review P1): the `journal_entry_supersede`
  // RPC does not refuse an already-superseded old entry, so a stale client
  // (second tab, old `?editing=` deep link, drawer left open across a
  // refresh) could stamp `superseded_by` on the SAME entry twice — forking
  // the chain into duplicate live entries. Refuse here, under the caller's
  // own RLS (a foreign entry reads as not found). The RPC-level raise is an
  // owner-gated migration follow-up; this closes every app path today.
  const { data: oldEntry } = await supabase
    .from("journal_entries")
    .select("id, superseded_by, deleted_at, original_text, original_language, engagement_context_id")
    .eq("id", oldEntryId)
    .maybeSingle();
  if (!oldEntry) {
    return {
      ok: false,
      code: "entry_insert_failed",
      message: t("oldEntryNotFound"),
    };
  }
  if (oldEntry.superseded_by || oldEntry.deleted_at) {
    return {
      ok: false,
      code: "entry_superseded",
      message: t("entrySupersededElsewhere"),
    };
  }

  // A record of an ENDED relationship is corrected in its own context
  // (owner decision 2026-11-18, former employer option A; R2 P3-4): the
  // correction stays with that organization's history, and nothing from the
  // personal journal or another organization moves into it. The database
  // holds the same rule (journal_entries_successor_context_v1 refuses any
  // other context; journal_entries_ancestor_context_v1 sets it on a
  // correction of a confirmed record), so this only spares the person a refusal.
  const oldContextId = (oldEntry as { engagement_context_id?: string | null }).engagement_context_id ?? null;
  let engagementId = requestedEngagementId;
  if (oldContextId && oldContextId !== requestedEngagementId) {
    const { data: oldContext } = await supabase
      .from("engagement_contexts")
      .select("status")
      .eq("id", oldContextId)
      .maybeSingle();
    if (oldContext?.status === "ended") engagementId = oldContextId;
  }

  // Pre-validate unit_slug just like the create path so the worker sees
  // a precise reason on un-migrated DBs.
  const unitSlugsToCheck = collectUnitSlugs({ quantity, unitSlug, fragments });
  if (unitSlugsToCheck.size > 0) {
    const { data: knownUnits } = await supabase
      .from("productivity_units")
      .select("slug")
      .in("slug", [...unitSlugsToCheck]);
    const known = new Set((knownUnits ?? []).map((r) => r.slug));
    const missing = [...unitSlugsToCheck].filter((s) => !known.has(s));
    if (missing.length > 0) {
      return {
        ok: false,
        code: "unit_slug_unknown",
        message: t("unitSlugUnknown", { units: missing.join(", ") }),
      };
    }
  }

  let professionId: string | null = null;
  if (workDirection) {
    const { data: prof } = await supabase
      .from("professions")
      .select("id")
      .eq("slug", workDirection)
      .maybeSingle();
    professionId = prof?.id ?? null;
  }

  const originalText = notes;
  // The language of the WORDS, not of the screen: when the words are the
  // stored ones (a date / site / hours correction), they keep the language
  // they were recorded in. The request locale labelled them before, so a
  // Russian entry corrected from an English screen read as English
  // everywhere (export, recognition) — P0-A 2026-10-30. New words still
  // take the request locale (the composer has no other signal).
  const storedText = (oldEntry as { original_text?: string | null }).original_text ?? null;
  const storedLanguage = (oldEntry as { original_language?: string | null }).original_language ?? null;
  const originalLanguage =
    storedText !== null && storedLanguage && storedText.trim() === originalText
      ? storedLanguage
      : locale.slice(0, 2);
  const hashSelf = createHash("sha256")
    .update(
      [
        user.id,
        engagementId,
        originalText,
        locale,
        "supersede:" + oldEntryId,
        new Date().toISOString(),
      ].join("|"),
    )
    .digest("hex");

  const hasStructured =
    quantity !== null || workDirection !== "" || fragments.length > 0;

  // Owner §12 — module fields ride the supersede exactly as the create:
  // accepted by the engagement's own composition, one metric row each. An
  // edit that re-sends the preloaded values keeps them; a refused slug
  // fails the save before any write, with every edit still in the form.
  const moduleRows = await resolveModuleMetricRows(
    supabase,
    t,
    engagementId,
    String(formData.get(MODULE_METRICS_FIELD) ?? ""),
    user.id,
  );
  if (!moduleRows.ok) return moduleRows;

  const metrics = [
    ...buildMetricsForSave({
      workDirection,
      siteName,
      quantity,
      unitSlug,
      workDate,
      institutionName,
      topic,
      fragments,
      quantitySource,
    }),
    ...(workStart ? [{ metric_slug: "work_start", value_text: workStart, source: workTimeSource }] : []),
    ...(workEnd ? [{ metric_slug: "work_end", value_text: workEnd, source: workTimeSource }] : []),
    ...(breakMinutes !== null
      ? [{ metric_slug: "break_minutes", value_numeric: breakMinutes, unit_slug: "minutes", source: workTimeSource }]
      : []),
    ...moduleRows.rows,
  ];

  // Slugs the worker EXPLICITLY selected in this save (compact-editor rows
  // only — see ParsedFragmentInput.selected). Slug-shaped values only — the
  // RPC re-validates every survivor against the ACTIVE taxonomy and fails the
  // WHOLE transaction on an unknown slug, so a "successful save" can never
  // silently drop a selection.
  const selectedSlugs = [
    ...new Set(
      fragments
        .filter((f) => f.selected === true)
        .map((f) => f.activitySlug ?? null)
        .filter(
          (s): s is string =>
            typeof s === "string" && SELECTED_SLUG_RE.test(s),
        ),
    ),
  ].slice(0, 50);

  // Atomic supersede (post-#840 review P1 repair): ONE transaction locks the
  // old row, refuses stale/concurrent saves (`entry_superseded`), creates the
  // new entry + metrics, carries decision markers and non-rederivable skill
  // links, and persists the selected taxonomy evidence (worker_skills
  // verified=false + journal_entry_skills). Any required-write failure rolls
  // back everything — success here means the entire requested edit is durable.
  const rpcParams = {
    p_old_entry_id: oldEntryId,
    p_engagement_context_id: engagementId,
    p_entry_type_slug: hasStructured ? "hybrid" : "freeform",
    p_profession_id: professionId,
    p_original_text: originalText,
    p_original_language: originalLanguage,
    p_hash_self: hashSelf,
    p_visibility_scope: "closed",
    p_metrics: metrics,
    p_selected_slugs: selectedSlugs,
    p_rejected_slugs: rejectedSlugs,
  };
  const { data: newEntryId, error } = await (
    supabase.rpc as unknown as (
      fn: string,
      params: typeof rpcParams,
    ) => Promise<{
      data: string | null;
      error: { code?: string; message?: string } | null;
    }>
  )("journal_entry_supersede_v2", rpcParams);

  if (error || typeof newEntryId !== "string") {
    const errText = `${error?.message ?? ""} ${error?.code ?? ""}`.toLowerCase();
    if (
      errText.includes("invalid_skill_slug") ||
      errText.includes("skill_slug_unknown")
    ) {
      // The whole transaction rolled back — nothing was saved, the form keeps
      // every edit. Honest failure beats silently dropping the selection.
      return {
        ok: false,
        code: "skill_selection_invalid",
        message: t("skillSelectionInvalid"),
      };
    }
    const mapped = mapJournalRpcError(
      error ?? { code: undefined, message: undefined },
      t,
    );
    if (mapped) {
      // mapped is JournalLifecycleResult; convert to CreateJournalEntryResult.
      if (mapped.ok) {
        // Defensive path (mapJournalRpcError never returns ok today): the
        // pipeline did not run for the old entry — report that honestly.
        return { ok: true, entryId: oldEntryId, skills: failedPipelineResult() };
      }
      return {
        ok: false,
        code: mapped.code === "entry_superseded" ? "entry_superseded" : "entry_insert_failed",
        message: mapped.message,
      };
    }
    return {
      ok: false,
      code: "entry_insert_failed",
      message: t("updateFailed", {
        reason: error?.message ?? t("unknownReason"),
      }),
    };
  }

  // A slug the person EXPLICITLY added or re-ticked in this edit (never a
  // preloaded row an untouched re-save carries) supersedes an
  // earlier dispute of it in the entry's chain: recorded as their later
  // decision BEFORE the pipeline applies chain-wide decisions (otherwise the
  // predecessor's rejection would withdraw the link they just chose). A
  // no-op where nothing was disputed (entry-skill-retraction.ts).
  const reselectedSlugs = [
    ...new Set(
      fragments
        .filter((f) => f.selected === true && f.reselected === true)
        .map((f) => f.activitySlug ?? null)
        .filter((s): s is string => typeof s === "string" && selectedSlugs.includes(s)),
    ),
  ];
  for (const slug of reselectedSlugs) {
    const recorded = await recordEntrySkillDecision(supabase, newEntryId, slug, "reaffirmed");
    if (!recorded) {
      console.error("[journal] re-selection decision not recorded", { entry: newEntryId });
    }
  }

  // P0 Track B: run the canonical pipeline for the NEW entry id with the new
  // text — pipeline idempotency (ignore-duplicate upserts + metric dedupe)
  // makes an edit/re-save safe to reprocess.
  const skills = await runSkillPipeline({
    entryId: newEntryId,
    text: originalText,
    locale,
    excludeSlugs: rejectedSlugs,
  });
  revalidatePath(`/${locale}/dashboard/journal`);
  return { ok: true, entryId: newEntryId, skills };
}

/** Slug shape accepted from the client before any DB lookup — mirrors the
 *  pipeline actions' SLUG_RE. The RPC re-validates server-side; this filter
 *  just keeps junk out of the request payload. */
const SELECTED_SLUG_RE = /^[a-z0-9_-]{1,64}$/;

/** Shared metric-row builder used by both `createJournalEntry` and
 *  `supersedeJournalEntry`. Keeps the field semantics identical across
 *  both code paths so an edit can't silently drop institution/topic/
 *  fragment metadata that a create would have persisted. */
function buildMetricsForSave(args: {
  workDirection: string;
  siteName: string;
  quantity: number | null;
  unitSlug: string;
  workDate: string;
  institutionName: string;
  topic: string;
  fragments: ParsedFragmentInput[];
  /** Provenance of the entry-level quantity (default: the worker's input). */
  quantitySource?: RpcMetricRow["source"];
}): RpcMetricRow[] {
  const {
    workDirection,
    siteName,
    quantity,
    unitSlug,
    workDate,
    institutionName,
    topic,
    fragments,
  } = args;
  return [
    ...(workDirection
      ? [
          {
            metric_slug: "work_direction",
            value_text: workDirection,
            source: "worker_input" as const,
          },
        ]
      : []),
    ...(siteName
      ? [
          {
            metric_slug: "site_name",
            value_text: siteName,
            source: "worker_input" as const,
          },
        ]
      : []),
    ...(quantity !== null
      ? [
          {
            metric_slug: "quantity",
            value_numeric: quantity,
            unit_slug: unitSlug,
            source: args.quantitySource ?? ("worker_input" as const),
          },
        ]
      : []),
    ...(workDate
      ? [
          {
            metric_slug: "work_date",
            value_text: workDate,
            source: "worker_input" as const,
          },
        ]
      : []),
    ...(institutionName
      ? [
          {
            metric_slug: "institution_name",
            value_text: institutionName,
            source: "worker_input" as const,
          },
        ]
      : []),
    ...(topic
      ? [
          {
            metric_slug: "topic",
            value_text: topic,
            source: "worker_input" as const,
          },
        ]
      : []),
    // ONE builder with the create path — each fragment keeps its own
    // provenance (#1689: this copy hardcoded `worker_input`)
    ...fragmentMetricRows(fragments),
  ];
}

/** Soft-delete a journal entry the caller owns AND that no external party
 *  has confirmed yet. Calls the `journal_entry_soft_delete` RPC from 0018.
 *  Returns a tagged result so the UI can render a precise reason. */
export async function softDeleteJournalEntry(
  entryId: string,
  // Kept for call-site stability; revalidation moved to restore (see below).
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _locale: string,
): Promise<JournalLifecycleResult> {
  const t = await getTranslations("journal.errors");
  if (!entryId) {
    return {
      ok: false,
      code: "entry_not_found",
      message: t("entryNotFound"),
    };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      ok: false,
      code: "not_authenticated",
      message: t("sessionExpired"),
    };
  }

  const { error } = await (
    supabase.rpc as unknown as (
      fn: string,
      params: { p_entry_id: string },
    ) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>
  )("journal_entry_soft_delete", { p_entry_id: entryId });

  if (error) {
    const mapped = mapJournalRpcError(error, t);
    if (mapped) return mapped;
    return {
      ok: false,
      code: "unknown_error",
      message: t("deleteFailed", { reason: error.message ?? t("unknownReason") }),
    };
  }

  // Deliberately NO revalidatePath here (user-journey repair v1): the row
  // component swaps to an inline "removed — restore?" placeholder, and a
  // revalidate would unmount that undo affordance mid-interaction. The list
  // query filters deleted entries server-side on the next real navigation.
  return { ok: true };
}

/** Restore a soft-deleted journal entry the caller owns (undo of
 *  softDeleteJournalEntry). Calls the `journal_entry_restore` RPC
 *  (20260712120000). Idempotent server-side; refuses superseded entries.
 *  Returns a tagged result so the UI can render a precise, honest reason —
 *  including the environment where the RPC is not applied yet. */
export async function restoreJournalEntry(
  entryId: string,
  locale: string,
): Promise<JournalLifecycleResult> {
  const t = await getTranslations("journal.errors");
  if (!entryId) {
    return {
      ok: false,
      code: "entry_not_found",
      message: t("entryNotFound"),
    };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      ok: false,
      code: "not_authenticated",
      message: t("sessionExpired"),
    };
  }

  const { error } = await (
    supabase.rpc as unknown as (
      fn: string,
      params: { p_entry_id: string },
    ) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>
  )("journal_entry_restore", { p_entry_id: entryId });

  if (error) {
    const mapped = mapJournalRpcError(error, t);
    if (mapped) return mapped;
    return {
      ok: false,
      code: "unknown_error",
      message: t("restoreFailed", { reason: error.message ?? t("unknownReason") }),
    };
  }

  // Universal pipeline lifecycle rule: a RESTORED entry re-enters the
  // recognition loop (idempotent; a pipeline failure never fails the restore).
  const { data: restored } = await supabase
    .from("journal_entries")
    .select("id, original_text")
    .eq("id", entryId)
    .maybeSingle();
  if (restored?.id) {
    await runSkillPipeline({
      entryId: restored.id,
      text: (restored.original_text as string | null) ?? "",
      locale,
      excludeSlugs: [],
    });
  }

  revalidatePath(`/${locale}/dashboard/journal`);
  return { ok: true };
}

function mapJournalRpcError(
  err: {
    code?: string;
    message?: string;
  },
  t: Translator,
): JournalLifecycleResult | null {
  // Postgres RAISE EXCEPTION lands in `message`; PostgREST also surfaces
  // SQLSTATE in `code` when available. We pattern-match the message body
  // so we don't depend on PostgREST passing the SQLSTATE unchanged.
  const text = `${err.message ?? ""} ${err.code ?? ""}`.toLowerCase();
  if (/pgrst202|create_journal|create_journal_entry|function/.test(text) &&
      /could not find|does not exist|undefined function/.test(text)) {
    return {
      ok: false,
      code: "rpc_unavailable",
      message: t("rpcUnavailable"),
    };
  }
  if (text.includes("entry_not_found")) {
    return {
      ok: false,
      code: "entry_not_found",
      message: t("entryNotFoundMaybeDeleted"),
    };
  }
  if (text.includes("not_owner")) {
    return {
      ok: false,
      code: "not_owner",
      message: t("notOwner"),
    };
  }
  if (text.includes("already_confirmed_use_correction_request")) {
    return {
      ok: false,
      code: "already_confirmed",
      message: t("alreadyConfirmed"),
    };
  }
  if (text.includes("cannot_supersede_deleted")) {
    return {
      ok: false,
      code: "cannot_supersede_deleted",
      message: t("cannotSupersedeDeleted"),
    };
  }
  if (text.includes("entry_superseded_cannot_restore")) {
    return {
      ok: false,
      code: "entry_superseded",
      message: t("cannotRestoreSuperseded"),
    };
  }
  // W0 restore hardening: a competing live correction of the same original
  // already exists — restoring would show two versions of the same work.
  if (text.includes("correction_conflict_cannot_restore")) {
    return {
      ok: false,
      code: "entry_superseded",
      message: t("cannotRestoreCorrectionConflict"),
    };
  }
  // W0 atomic supersede: the RPC row-lock rejected a stale/concurrent save.
  // Checked AFTER the `_cannot_restore` variant (that text contains this one).
  if (text.includes("entry_superseded")) {
    return {
      ok: false,
      code: "entry_superseded",
      message: t("entrySupersededElsewhere"),
    };
  }
  return null;
}
