"use server";

/**
 * Company need form — server action (Staffing Operating Model v1, PR4 UI / PR10).
 *
 * Parses the vacancy FormData, runs the company_need AI agent via
 * draftVacancyFromNeed, and returns a small state the client renders as a
 * labelled vacancy SUGGESTION. Nothing is published here — the company reviews
 * the draft. AI is disabled in prod until the owner provides a provider.
 */
import { getLocale } from "next-intl/server";
import { draftVacancyFromNeed } from "./company-need-actions";
import {
  ACCOMMODATION_OFFERS,
  ENGAGEMENT_MODELS,
  URGENCY_LEVELS,
  type UnansweredNeedField,
} from "./company-need";
import { isSyntheticCommercialRequest } from "./commercial-requests-feed";
import { persistPublicCompanyNeed } from "./company-need-public-intake";
import { aiActionRateLimited } from "../security/ai-action-throttle";
import { sendCompanyNeedOwnerAlert } from "../notifications/telegram-owner-alerts";
import { isConstructionWorkType } from "../taxonomy/work-categories";
import { aiLocaleFor, type AiLocale } from "../ai/runtime/types";
import { NO_JS_REVIEW_MARK, recordPublicFormRefusal, screenPublicFormTiming } from "../security/public-form-guard";
import { COMPANY_NEED_ENTRY } from "./company-need-prefill";

export interface CompanyNeedFormState {
  readonly ok: boolean;
  readonly code?: "invalid" | "error";
  /**
   * Whether the anonymous structured need was actually PERSISTED for
   * follow-up (v1). true → show the "request received" success state; false
   * → the honest "prepared — create an account to submit" fallback (the
   * backend is not applied yet or a transient error occurred). Never a
   * dead-end, never a false success.
   */
  readonly persisted?: boolean;
  /**
   * Whether the submitted need is for construction workers. When true, the
   * response shows the honest LT/PL partner-company fallback route (copy-only;
   * a human-coordinated launch-stage option, not automatic matching).
   */
  readonly isConstruction?: boolean;
  readonly draftStatus?: "suggestion" | "disabled" | "needs_review";
  readonly role?: string | null;
  readonly skills?: readonly string[];
  readonly documents?: readonly string[];
  readonly missing?: readonly string[];
  readonly blockers?: readonly string[];
  readonly message?: string;
}

/** Every routed UI locale is an AI locale; anything else is answered in EN. */
const toAiLocale = (value: string): AiLocale => aiLocaleFor(value);

function str(value: FormDataEntryValue | null): string | undefined {
  const s = String(value ?? "").trim();
  return s.length ? s : undefined;
}

