/**
 * Universal first-run router — PURE (no React, no Supabase).
 *
 * After sign-in a new user is asked ONE small question — which parts of the
 * world of work they are in today — and the answer is routed into the
 * canonical identity model instead of into a generic dashboard. The cards
 * name CONTEXTS a person is in (owner correction 2026-09-26: LabourMarket.ai
 * is a daily work system, not an episode of looking for something), never a
 * role they are locked into. Six intents, TWO base identities (owner
 * directives company-role-simplicity-v1 + systemic-ux-roles-v1):
 *
 *   work       → person  (worker) — "I work / have professional experience"
 *   member     → person  (worker) — "I am part of a company or team": a
 *                person, never an organisation. The membership itself comes
 *                from the EXISTING organisation model (an invitation /
 *                membership / engagement), so onboarding creates nothing for
 *                it and routes like `work` (the person's own space, where
 *                pending invitations are surfaced).
 *   student    → person  (worker) + a CURRENT education record — the
 *                canonical "I am studying" state (worker_education.is_current)
 *                that the institution link later attaches to; a student is a
 *                person whose evidence starts in learning.
 *   hire       → company (employer)
 *   agency     → company with company_type = 'staffing_agency' — an agency is
 *                a company TYPE, never a root role.
 *   education  → company that declares the `training_provider` capability —
 *                an institution is an organisation with an education role.
 *
 * Nothing here creates a fifth account system: intents only decide which of
 * the two identities to open and what the FIRST setup screen pre-fills.
 * A person may pick several intents (student who also looks for work; owner
 * who hires and also runs an agency) — the identities are unioned, the
 * presets are merged, and the user can switch context later.
 */

export const FIRST_RUN_INTENTS = [
  "work",
  "member",
  "hire",
  "agency",
  "student",
  "education",
] as const;
export type FirstRunIntent = (typeof FIRST_RUN_INTENTS)[number];

/** The two base identities the product actually has. */
export type FirstRunIdentity = "worker" | "company";

export const INTENT_IDENTITY: Readonly<Record<FirstRunIntent, FirstRunIdentity>> = {
  work: "worker",
  member: "worker",
  student: "worker",
  hire: "company",
  agency: "company",
  education: "company",
};

export function isFirstRunIntent(value: string): value is FirstRunIntent {
  return (FIRST_RUN_INTENTS as readonly string[]).includes(value);
}

/** Parse a comma-separated intent list (form field). Unknown values are
 *  dropped, duplicates collapsed, canonical order restored. */
export function parseFirstRunIntents(raw: string | null | undefined): FirstRunIntent[] {
  if (!raw) return [];
  const picked = new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(isFirstRunIntent),
  );
  return FIRST_RUN_INTENTS.filter((i) => picked.has(i));
}

/** Identities implied by the intents, in the canonical order the onboarding
 *  action expects (worker before company → primary derivation is stable). */
export function identitiesForIntents(
  intents: readonly FirstRunIntent[],
): FirstRunIdentity[] {
  const set = new Set(intents.map((i) => INTENT_IDENTITY[i]));
  return (["worker", "company"] as const).filter((id) => set.has(id));
}

/**
 * NO `professionRequiredForIntents` — a profession is never a condition of
 * entry (owner direction 2026-09-27, removing the `work` intent's requirement).
 *
 * It was asked as mandatory of anyone who ticked "I work / have professional
 * experience", which put three false assumptions on them at the door: that
 * they are working right now (somebody between jobs had to name a job), that
 * one name covers them, and that the name exists in a 49-row registry. The
 * platform itself never needed the declaration — `bestEvidencedProfession`
 * reads an occupation off the person's actual skills and work when none was
 * stated (guard `no-mandatory-profession`), and matching treats it as a
 * weighted criterion, never a gate. An unanswered field means "not stated
 * here", never "has no profession".
 */
export function asksForCurrentEducation(intents: readonly FirstRunIntent[]): boolean {
  return intents.includes("student");
}

export type CompanyPreset = {
  /** companies.company_type to pre-select on the setup form. */
  readonly companyType?: "staffing_agency";
  /** organisation capability slug to declare right after the company exists. */
  readonly capability?: "training_provider";
};

