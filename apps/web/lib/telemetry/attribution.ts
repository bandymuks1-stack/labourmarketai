/**
 * First-touch campaign attribution (Pre-Advertising Launch Readiness v1).
 *
 * Captures the `utm_*` params + referrer host + landing path of the FIRST
 * page a visitor lands on, so a later conversion (registration, company-need
 * submission) can be attributed to a paid campaign — WITHOUT a third-party
 * tracker and WITHOUT any schema change. The values ride as bounded,
 * allowlisted metadata on the existing `pilot_events` pipe
 * (`lib/telemetry/actions.ts`), which caps every scalar at 200 chars.
 *
 * Privacy / safety contract:
 *   - First-touch is stored ONCE in `localStorage` (`lm.attr.first`), with
 *     its capture time (`captured_at`, never sent as campaign metadata), and is
 *     NEVER overwritten by a later visit — the original source wins.
 *   - Only four `utm_*` params, the referrer HOST (not the full URL),
 *     and the landing PATH's route template (no query string, no invitation
 *     or auth token) are kept. Never `utm_term`: a search campaign fills it
 *     with the visitor's own typed query, so it is neither stored nor sent
 *     on any event (owner verification 2026-12-05).
 *   - Every value is sanitized: control chars stripped, `<`/`>` removed,
 *     length-capped. Values are only ever stored/echoed as plain strings —
 *     they are never evaluated, never placed in a URL, never rendered as
 *     HTML.
 *   - No user-entered value is captured here. No cookie is written.
 *   - Nothing is read or written without an explicit analytics consent
 *     (lib/consent/analytics-consent.ts): first-touch is non-essential
 *     device storage under ePrivacy Art. 5(3).
 */

import type { FunnelMetadata } from "@/lib/telemetry/funnel-events";
import { hasAnalyticsConsent } from "@/lib/consent/analytics-consent";
import { signupRouteTemplate } from "@/lib/telemetry/signup-completed-canonical";
import { USER_METADATA_FIRST_TOUCH_KEYS, capCampaignValue } from "@/lib/telemetry/first-touch-user-metadata";

const STORE_KEY = "lm.attr.first";
const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
] as const;

/** Never stored, never sent: `utm_term` can carry the visitor's own typed
 *  search query (owner verification 2026-12-05). */
const NEVER_STORED_KEYS: readonly string[] = ["utm_term"];

/** The bounded first-touch attribution shape actually persisted/returned. */
export type FirstTouchAttribution = Pick<
  FunnelMetadata,
  | "utm_source"
  | "utm_medium"
  | "utm_campaign"
  | "utm_content"
  | "referrer_host"
  | "landing_path"
>;

/** Strip anything unsafe and length-cap. Returns `undefined` for empty /
 *  unusable input so absent keys never get stored. Values are plain data
 *  only — never executed, never used to build a URL. Implemented with a
 *  codepoint filter (not a regex) so ASCII control chars are dropped without
 *  a control-character regex. */
function sanitizeValue(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  let cleaned = "";
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;
    // Drop ASCII control chars (0x00–0x1F and DEL 0x7F) and angle brackets.
    if (code < 0x20 || code === 0x7f) continue;
    if (ch === "<" || ch === ">") continue;
    cleaned += ch;
  }
  // 120 characters AND 240 UTF-8 bytes, the database's caps (Codex P2,
  // 2026-12-05; lib/telemetry/first-touch-user-metadata.ts).
  cleaned = capCampaignValue(cleaned.trim()).trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

/** Referrer HOST only, e.g. 'google.com'. Never the full referrer URL
 *  (which can carry PII in its own query string). Same-origin referrers
 *  are dropped (they are internal navigation, not an acquisition source). */
function referrerHost(): string | undefined {
  if (typeof document === "undefined") return undefined;
  const ref = document.referrer;
  if (!ref) return undefined;
  try {
    const url = new URL(ref);
    if (typeof window !== "undefined" && url.host === window.location.host) {
      return undefined;
    }
    return sanitizeValue(url.host);
  } catch {
    return undefined;
  }
}

/** The stored record's capture time (Codex P2): kept beside the campaign in
 *  the same item, never sent as campaign metadata. */
const CAPTURED_AT_KEY = "captured_at";

function readStoreRaw(): Record<string, unknown> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* localStorage / JSON unavailable — treat as no first-touch */
  }
  return null;
}