function csv(value: FormDataEntryValue | null): string[] {
  return String(value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * The ONE answer for anything not stored on purpose: a rate limit, a filled
 * honeypot, a too-fast send, a pile of links, an advert. It is the honest
 * "prepared, not sent" state the form already shows when the backend is down, so
 * a bot learns nothing about which check tripped and a person caught by mistake
 * is never told "received" for a request that was dropped. No AI run, no alert.
 */
function notStored(profession: string): CompanyNeedFormState {
  return {
    ok: true,
    persisted: false,
    isConstruction: isConstructionWorkType(profession),
    draftStatus: "disabled",
  };
}

export async function submitCompanyNeedAction(
  _prev: CompanyNeedFormState | null,
  formData: FormData,
): Promise<CompanyNeedFormState> {
  // Spam guard, form layer: honeypot + minimum fill time, before anything else.
  // No fill time at all is a send without JavaScript: it goes on to the rate and
  // content checks and, if it passes them, is stored marked for review — refusing
  // it would lose a real lead. A forged or too-fast time is refused.
  const timing = screenPublicFormTiming((name) => String(formData.get(name) ?? ""));
  const needsReview = timing === "no_timestamp";
  if (timing && !needsReview) {
    recordPublicFormRefusal("company-need", timing);
    return notStored(str(formData.get("profession")) ?? "");
  }

  // AN ANSWER NOT GIVEN STAYS UNKNOWN (owner P0 2026-11-10). Each optional
  // select starts on "not specified" (""); only a value the company chose is
  // stored, so the intake never says "accommodation not provided" or
  // "employment" on the company's behalf. The RPC keeps NULL as NULL
  // (migration 20261210093000). The AI draft below validates against a schema
  // that fills defaults, so it is told which answers were NOT given and never
  // hears a default as the company's word.
  const workersRaw = str(formData.get("number_of_workers"));
  const workers = workersRaw ? Number(workersRaw) : Number.NaN;
  const known = <T extends string>(value: string | undefined, set: readonly T[]): T | null =>
    value && (set as readonly string[]).includes(value) ? (value as T) : null;
  const urgencyAnswer = known(str(formData.get("urgency")), URGENCY_LEVELS);
  const accommodationAnswer = known(str(formData.get("accommodation")), ACCOMMODATION_OFFERS);
  const engagementAnswer = known(str(formData.get("engagement_model")), ENGAGEMENT_MODELS);
  const transportRaw = formData.get("transport_provided");
  const transportAnswer = transportRaw === "yes" ? true : transportRaw === "no" ? false : null;
  const headcountAnswer = Number.isFinite(workers) && workers > 0 ? Math.trunc(workers) : null;
  const urgency = urgencyAnswer ?? "flexible";
  const unansweredForDraft = new Set<UnansweredNeedField>([
    ...(headcountAnswer === null ? (["numberOfWorkers"] as const) : []),
    ...(accommodationAnswer === null ? (["accommodationOffer"] as const) : []),
    ...(transportAnswer === null ? (["transportProvided"] as const) : []),
  ]);
  const raw = {
    companyName: str(formData.get("company_name")) ?? "",
    contactPerson: str(formData.get("contact_person")),
    country: str(formData.get("country")) ?? "",
    cityRegion: str(formData.get("city_region")),
    profession: str(formData.get("profession")) ?? "",
    numberOfWorkers: headcountAnswer ?? 1,
    startDate: str(formData.get("start_date")),
    expectedDuration: str(formData.get("expected_duration")),
    urgency,
    accommodationOffer: accommodationAnswer ?? "not_provided",
    transportProvided: transportAnswer === true,
    languageRequirements: csv(formData.get("languages")),
    engagementModel: engagementAnswer ?? "employment",
    description: str(formData.get("description")) ?? "",
  };

  // Actionability guard (Pre-Advertising Launch Readiness v1): a stored
  // intake with no reachable contact is un-actionable. The public form marks
  // contact_email `required`, but markup is bypassable (no-JS, bots, direct
  // action calls), so enforce a valid email server-side BEFORE persisting —
  // return the honest `invalid` state (rendered as statusInvalid), never a
  // silent un-contactable row. (An RPC-level CHECK is the owner-gated schema
  // follow-up in docs/launch/launch-blocker-register-v1.md §F1.)
  const contactEmail = str(formData.get("contact_email"));
  const contactEmailOk =
    !!contactEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail);
  if (!contactEmailOk) {
    return { ok: false, code: "invalid" };
  }

  const rawLocale = await getLocale();
  const locale = toAiLocale(rawLocale);
  // The public button that opened the form rides on source_path (no new
  // column): "/de/company-need?from=companies_market_lu". Re-validated here.
  const entryRaw = str(formData.get("from"));
  const entry = entryRaw && COMPANY_NEED_ENTRY.test(entryRaw) ? entryRaw : null;
  const sourcePath = `/${rawLocale}/company-need${needsReview ? NO_JS_REVIEW_MARK : ""}${
    entry ? `${needsReview ? "&" : "?"}from=${entry}` : ""
  }`;

  // Persist the structured need for follow-up (anonymous path, v1). This is
  // the real backend now: a success means a row was stored for the operator.
  // On failure the helper returns a code and we fall back to the honest
  // "prepared" state — never a false success, never a dead-end.
  const persist = await persistPublicCompanyNeed({
    locale: rawLocale,
    companyName: raw.companyName,
    contactName: raw.contactPerson,
    contactEmail,
    // Optional; the landing's worker-search door asked for it before it opened
    // this form (F5), so the one form keeps it. Bounded like the door's field.
    contactPhone: str(formData.get("contact_phone"))?.slice(0, 40) || undefined,
    country: raw.country,
    cityRegion: raw.cityRegion,
    sector: raw.profession,
    headcount: headcountAnswer,
    startWindow: raw.startDate,
    expectedDuration: raw.expectedDuration,
    urgency: urgencyAnswer,
    accommodation: accommodationAnswer,
    transportNeeded: transportAnswer,
    languages: raw.languageRequirements.join(", ") || undefined,
    engagementType: engagementAnswer,
    description: raw.description,
    sourcePath,
  });
  const persisted = persist.ok;

  // Rate-limited caller → the honest "prepared" fallback WITHOUT invoking
  // the AI draft. The limiter used to guard only the DB insert, leaving the
  // model call below as unmetered anonymous work reachable from a public
  // page (2026-08-17 audit, AI boundary gap). No AI run for a flooded key.
  // A refused send (spam guard, `rejected`) gets the very same answer.
  if (!persist.ok && (persist.code === "rate_limited" || persist.code === "rejected")) {
    return notStored(raw.profession);
  }

  // Best-effort owner demand-signal alert (Telegram, server-only + env-gated).
  // Fires ONLY on a persisted intake. The helper never throws and no-ops when
  // the channel is unconfigured; the extra try/catch is defense-in-depth so a
  // Telegram failure can never affect the submission, persistence, or queue.
  if (persisted) {
    try {
      // An advert is refused before the store; the flag is kept as a second lock.
      if (!persist.advertising) await sendCompanyNeedOwnerAlert({
        companyName: raw.companyName,
        contact: [raw.contactPerson, str(formData.get("contact_email"))]
          .filter(Boolean)
          .join(" "),
        sector: raw.profession,
        country: raw.country,
        cityRegion: raw.cityRegion,
        headcount: headcountAnswer ?? undefined,
        urgency: urgencyAnswer ?? undefined,
        startOrDate: raw.startDate,
        duration: raw.expectedDuration,
        languages: raw.languageRequirements.join(", ") || undefined,
        sourcePath,
      });
    } catch {
      // never surfaced to the user
    }
  }

  const isConstruction = isConstructionWorkType(raw.profession);

  // OUR TEST REQUESTS NEVER REACH THE AI LAYER (owner order 2026-11-14, PR #3303
  // need-intake walk). Even with every provider disabled, a call writes an
  // `ai_runs` audit row, which the Agentai capability readback and the AI-demand
  // reading count. A row the commercial feed drops (`isSyntheticCommercialRequest`,
  // the one rule) gets the same honest "no draft" answer a throttled caller gets,
  // and no model call. A real employer's need is unaffected.
  if (
    isSyntheticCommercialRequest({
      company_name: raw.companyName,
      contact_name: raw.contactPerson ?? null,
      contact_email: contactEmail,
      description: raw.description,
    })
  ) {
    return { ok: true, persisted, isConstruction, draftStatus: "disabled" };
  }

  // The model call gets its OWN throttle. The intake limiter above guards the
  // DB insert, but its `rate_limited` early-return is the ONLY branch that
  // skipped the AI draft — a persist that failed with `unavailable`/`error`
  // still fell through to unmetered anonymous AI work (Wagon A audit). This
  // check covers every path to the draft, whatever the persist outcome.
  if (
    await aiActionRateLimited({
      name: "ai-company-need-draft",
      limit: 5,
      windowMs: 10 * 60 * 1000,
    })
  ) {
    return { ok: true, persisted, isConstruction, draftStatus: "disabled" };
  }

  // The draft is optional enrichment; the need is already stored above. Any
  // throw from the AI layer (network, timeout, quota, env) degrades to the
  // honest "no draft" state — it must never turn a stored need into an error
  // screen (owner P0-E 2026-10-30, 0 EUR AI budget: providers WILL fail).
  let result: Awaited<ReturnType<typeof draftVacancyFromNeed>>;
  try {
    result = await draftVacancyFromNeed(raw, locale, unansweredForDraft);
  } catch {
    return { ok: true, persisted, isConstruction, draftStatus: "disabled" };
  }

  if (!result.ok) {
    // The AI-draft parse failed, but if the row was persisted the submission
    // still succeeded for the employer — show the success state.
    if (persisted) return { ok: true, persisted: true, isConstruction };
    return { ok: false, code: "invalid", message: result.error };
  }

  const draft = result.draft;
  if (draft.status === "suggestion") {
    const value = draft.value as {
      data: {
        normalized_role: string | null;
        required_skills: string[];
        required_documents: string[];
        missing_fields: string[];
        country_readiness_blockers: string[];
      };
    };
    return {
      ok: true,
      persisted,
      isConstruction,
      draftStatus: "suggestion",
      role: value.data.normalized_role,
      skills: value.data.required_skills,
      documents: value.data.required_documents,
      missing: value.data.missing_fields,
      blockers: value.data.country_readiness_blockers,
    };
  }

  return {
    ok: true,
    persisted,
    isConstruction,
    draftStatus: draft.status === "disabled" ? "disabled" : "needs_review",
  };
}