/** What the FIRST company setup screen should pre-fill. `null` when no
 *  company identity was chosen. */
export function companyPresetForIntents(
  intents: readonly FirstRunIntent[],
): CompanyPreset | null {
  if (!intents.some((i) => INTENT_IDENTITY[i] === "company")) return null;
  const preset: { companyType?: "staffing_agency"; capability?: "training_provider" } = {};
  if (intents.includes("agency")) preset.companyType = "staffing_agency";
  if (intents.includes("education")) preset.capability = "training_provider";
  return preset;
}

/**
 * The locale-less internal path onboarding should return to. A company
 * identity goes straight to the ONE canonical company setup form (with its
 * presets in the query) instead of a cockpit that would only send it there.
 * `null` = let the action's role-aware default decide (worker → guided
 * profile setup).
 *
 * NO `?new=1` here (real-pilot fix, 2026-09-04): `complete_onboarding` has
 * already inserted the person's ONE company row (an unnamed shell) by the
 * time this path is followed, so the setup page must EDIT that row — with
 * `new=1` it created a second company and the workspace resolver then saw
 * two organisations, no pointer, and rendered "no company profile" (seen on
 * production 2026-09-02). The page's own rule — one owned company → edit it
 * — is exactly what a first company setup needs.
 */
export function nextPathForIntents(intents: readonly FirstRunIntent[]): string | null {
  const preset = companyPresetForIntents(intents);
  if (!preset) {
    // A student lands on the Learning Compass — the student home that the
    // current-education row they just created makes render — instead of the
    // generic worker setup card that says nothing about studying.
    return intents.includes("student") ? "/dashboard/profile#learning-compass" : null;
  }
  const params = new URLSearchParams();
  if (preset.companyType) params.set("type", preset.companyType);
  if (preset.capability) params.set("capability", preset.capability);
  const qs = params.toString();
  return qs ? `/dashboard/start/company?${qs}` : "/dashboard/start/company";
}

/**
 * WHAT A SAVED ONBOARDING DRAFT RESTORES (registration continuity,
 * 2026-12-04). PURE.
 *
 *   - THE INVITATION WINS over the draft's roles: when the server settled
 *     the role from the person's own invitation (`skipRoleStep`), the draft's
 *     intents and step are not restored (an older employer-only draft never
 *     replaces an invitation's worker context).
 *   - THE DRAFT WINS over the landing default for professions: once a draft
 *     carries catalogue professions (even none), they replace the landing
 *     sentence's default, so a removed default stays removed on reload. A
 *     draft saved before it carried professions (`null`) restores none.
 *
 * Null in the result = keep the current state.
 */
export function restoredOnboardingDraft(
  draft: {
    readonly step: 1 | 2;
    readonly intents: readonly string[];
    readonly professions: readonly string[] | null;
  },
  opts: { readonly skipRoleStep: boolean },
): {
  readonly intents: FirstRunIntent[] | null;
  readonly step: 2 | null;
  readonly professions: readonly string[] | null;
} {
  const restored = draft.intents.filter(isFirstRunIntent);
  const rolesFromDraft = !opts.skipRoleStep && restored.length > 0;
  return {
    intents: rolesFromDraft ? restored : null,
    step: rolesFromDraft && draft.step === 2 ? 2 : null,
    professions: draft.professions,
  };
}

/**
 * THE PROFESSIONS AN ONBOARDING DRAFT SAVES (review round 9, 2026-12-04).
 * PURE. Null until the person has edited the list (or a draft restored a
 * list they edited earlier): merely OPENING onboarding must not save an empty
 * list, which a later visit with a landing-flow profession would restore over
 * that prefill. Once edited, the list is saved as it stands - an emptied
 * list included, so a removal is kept.
 */
export function draftProfessionsToSave(
  edited: boolean,
  catalogueSlugs: readonly string[],
): string[] | null {
  return edited ? [...catalogueSlugs] : null;
}