/**
 * Pure: a stored record cleaned of what is never kept (owner verification
 * 2026-12-05): `utm_term` dropped, `landing_path` reduced to its route
 * template; the capture time and every other key stay. `changed` = the
 * record held something to clean; `empty` = no acquisition signal (a utm
 * or a referrer host) is left after cleaning.
 */
export function cleanStoredFirstTouch(stored: Record<string, unknown>): {
  record: Record<string, unknown>;
  changed: boolean;
  empty: boolean;
} {
  const record = { ...stored };
  let changed = false;
  for (const key of NEVER_STORED_KEYS) {
    if (key in record) {
      delete record[key];
      changed = true;
    }
  }
  if (typeof record.landing_path === "string") {
    const templated = signupRouteTemplate(record.landing_path);
    if (templated !== record.landing_path) {
      record.landing_path = templated;
      changed = true;
    }
  }
  const empty = !UTM_KEYS.some((k) => typeof record[k] === "string" && record[k] !== "") &&
    !(typeof record.referrer_host === "string" && record.referrer_host !== "");
  return { record, changed, empty };
}

/**
 * The stored record, read under consent only. A record stored before these
 * rules (owner verification 2026-12-05) may hold `utm_term` or a raw landing
 * path: it is cleaned AND written back cleaned, so the term or token does not
 * stay on the device (Codex P3); a record with no acquisition signal left is
 * removed. Storage failures leave the read result unchanged.
 */
function readConsentedStoreRaw(): Record<string, unknown> | null {
  const stored = readStoreRaw();
  if (!stored) return null;
  const { record, changed, empty } = cleanStoredFirstTouch(stored);
  if (!changed) return stored;
  try {
    if (empty) window.localStorage.removeItem(STORE_KEY);
    else window.localStorage.setItem(STORE_KEY, JSON.stringify(record));
  } catch {
    /* storage blocked — the cleaned copy is still what is used */
  }
  return empty ? null : record;
}

/** Only ever called after the consent check (its callers). */
function readStore(): FirstTouchAttribution | null {
  const stored = readConsentedStoreRaw();
  if (!stored) return null;
  const record = { ...stored };
  delete record[CAPTURED_AT_KEY];
  return record as FirstTouchAttribution;
}

/**
 * Capture first-touch attribution the first time a visitor lands. Idempotent:
 * if a first-touch record already exists it is returned unchanged (the
 * original campaign is never overwritten). Returns the stored attribution,
 * or `null` when there is nothing worth recording (no utm, no external
 * referrer) and none was stored before.
 *
 * Safe to call on every marketing page mount — it self-guards against
 * overwrite and against SSR.
 */
export function captureFirstTouchAttribution(): FirstTouchAttribution | null {
  if (typeof window === "undefined") return null;
  if (!hasAnalyticsConsent()) return null;

  const existing = readStore();
  if (existing) return existing;

  const params = new URLSearchParams(window.location.search);
  const record: FirstTouchAttribution = {};
  for (const key of UTM_KEYS) {
    const value = sanitizeValue(params.get(key));
    if (value) record[key] = value;
  }
  const host = referrerHost();
  if (host) record.referrer_host = host;
  // The path's template (Codex P2): a first landing on an invitation or auth
  // link never stores its token (lib/telemetry/signup-completed-canonical.ts).
  const landing = sanitizeValue(signupRouteTemplate(window.location.pathname));
  if (landing) record.landing_path = landing;

  // Only persist when there is a real acquisition signal (a utm or an
  // external referrer). A bare organic landing with no query and no
  // referrer stores nothing, so `getFirstTouchAttribution` stays empty
  // and conversion events aren't padded with noise.
  const hasSignal =
    UTM_KEYS.some((k) => record[k]) || Boolean(record.referrer_host);
  if (!hasSignal) return null;

  try {
    window.localStorage.setItem(
      STORE_KEY,
      JSON.stringify({ ...record, [CAPTURED_AT_KEY]: new Date().toISOString() }),
    );
  } catch {
    /* storage full / blocked — attribution is best-effort */
  }
  return record;
}

/** Return the stored first-touch attribution as bounded funnel metadata to
 *  attach to a conversion event, or an empty object if none was captured. */
export function getFirstTouchAttribution(): FirstTouchAttribution {
  if (!hasAnalyticsConsent()) return {};
  return readStore() ?? {};
}

/** When this device captured its first-touch record (ISO), or null: no
 *  consent, no record, or a record stored before capture times existed. The
 *  later-visit `signup_completed` repair sends it so the server credits the
 *  campaign only when it was captured inside the account's registration
 *  window: at or after the account's creation and at or before its
 *  onboarding (Codex P2; lib/telemetry/signup-completed-actions.ts). */
