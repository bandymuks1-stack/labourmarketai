import "server-only";

import { confirmCvWorkHistoryAction } from "@/lib/profile/cv-section-import-actions";
import { saveWorkerLanguageAction } from "@/lib/worker/worker-languages-actions";
import { upsertWorkerDocumentAction } from "@/lib/documents/document-actions";
import { saveWorkerCardAction } from "@/lib/worker/work-card-actions";
import { saveWorkerAvailabilityPrefsAction } from "@/lib/worker/availability-prefs-actions";
import { saveWorkerEducationAction } from "@/lib/worker/worker-education-actions";
import { saveWorkerAchievementAction } from "@/lib/worker/worker-achievements-actions";
import { respondBookingAction } from "@/lib/booking/booking-actions";
import { acceptInvitationByIdAction } from "@/lib/invitations/actions";
import { acceptWorkerInvitationAction } from "@/lib/worker/invitation-actions";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { expressInterestAction } from "@/lib/opportunities/interest-actions";
import { createJournalEntry } from "@/lib/journal/actions";
import { logWorkFields } from "@/lib/journal/log-work-fields";
import type { JournalSkillPipelineResult } from "@/lib/journal/skill-pipeline";
import { z } from "zod";

import {
  WORKER_ACTION_SCHEMAS,
  type WorkerActionId,
} from "@/lib/conversation/worker-schemas";
import {
  fd,
  mapKind,
  type ExecCtx,
  type ExecResult,
} from "@/lib/conversation/executor-contract";

/**
 * Worker executors (Phase B). Each is a THIN adapter that validates nothing new
 * of its own — the dispatcher already validated with the zod schema — and
 * delegates to the EXISTING canonical server action / RPC, then normalizes the
 * various native result shapes ({ok,code} / {kind} / throws) into one contract.
 *
 * These NEVER touch the DB directly and NEVER re-implement domain logic; the
 * real write, authorization (RLS + the canonical RPC), and audit stay put.
 *
 * The shared result contract + adapter helpers live in `executor-contract.ts`
 * (one convention for both executor maps); re-exported here for the existing
 * importers.
 */

export type { ExecCtx, ExecResult } from "@/lib/conversation/executor-contract";

type Infer<Id extends WorkerActionId> = z.infer<(typeof WORKER_ACTION_SCHEMAS)[Id]>;