/**
 * MAY THIS TAB'S OLD ONBOARDING DRAFT BECOME THIS ACCOUNT'S (review round 3,
 * 2026-12-04)? PURE. Only a draft that names this account's opaque key as its
 * `owner` is adopted (returned unchanged); a draft with no owner, another
 * owner, or that does not parse is not (null) - the caller discards it. A
 * tab draft carries no owner unless it says so, and the tab keeps no earlier
 * session user to compare with: another person's draft on a shared device
 * must never fill this account's onboarding.
 */
export function adoptableLegacyTabDraft(raw: string | null, accountKey: string): string | null {
  if (!raw || !accountKey) return null;
  try {
    const d = JSON.parse(raw) as unknown;
    if (!d || typeof d !== "object") return null;
    return (d as { owner?: unknown }).owner === accountKey ? raw : null;
  } catch {
    return null;
  }
}

/**
 * THE ROLES AN ONBOARDING DRAFT SAVES (review round 13, 2026-12-04). PURE.
 * While the invitation settles the role (`skipRoleStep`), the wizard's
 * intents are the invitation's default, not the person's choice: the draft
 * keeps the roles it already held (the person's own earlier choice), or none
 * at step 1. A person whose invitation is gone when they return therefore
 * sees the role picker, never a worker context they did not choose.
 */
export function draftRolesToSave(
  opts: { readonly skipRoleStep: boolean },
  current: { readonly step: 1 | 2; readonly intents: readonly string[] },
  saved: { readonly step: 1 | 2; readonly intents: readonly string[] } | null,
): { step: 1 | 2; intents: string[] } {
  if (!opts.skipRoleStep) return { step: current.step, intents: [...current.intents] };
  return saved ? { step: saved.step, intents: [...saved.intents] } : { step: 1, intents: [] };
}

/**
 * HOW LONG AN UNTOUCHED ONBOARDING DRAFT IS KEPT (review round 14,
 * 2026-12-04): 30 days since it was last saved. The draft is saved again
 * whenever the person opens onboarding, so this measures abandonment, not
 * age. An abandoned draft on a shared browser does not stay forever. This is
 * a privacy bound on stored browser data, not an internal authority term.
 */
export const ONBOARDING_DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Is a saved draft still fresh? PURE. `savedAt` is the epoch-ms timestamp the
 * wizard stores with the draft. A draft without one (written before it was
 * stored), with a malformed one, or one dated in the future is not fresh -
 * the caller discards it; the safe direction.
 */
export function onboardingDraftFresh(savedAt: unknown, now: number): boolean {
  if (typeof savedAt !== "number" || !Number.isFinite(savedAt)) return false;
  const age = now - savedAt;
  return age >= 0 && age <= ONBOARDING_DRAFT_TTL_MS;
}

/**
 * WHICH STORED ONBOARDING DRAFTS ARE SWEPT (review round 15, 2026-12-05).
 * PURE. On every mount the wizard removes the per-account drafts in this
 * browser (keys under `prefix`, ANY account) whose own valid `savedAt` is
 * older than 30 days, so an abandoned draft on a shared browser no longer
 * waits for its own account to return. Another account's draft with a
 * missing, invalid or future `savedAt`, or a fresh one, is never touched;
 * only the CURRENT account's own draft (`currentKey`) is also removed when it
 * is not fresh (`onboardingDraftFresh`), as its read already does. Keys
 * outside the prefix are never touched.
 */
export function expiredOnboardingDraftKeys(
  prefix: string,
  entries: ReadonlyArray<readonly [key: string, raw: string | null]>,
  now: number,
  currentKey: string | null = null,
): string[] {
  return entries.flatMap(([key, raw]) => {
    if (!prefix || !key.startsWith(prefix)) return [];
    let savedAt: unknown = undefined;
    try {
      const parsed: unknown = raw == null ? null : JSON.parse(raw);
      if (parsed && typeof parsed === "object") savedAt = (parsed as { savedAt?: unknown }).savedAt;
    } catch {
      /* unreadable: no valid savedAt */
    }
    if (currentKey !== null && key === currentKey) return onboardingDraftFresh(savedAt, now) ? [] : [key];
    const valid = typeof savedAt === "number" && Number.isFinite(savedAt);
    return valid && now - (savedAt as number) > ONBOARDING_DRAFT_TTL_MS ? [key] : [];
  });
}