export function getFirstTouchCapturedAt(): string | null {
  if (!hasAnalyticsConsent()) return null;
  const at = readStoreRaw()?.[CAPTURED_AT_KEY];
  if (typeof at !== "string" || !Number.isFinite(Date.parse(at))) return null;
  return at;
}

/** The keys the signup_completed payloads send: the six the recorder keeps
 *  (lib/telemetry/first-touch-user-metadata.ts). Never `utm_term`, which a
 *  search campaign can fill with the visitor's own typed query, and which
 *  the recorder discards anyway (Codex P3, round 15). */
const SIGNUP_FIRST_TOUCH_KEYS = USER_METADATA_FIRST_TOUCH_KEYS;

/** What the later-visit `signup_completed` repair sends. */
export type SignupRepairFirstTouch = {
  firstTouch: FirstTouchAttribution | null;
  capturedAt: string | null;
};

const NO_REPAIR_FIRST_TOUCH: SignupRepairFirstTouch = Object.freeze({ firstTouch: null, capturedAt: null });

/**
 * Pure: the first-touch payload of the later-visit repair, built from a
 * stored record BEFORE anything leaves the device (Codex P2, round 12). A
 * record without a valid capture time (one stored before capture times
 * existed, perhaps with a full invitation landing path) sends NOTHING: the
 * server would not credit it anyway. Otherwise only the six keys the
 * recorder keeps (no `utm_term`) with plain string values survive,
 * sanitized, and `landing_path` is reduced to its route template (no
 * invitation or auth token). The onboarding submit applies the same
 * templating and allowlist but not the capture-time requirement
 * ({@link onboardingFirstTouchPayload}).
 */
export function signupRepairFirstTouchPayload(
  stored: Record<string, unknown> | null | undefined,
): SignupRepairFirstTouch {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return NO_REPAIR_FIRST_TOUCH;
  const at = stored[CAPTURED_AT_KEY];
  if (typeof at !== "string" || at.length === 0 || at.length > 64 || !Number.isFinite(Date.parse(at))) {
    return NO_REPAIR_FIRST_TOUCH;
  }
  const record = templatedSignupFirstTouch(stored);
  if (!record) return NO_REPAIR_FIRST_TOUCH;
  return { firstTouch: record, capturedAt: at };
}

/** The six recorder keys of a stored record, plain strings only, sanitized,
 *  `landing_path` reduced to its route template; null when none survives. */
function templatedSignupFirstTouch(stored: Record<string, unknown>): FirstTouchAttribution | null {
  const record: FirstTouchAttribution = {};
  for (const key of SIGNUP_FIRST_TOUCH_KEYS) {
    const raw = stored[key];
    if (typeof raw !== "string") continue;
    const value = sanitizeValue(key === "landing_path" ? signupRouteTemplate(raw) : raw);
    if (value) record[key] = value;
  }
  return Object.keys(record).length === 0 ? null : record;
}

/**
 * Pure: the first-touch campaign of the ONBOARDING SUBMIT (Codex P2,
 * 2026-12-05). The submit is the same request as the completion, so the
 * campaign plainly came before it: a legacy record stored before capture
 * times existed is accepted here, after the same templating and allowlist
 * as the repair (no `utm_term`, no token, no other key). The capture time is
 * required only by the later-visit repair ({@link signupRepairFirstTouchPayload}),
 * which must show that the campaign preceded a completion in the past.
 */
export function onboardingFirstTouchPayload(
  stored: Record<string, unknown> | null | undefined,
): FirstTouchAttribution | null {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return null;
  return templatedSignupFirstTouch(stored);
}

/** The repair's first-touch payload from this device, or nothing without
 *  consent ({@link signupRepairFirstTouchPayload}). */
export function getSignupRepairFirstTouch(): SignupRepairFirstTouch {
  if (!hasAnalyticsConsent()) return NO_REPAIR_FIRST_TOUCH;
  return signupRepairFirstTouchPayload(readConsentedStoreRaw());
}

/** This device's stored first-touch record AS STORED (with its capture
 *  time), or null without consent. Only for the onboarding submit, which
 *  validates it with {@link onboardingFirstTouchPayload} before anything
 *  leaves the device (Codex P2, round 15). */
export function getStoredFirstTouchRecord(): Record<string, unknown> | null {
  if (!hasAnalyticsConsent()) return null;
  return readConsentedStoreRaw();
}