// Frozen: the dispatcher indexes this record with a user-controlled action id
// (behind an own-property guard) — the record itself must never be mutable.
export const WORKER_EXECUTORS: {
  readonly [Id in WorkerActionId]: (input: Infer<Id>, ctx: ExecCtx) => Promise<ExecResult>;
} = Object.freeze({
  "worker.add-work-history": async (input) => {
    const r = await confirmCvWorkHistoryAction({
      title: input.title,
      relationship: input.relationship,
      startYear: input.startYear,
      endYear: input.endYear ?? null,
      start: { year: input.startYear, month: input.startMonth ?? null, day: null },
      end: input.isCurrent
        ? null
        : input.endYear != null
          ? { year: input.endYear, month: input.endMonth ?? null, day: null }
          : null,
      isCurrent: input.isCurrent,
    });
    return r.ok ? { ok: true } : { ok: false, code: r.code, existing: r.existing };
  },

  "worker.add-document": async (input, ctx) => {
    // The ONE document write (`upsert_worker_document` behind the canonical
    // action the documents page uses): type + country validated there.
    const r = await upsertWorkerDocumentAction(
      null,
      fd({
        document_type_slug: input.typeSlug,
        country: input.country ?? "",
        status: input.status,
        valid_from: input.validFrom ?? "",
        valid_until: input.validUntil ?? "",
        note: input.note ?? "",
        locale: ctx.locale,
      }),
    );
    if (r && r.ok) return { ok: true, data: { typeSlug: input.typeSlug, country: input.country ?? "" } };
    const code = r ? r.code : "error";
    return { ok: false, code: code === "needs_migration" ? "needs_migration" : code === "invalid" ? "invalid" : code === "not_authenticated" || code === "no_worker" ? "not_authorized" : "error" };
  },

  "worker.add-language": async (input) => {
    const r = await saveWorkerLanguageAction(null, fd({ lang: input.lang, level: input.level }));
    return r.ok ? { ok: true } : { ok: false, code: r.code };
  },

  "worker.add-education": async (input) => {
    const r = await saveWorkerEducationAction(
      null,
      fd({
        institution_name: input.institution,
        program_or_field: input.program ?? "",
        education_type_slug: input.educationTypeSlug,
        start_year: input.startYear != null ? String(input.startYear) : "",
        end_year: input.endYear != null ? String(input.endYear) : "",
        is_current: input.isCurrent ? "true" : "",
        note: "",
      }),
    );
    return r.ok ? { ok: true, data: r.id ? { id: r.id } : undefined } : { ok: false, code: r.code };
  },

  "worker.add-achievement": async (input) => {
    const r = await saveWorkerAchievementAction(
      null,
      fd({
        title: input.title,
        description: input.description ?? "",
        achieved_at: input.achievedYear != null ? `${input.achievedYear}-01-01` : "",
        achievement_type_slug: input.kind,
      }),
    );
    return r.ok ? { ok: true, data: r.id ? { id: r.id } : undefined } : { ok: false, code: r.code };
  },

  "worker.save-work-card": async (input) => {
    // Partial save, the canonical `save_worker_card` rule: an omitted field
    // (undefined / null → an empty FormData value) KEEPS the recorded value.
    // The country list is the one multi-value field: `undefined` keeps it,
    // a non-empty list replaces it whole, and ONLY an explicit `[]` clears
    // it — carried as its own flag, because an empty list and an omitted
    // list are the same empty string on the FormData wire (W6, #1579).
    const clearCountries =
      input.preferredCountries !== undefined && input.preferredCountries.length === 0;
    const r = await saveWorkerCardAction(
      null,
      fd({
        availability_status: input.availabilityStatus ?? "",
        available_from: input.availableFrom ?? "",
        salary_min: input.salaryMin != null ? String(input.salaryMin) : "",
        salary_max: input.salaryMax != null ? String(input.salaryMax) : "",
        location_country: input.locationCountry ?? "",
        preferred_countries: (input.preferredCountries ?? []).join(","),
        preferred_countries_clear: clearCountries ? "1" : undefined,
      }),
    );
    return r.ok ? { ok: true } : { ok: false, code: r.code, message: r.message };
  },

  "worker.save-preferences": async (input) => {
    const r = await saveWorkerAvailabilityPrefsAction(
      null,
      fd({
        willing_to_relocate: input.willingToRelocate ?? "not_stated",
        needs_accommodation: input.needsAccommodation ?? "not_stated",
        has_transport: input.hasTransport ?? "not_stated",
        team_available: input.teamAvailable ?? "not_stated",
        solo_available: input.soloAvailable ?? "not_stated",
        max_trip_days: input.maxTripDays != null ? String(input.maxTripDays) : "",
        preferred_contract_type: input.preferredContractType ?? "",
        availability_note: input.availabilityNote ?? "",
      }),
    );
    return r.ok ? { ok: true } : { ok: false, code: r.code, message: r.message };
  },

  "worker.respond-booking": async (input, ctx) => {
    const r = await respondBookingAction({
      locale: ctx.locale,
      bookingId: input.bookingId,
      decision: input.decision,
      reasonKind: input.reasonKind ?? null,
      reasonNote: input.reasonNote ?? null,
      // RED #5. Absent stays absent: the ordinary accept still goes down the
      // v3 path, byte-identical to before. Only an explicit acknowledgement
      // reaches v4, and only from a confirmation token minted for it.
      acknowledgeClash: input.acknowledgeClash ?? false,
      // 3.35 review — the dates the card showed; absent stays absent.
      ...(input.termsSeen ? { termsSeen: input.termsSeen } : {}),
    });
    // Rescheduled since the card was shown: the same answer a moved state
    // gets — the card says the offer changed and is reviewed again.
    if (r.kind === "terms-changed") return { ok: false, code: "stale_confirmation" };
    if (r.kind === "ok") {
      return {
        ok: true,
        data: {
          status: r.status,
          reasonStored: r.reasonStored ?? null,
          engagement: r.engagement ?? null,
          // What was overridden, from the SAME call. Not reporting it would
          // be the same defect as hiding the clash.
          acknowledgedClashes: r.acknowledgedClashes ?? null,
        },
      };
    }
    // 3.35 — the first clashing day travels with the clash, so the card's
    // "View in calendar" opens the day the collision starts.
    if (r.kind === "conflict" && r.clashFrom) {
      return {
        ok: false,
        code: mapKind(r.kind),
        clashFrom: r.clashFrom,
        ...(r.clashBookingId ? { clashBookingId: r.clashBookingId } : {}),
      };
    }
    return { ok: false, code: mapKind(r.kind) };
  },

  "worker.respond-invitation": async (input, ctx) => {
    // Owner contract §4D: the person answers the invitation from the
    // attention item over the SAME accept the visual surface calls — the
    // network page's `acceptInvitationByIdAction` (accept_invitation_by_id_v1:
    // the caller's verified e-mail must be the invited one; the engagement is
    // created there) or the dashboard card's `acceptWorkerInvitationAction`
    // (accept_{company,agency}_worker_invitation: the roster link). Authority
    // stays in SQL. `accepted` is the only canonical in-app decision; there is
    // no decline to delegate to, so none is invented here. Only a REAL accept
    // is `ok` — every other outcome is returned as its own code, so the
    // dispatcher's "persisted" event never counts an invitation that was
    // already answered, expired or not the caller's.
    if (input.source === "invitation") {
      const r = await acceptInvitationByIdAction({
        invitationId: input.invitationId,
        locale: ctx.locale,
        noticeSurface: "conversation",
        reviewNotice: input.reviewNotice ?? null,
      });
      if (r.status === "needs-migration") return { ok: false, code: "needs_migration" };
      if (r.status === "not-authed") return { ok: false, code: "auth" };
      if (r.outcome !== "accepted") return { ok: false, code: r.outcome === "error" ? "error" : r.outcome };
      emitServerFunnelEvent(FUNNEL_EVENTS.invitationAccepted, {
        source: "conversation-invitation",
        metadata: { surface: "conversation", entity_type: "invitation", success: true },
      });
      return { ok: true, data: { outcome: "accepted" } };
    }
    const r = await acceptWorkerInvitationAction(
      null,
      fd({ kind: input.source === "company_roster" ? "company" : "agency", orgId: input.orgId }),
    );
    if (!r.ok) return { ok: false, code: r.code === "needs_migration" ? "needs_migration" : r.code === "invalid" ? "invalid" : "error" };
    if (r.outcome !== "linked") return { ok: false, code: r.outcome };
    emitServerFunnelEvent(FUNNEL_EVENTS.invitationAccepted, {
      source: "conversation-invitation",
      metadata: { surface: "conversation", entity_type: input.source, success: true },
    });
    return { ok: true, data: { outcome: "accepted" } };
  },
  "worker.express-interest": async (input, ctx) => {
    const r = await expressInterestAction(ctx.locale, input.requestId, input.note ?? null);
    return r.kind === "ok" ? { ok: true, data: { status: r.status } } : { ok: false, code: mapKind(r.kind) };
  },

  "worker.log-work": async (input, ctx) => {
    // Delegate to the canonical journal save (create_journal_entry_full,
    // append-only + hash-chained). `notes` is the evidence text; date + site
    // become metrics. Skills are recognized from the notes by the journal's own
    // pipeline — this executor declares nothing.
    //
    // The TIME the person stated becomes time on the record (issue #1689):
    // the same deterministic parse the composer persists as fragments, with
    // machine-extraction provenance. Without this every chat-logged day read
    // 0 h downstream (lib/journal/intake-work-time.ts).
    const r = await createJournalEntry(fd(logWorkFields(ctx.locale, input)));
    if (!r.ok) return { ok: false, code: r.code, message: r.message };
    return { ok: true, data: logWorkResultData(r.entryId, r.skills, r.dayCheck ?? null) };
  },
});

/** THE FormData mapping worker.log-work sends to the canonical save — the
 *  ONE shared with the MCP `journal.confirm` (lib/journal/log-work-fields.ts),
 *  so the dispatcher's "already recorded" lookup compares exactly what the
 *  executor writes (every signed field). */
export { logWorkFields };

/** The chat's `worker.log-work` result for a recorded entry — the executor's
 *  own answer, and the dispatcher's "already recorded" answer to a retried
 *  confirm (P0-A 2026-10-30), so the chat renders both the same way. */
export function logWorkResultData(
  entryId: string,
  skills: JournalSkillPipelineResult,
  dayCheck: unknown,
  alreadyRecorded = false,
): Record<string, unknown> {
  const r = { entryId, skills, dayCheck };
  // PR-C "what changed" visibility: pass the REAL awaited pipeline outcome
  // through to the chat surface (a read-through of the canonical result —
  // nothing computed or invented here; §7 the UI may only show these facts).
  return {
        entryId: r.entryId,
        ...(alreadyRecorded ? { alreadyRecorded: true } : {}),
        skills: {
          status: r.skills.status,
          addedSkills: r.skills.addedSkills.map((s) => s.slug),
          strengthenedSkills: r.skills.strengthenedSkills.map((s) => s.slug),
          // Confirmable candidates awaiting the worker (fuzzy/ambiguous/claim).
          pendingCandidates: r.skills.candidates.map((c) => ({
            label: c.label,
            slug: c.slug ?? null,
            kind: c.kind,
          })),
          // The derivation version the candidates belong to — every
          // confirm/reject action re-derives server-side and refuses a
          // stale one (trust boundary), so the chat's offer controls carry
          // it exactly as the journal composer does.
          pipelineVersion: r.skills.recognition.pipelineVersion,
          cvUpdated: r.skills.cvUpdated,
        },
        // Owner §13: the day-level plausibility check the saved entry now
        // takes part in (read-through of the canonical result; null = none
        // or not readable — never invented).
        dayCheck: r.dayCheck ?? null,
  };
}
