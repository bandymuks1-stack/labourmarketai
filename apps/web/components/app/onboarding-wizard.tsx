"use client";

import { type CSSProperties, type FocusEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { AUTH_INPUT_CLASS } from "@/components/app/auth-field-class";
import { completeOnboarding, type Role } from "@/lib/auth/actions";
import { cn } from "@/lib/utils";
import { RoleIcon } from "@/components/app/role-icon";
import { trackFunnel, trackFunnelFailure } from "@/lib/telemetry/task";
import { getFirstTouchAttribution, getStoredFirstTouchRecord } from "@/lib/telemetry/attribution";
import { markSignupRepairPending, submitOnboardingWithSignupConsent } from "@/lib/telemetry/signup-repair-marker";
import { readAnalyticsConsent } from "@/lib/consent/analytics-consent";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { DarkListbox } from "@/components/ui/DarkListbox";
import {
  countryOptionsForLocale,
  type CountryOption,
  exactCountryOption,
  filterCountryOptions,
} from "@/lib/location/country-options";
import { PROFESSION_SLUGS } from "@/lib/taxonomy/profession-skills";
import { acceptInvitationAfterSignup } from "@/lib/invitations/signup-accept-action";
import { REVIEW_NOTICE_VERSION } from "@/lib/operations/auto-review-model";
import { StaffReviewNotice } from "@/components/app/staff-review-notice";
import { Fold } from "@/components/app/premium/grammar";
import {
  SELF_DECLARED_PROFESSION_MAX_LENGTH,
  normalizeSelfDeclaredProfession,
  professionDisplayName,
  selfDeclaredProfessionKey,
  serializeSelfDeclaredProfessions,
  type ProfessionEntry,
} from "@/lib/worker/self-declared-profession";
import {
  FIRST_RUN_INTENTS,
  INTENT_IDENTITY,
  asksForCurrentEducation,
  identitiesForIntents,
  adoptableLegacyTabDraft,
  expiredOnboardingDraftKeys,
  draftProfessionsToSave,
  draftRolesToSave,
  nextPathForIntents,
  onboardingDraftFresh,
  restoredOnboardingDraft,
  type FirstRunIntent,
} from "@/lib/onboarding/first-run-intent";

/** The onboarding draft (step, intents, country, catalogue professions) —
 *  never the name or any free text. Every access is guarded: storage may be
 *  unavailable (private mode, blocked site data) and the wizard must work.
 *
 *  WHERE IT LIVES (registration continuity, 2026-12-04). With the page's
 *  per-account key (an opaque hash, never the id) it lives in localStorage
 *  under that key, so a person who closed the tab and signs in days later
 *  continues where they stopped — production: most unfinished registrations
 *  are social sign-ins that never came back to a tab. Another account on the
 *  same device reads a different key. Without a key it stays in this tab's
 *  sessionStorage, as before.
 *
 *  A person who finishes onboarding on ANOTHER device leaves this device's
 *  draft behind. It is never read again: the wizard mounts only for an
 *  account that is not onboarded, and onboarded_at cannot be cleared by the
 *  account itself (migration 20261204130000). It holds no name and no free
 *  text (step, intents, country, registry slugs). Deliberately not
 *  swept from another page: only this page knows the per-account key.
 *
 *  EXPIRY (review round 14): the draft carries `savedAt` and is discarded
 *  on read once it has not been saved for 30 days (`onboardingDraftFresh`),
 *  so an abandoned draft on a shared browser does not stay indefinitely.
 *  SWEEP (review round 15): every wizard mount also removes the drafts of
 *  ANY account in this browser whose own valid savedAt is older than 30 days
 *  (`sweepExpiredOnboardingDrafts`), so an abandoned draft does not wait for
 *  its own account to return. Another account's fresh draft, or one without
 *  a valid savedAt, is left in place.
 *  Sign-out has no hook here and does not clear the draft. */
const ONBOARDING_DRAFT_KEY = "lm.onboarding.draft.v1";
/** `professions` is null for a draft saved before it carried them. */
type OnboardingDraft = { step: 1 | 2; intents: string[]; country: string; professions: string[] | null };
function onboardingDraftStore(accountKey: string | null): { store: Storage; key: string } {
  return accountKey
    ? { store: window.localStorage, key: `${ONBOARDING_DRAFT_KEY}:${accountKey}` }
    : { store: window.sessionStorage, key: ONBOARDING_DRAFT_KEY };
}
/** THE TAB DRAFT FROM BEFORE THE PER-ACCOUNT KEY (review round 3). Read
 *  from this tab's sessionStorage only when the account has no draft of its
 *  own yet, and always removed from the tab. It is moved under the account
 *  key ONLY when it names this account as its owner
 *  (`adoptableLegacyTabDraft`): a tab draft without an owner may have been
 *  written by another person signed in on this tab, and the tab stores no
 *  earlier session user to compare with, so it is discarded - one account's
 *  roles, country and professions never seed another account's onboarding.
 *  No draft this wizard ever wrote carries an owner, so in practice the old
 *  tab draft is discarded and the person starts the wizard again once - the
 *  safe direction, accepted (review round 4). */
function adoptLegacyTabDraft(store: Storage, key: string, accountKey: string): string | null {
  const legacy = window.sessionStorage.getItem(ONBOARDING_DRAFT_KEY);
  if (!legacy) return null;
  window.sessionStorage.removeItem(ONBOARDING_DRAFT_KEY);
  const owned = adoptableLegacyTabDraft(legacy, accountKey);
  if (!owned) return null;
  store.setItem(key, owned);
  return owned;
}
function readOnboardingDraft(accountKey: string | null): OnboardingDraft | null {
  try {
    const { store, key } = onboardingDraftStore(accountKey);
    const raw = store.getItem(key) ?? (accountKey ? adoptLegacyTabDraft(store, key, accountKey) : null);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<OnboardingDraft> & { savedAt?: unknown };
    if (!onboardingDraftFresh(d.savedAt, Date.now())) {
      store.removeItem(key);
      return null;
    }
    if (!Array.isArray(d.intents) || (d.step !== 1 && d.step !== 2)) return null;
    return {
      step: d.step,
      intents: d.intents.filter((i): i is string => typeof i === "string").slice(0, 12),
      country: typeof d.country === "string" ? d.country.slice(0, 8) : "",
      // Every catalogue profession the person picked (no count cap: the
      // catalogue itself bounds it), each once, in their order.
      professions: Array.isArray(d.professions)
        ? [...new Set(d.professions.filter((p): p is string => typeof p === "string" && PROFESSION_SLUGS.includes(p)))]
        : null,
    };
  } catch {
    return null;
  }
}
function writeOnboardingDraft(accountKey: string | null, d: OnboardingDraft): void {
  try {
    const { store, key } = onboardingDraftStore(accountKey);
    store.setItem(key, JSON.stringify({ ...d, savedAt: Date.now() }));
  } catch {
    /* storage unavailable: the wizard simply does not remember */
  }
}
/** Remove every per-account draft in this browser whose valid savedAt is
 *  older than 30 days, whichever account wrote it (`expiredOnboardingDraftKeys`). */
function sweepExpiredOnboardingDrafts(accountKey: string | null): void {
  try {
    const ls = window.localStorage;
    const prefix = `${ONBOARDING_DRAFT_KEY}:`;
    const entries: Array<[string, string | null]> = [];
    for (let i = 0; i < ls.length; i += 1) {
      const k = ls.key(i);
      if (k && k.startsWith(prefix)) entries.push([k, ls.getItem(k)]);
    }
    const current = accountKey ? `${prefix}${accountKey}` : null;
    for (const k of expiredOnboardingDraftKeys(prefix, entries, Date.now(), current)) ls.removeItem(k);
  } catch {
    /* storage unavailable: nothing to sweep */
  }
}
function clearOnboardingDraft(accountKey: string | null): void {
  try {
    const { store, key } = onboardingDraftStore(accountKey);
    store.removeItem(key);
  } catch {
    /* nothing to clear */
  }
}

/** Role cards — the START is intentionally simple (owner directive,
 *  company-role-simplicity-v1): a person either WORKS THEMSELVES or
 *  REPRESENTS A COMPANY. An agency is NOT a root role — it is a company
 *  type ('staffing_agency') picked inside the company profile; the same
 *  goes for a client / requester organisation ('client_customer').
 *  Internal identifiers stay within the DB Role contract. */
const ROLE_CARDS: { key: Role }[] = [{ key: "worker" }, { key: "company" }];

/** Universal first-run router (FIRST REAL ECOSYSTEM USE, 2026-09-03; owner
 *  correction 2026-09-26): the screen asks which parts of the world of work
 *  the person is IN today — contexts, not a role and not an episode of
 *  searching — and maps them onto the two identities above
 *  (lib/onboarding/first-run-intent.ts). Six intents, still two identities:
 *  being part of a company or team is a PERSON (the membership comes from the
 *  organisation model, never from this screen), an agency is a company TYPE,
 *  an education institution is a company CAPABILITY, a student is a person
 *  whose evidence starts in learning. Multi-select stays — one account
 *  carries all of it, and the person can change it later. */
const INTENT_CARDS: readonly FirstRunIntent[] = FIRST_RUN_INTENTS;

/** Icon for an intent card = the icon of the identity it opens. */
const INTENT_ICON_ROLE: Record<FirstRunIntent, Role> = {
  work: "worker",
  member: "worker",
  student: "worker",
  hire: "company",
  agency: "company",
  education: "company",
};

// Country names come from the canonical global country model (Intl-backed,
// localized, no hand-translated catalogue). The select offers EVERY ISO
// country — the active markets (incl. GE and US) first, then the world — with
// NO pre-selected country (PR-G: no silent Lithuania default; the user must
// actively choose). See lib/location/country-options.ts.

/** Person-first onboarding. Two steps: (1) pick one OR MORE roles (the same
 *  person can be a worker, run an agency, and buy services), (2) basic profile
 *  (display name + country). Submits the full role set via completeOnboarding;
 *  the first selected (canonical order) becomes the active workspace. */
export function OnboardingWizard({
  defaultName,
  returnTo,
  educationTypeOptions,
  saidSentence = null,
  defaultIntents = [],
  skipRoleStep = false,
  invitationToken = null,
  addressedInvitationId = null,
  invitationReviewNotice = null,
  defaultProfessionSlug = null,
  defaultProfessions = [],
  doorIntents = [],
  doorWords = null,
  employerVisibility = null,
  countryOptions: serverCountryOptions,
  draftKey = null,
}: {
  defaultName: string;
  /** Safe internal path (e.g. an invite deep link) that onboarding
   *  completion returns to instead of the role dashboard. */
  returnTo?: string | null;
  /** The person's own landing sentence when it travelled here inside
   *  `returnTo` (`/dashboard?say=…`) — shown back to them, never re-typed. */
  saidSentence?: string | null;
  /** Cards to pre-tick from that sentence (lib/onboarding/landing-handoff):
   *  a DEFAULT the person sees and can untick, not a fact declared for them. */
  defaultIntents?: readonly FirstRunIntent[];
  /** The invitation the person arrived through already determines the worker
   *  context (invitationImpliesWorkerContext): start at the profile step. The
   *  role stays editable only through the normal "change context" paths. */
  skipRoleStep?: boolean;
  /** The invitation the person arrived through (token from `next`). When they
   *  came by a path that did not already accept it (social sign-in returns
   *  through the OAuth callback), the canonical acceptance continues when they
   *  finish the profile - the e-mail binding still decides; nothing here grants
   *  a consent. Already accepted at signup -> `already_accepted`, harmless. */
  invitationToken?: string | null;
  /** The referral found WITHOUT a link that this page was rendered for (its
   *  trades and role come from it; review round 30). Posted back as
   *  `addressed_invitation_id`: finishing accepts only THAT referral (the
   *  server re-checks it is still the caller's and still eligible) or none -
   *  never a newer one that arrived while the form was open. */
  addressedInvitationId?: string | null;
  /** The review sentence, localized, when finishing here accepts a staff
   *  invitation of a named organization (owner decision 1). Shown right above
   *  the button that accepts; only then does the accept carry the notice. */
  invitationReviewNotice?: string | null;
  /** Registry profession the sentence named (exactly one), else null. */
  defaultProfessionSlug?: string | null;
  /** The trades a partner declared about an invited person (Nonstop
   *  referral P2): SUGGESTIONS the person adds with one tap — never
   *  pre-selected, never stored on their behalf. */
  defaultProfessions?: readonly ProfessionEntry[];
  /** The landing DOOR the person came through, when `returnTo` is exactly
   *  the path the first-run router hands these intents (lib/onboarding/
   *  landing-handoff, `nextPathForIntents` inverted). A door is a default,
   *  not an invitation: the person's final choice decides the destination. */
  doorIntents?: readonly FirstRunIntent[];
  /** That door's plain words (the landing button the person pressed),
   *  resolved on the server — shown back, like the sentence. */
  doorWords?: string | null;
  /** The EXISTING employer-visibility consent (DiscoverabilityConsent,
   *  source "onboarding"), rendered by the page on the server. Shown only when
   *  the person chose a worker context — equal grant / decline, nothing
   *  pre-granted. Production 2026-10-09: 0 of 22 real workers had ever been
   *  asked, so no real worker was findable by any company. */
  employerVisibility?: ReactNode;
  /** Country options named on the server (countryOptionsForLocale). */
  countryOptions?: readonly CountryOption[];
  /** Opaque per-account key (a hash made on the server): the draft then
   *  survives closing the tab. Null → this tab only. */
  draftKey?: string | null;
  /** Education-type registry labels, resolved on the SERVER (the
   *  `cvSections.educationTypes` namespace is not part of the auth client
   *  message allowlist, and must not be — the wizard ships ~31 KB, not the
   *  CV tree). Order = registry order. */
  educationTypeOptions: ReadonlyArray<{ slug: string; label: string }>;
}) {
  const t = useTranslations("auth.onboarding");
  const tProfession = useTranslations("professions");
  const locale = useLocale();

  // Registry slugs → the label in the language on screen, ordered by that
  // label. `useMemo` because the collator and 49 lookups should not re-run on
  // every keystroke in the name field.
  const professionOptions = useMemo(() => {
    const collator = new Intl.Collator(locale);
    return PROFESSION_SLUGS.map((slug) => ({
      slug,
      label: tProfession(slug),
    })).sort((a, b) => collator.compare(a.label, b.label));
  }, [locale, tProfession]);
  // Every ISO country, active markets first (global-access rule 2026-09-22:
  // MARKET PRIORITY ≠ ACCESS PERMISSION). Measured before this: the select
  // offered the 17 ACTIVE_MARKETS only, so a person in Vietnam, Ireland,
  // Saudi Arabia or the Philippines could not name their own country.
  // Named on the server when the page passes them: the browser's ICU names a
  // few countries differently from Node's and the markup must match (React
  // #418). The local build stays as the fallback for a caller without them.
  const countryOptions = useMemo(
    () => serverCountryOptions ?? countryOptionsForLocale(locale),
    [serverCountryOptions, locale],
  );
  const [step, setStep] = useState<1 | 2>(skipRoleStep && defaultIntents.length > 0 ? 2 : 1);
  // Pre-ticked from the landing sentence when one travelled here; the person
  // still sees the tick, can remove it, and must press Continue.
  const [intents, setIntents] = useState<Set<FirstRunIntent>>(
    () => new Set(defaultIntents),
  );
  // The identities the chosen intents open — the DB Role contract stays
  // worker / company; nothing else is ever submitted as a role.
  const roles = useMemo<Set<Role>>(
    () => new Set<Role>(identitiesForIntents([...intents])),
    [intents],
  );
  const intentList = useMemo(() => [...intents], [intents]);
  // The preview names the path the person actually chose: an agency, a
  // company or an education provider with no personal work context was shown
  // "import your CV, add your skills" (agency onboarding walk 2026-10-08).
  const nextStepsKey = roles.has("worker") || roles.size === 0 ? "nextSteps" : "nextStepsOrganization";
  const [displayName, setDisplayName] = useState(defaultName);
  // No pre-selected country — the user chooses (placeholder until they do).
  const [country, setCountry] = useState<string>("");
  // Same rule for the work type: no silent default, because a defaulted
  // profession would be a fact nobody stated (§7 — nothing is auto-declared
  // on a person's behalf). The ONE exception is the profession the person
  // themselves named in their landing sentence ("esu suvirintojas…") — that
  // is their statement, pre-chosen in a field they still see and submit.
  // Asked only of a worker; a company-only signup never sees it.
  //
  // A LIST, not one value (owner direction 2026-09-27). "Kokį darbą dirbi?"
  // assumed the person holds exactly one job right now; the same person can be
  // a welder AND a warehouse worker, and `worker_professions` has carried
  // several directions per worker since 0008 (one primary, the rest equal
  // members). The first chosen becomes the primary, exactly as the RPC
  // already decides it.
  const [professions, setProfessions] = useState<readonly ProfessionEntry[]>(() =>
    defaultProfessionSlug && PROFESSION_SLUGS.includes(defaultProfessionSlug)
      ? [{ slug: defaultProfessionSlug, label: null }]
      : [],
  );
  // Whether the PERSON has edited the list (review round 9): until then the
  // draft saves no professions, so opening onboarding never stores an empty
  // list that would later override a landing-flow prefill.
  const professionsEditedRef = useRef(false);
  const editProfessions = (
    update: (prev: readonly ProfessionEntry[]) => readonly ProfessionEntry[],
  ) => {
    professionsEditedRef.current = true;
    setProfessions(update);
  };
  // What the person is typing right now. Their words, untouched until they
  // add them — this is never read as a profession on its own.
  const [professionDraft, setProfessionDraft] = useState("");
  const namedSlugs = useMemo(
    () => new Set(professions.map((p) => p.slug).filter((s): s is string => !!s)),
    [professions],
  );
  const namedWords = useMemo(
    () =>
      new Set(
        professions
          .filter((p) => !p.slug && p.label)
          .map((p) => selfDeclaredProfessionKey(p.label as string)),
      ),
    [professions],
  );
  // The trades a partner declared, OFFERED as one-tap suggestions the person
  // adds themselves — never pre-selected (Nonstop referral P2).
  const declaredSuggestions = useMemo(
    () =>
      defaultProfessions.filter((p) =>
        p.slug
          ? PROFESSION_SLUGS.includes(p.slug) && !namedSlugs.has(p.slug)
          : Boolean(normalizeSelfDeclaredProfession(p.label)) &&
            !namedWords.has(selfDeclaredProfessionKey(p.label as string)),
      ),
    [defaultProfessions, namedSlugs, namedWords],
  );
  /** Registry professions whose name contains what is being typed. SUGGESTIONS,
   *  never a filter on what may be entered: anything typed can be added as it
   *  stands, matched or not. */
  const professionSuggestions = useMemo(() => {
    const q = selfDeclaredProfessionKey(professionDraft);
    if (q.length < 1) return [];
    const fold = (v: string) =>
      v
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();
    const folded = fold(q);
    return professionOptions
      .filter((p) => !namedSlugs.has(p.slug) && fold(p.label).includes(folded))
      .slice(0, 6);
  }, [professionDraft, professionOptions, namedSlugs]);

  const showProfession = (entry: ProfessionEntry): string =>
    professionDisplayName(entry, (slug) =>
      tProfession.has(slug) ? tProfession(slug) : null,
    ) ?? "";

  function addRegistryProfession(slug: string) {
    editProfessions((prev) =>
      prev.some((p) => p.slug === slug) ? prev : [...prev, { slug, label: null }],
    );
    setProfessionDraft("");
  }

  /** Add exactly what the person typed. No catalogue lookup, no correction,
   *  no guess — if the registry does not carry it, it is still theirs. */
  function addOwnWords() {
    const words = normalizeSelfDeclaredProfession(professionDraft);
    if (!words) return;
    const key = selfDeclaredProfessionKey(words);
    editProfessions((prev) =>
      namedWords.has(key) ? prev : [...prev, { slug: null, label: words }],
    );
    setProfessionDraft("");
  }
  // Student intent: WHERE the person studies becomes a real, current
  // education record (the canonical "I am studying" state) — asked only when
  // that intent is picked, never declared on anyone's behalf.
  const [institutionName, setInstitutionName] = useState<string>("");
  const [programOrField, setProgramOrField] = useState<string>("");
  const [educationTypeSlug, setEducationTypeSlug] = useState<string>("other");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // A field that failed validation is named AT the field (aria-invalid +
  // aria-describedby + the message right under it) and focused — the error
  // line above the submit button sat ~700 px below the country field on a
  // phone, with the field itself unmarked (UX review 2026-10-24, 1.4).
  const [fieldError, setFieldError] = useState<"name" | "country" | null>(null);
  const fieldIds = useId();
  const nameInputId = `${fieldIds}-name`;
  const nameErrorId = `${fieldIds}-name-error`;
  const countryButtonId = `${fieldIds}-country`;
  const countryErrorId = `${fieldIds}-country-error`;

  // Activation funnel (P0-A): the wizard mounting = onboarding started.
  const startedRef = useRef(false);
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    trackFunnel(FUNNEL_EVENTS.onboardingStarted);
  }, []);

  // KEEP THE PLACE (activation audit 2026-10-26): step, intents and country
  // lived only in React state, so a reload, a language switch or Back sent a
  // person who had reached step 2 to step 1 again — production showed the
  // people who never finished restarting the wizard ~3x as often as those
  // who did. The draft rides in sessionStorage (this tab only, no server, no
  // personal text — the name stays out), is restored once after hydration
  // and cleared when onboarding completes. Storage can be unavailable
  // (private mode): every access is guarded and the wizard works without it.
  const draftRestoredRef = useRef(false);
  // The roles the draft held before this visit: while an invitation settles
  // the role, they are what the draft keeps (draftRolesToSave).
  const savedDraftRolesRef = useRef<{ step: 1 | 2; intents: string[] } | null>(null);
  useEffect(() => {
    if (draftRestoredRef.current) return;
    draftRestoredRef.current = true;
    sweepExpiredOnboardingDrafts(draftKey);
    const draft = readOnboardingDraft(draftKey);
    if (!draft) return;
    savedDraftRolesRef.current = { step: draft.step, intents: draft.intents };
    // The invitation wins over the draft's roles; the draft's catalogue
    // professions win over the landing default (restoredOnboardingDraft).
    const restored = restoredOnboardingDraft(draft, { skipRoleStep });
    if (restored.intents) setIntents(new Set(restored.intents));
    if (restored.step) setStep(restored.step);
    if (draft.country && countryOptions.some((o) => o.value === draft.country)) setCountry(draft.country);
    // Registry slugs only — the person's own words are never stored.
    if (restored.professions) {
      // A saved list was the person's own edit: keep saving it.
      professionsEditedRef.current = true;
      setProfessions(restored.professions.map((slug) => ({ slug, label: null })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restore exactly once, after hydration
  }, []);
  useEffect(() => {
    if (!draftRestoredRef.current) return;
    writeOnboardingDraft(draftKey, {
      // The invitation's default role is never saved as the person's choice.
      ...draftRolesToSave({ skipRoleStep }, { step, intents: [...intents] }, savedDraftRolesRef.current),
      country,
      professions: draftProfessionsToSave(
        professionsEditedRef.current,
        professions.flatMap((p) => (p.slug && !p.label ? [p.slug] : [])),
      ),
    });
  }, [draftKey, skipRoleStep, step, intents, country, professions]);
  // Step 2 opens at its own top, not at step 1's scroll offset (its heading
  // and first field were off-screen on a phone).
  const firstStepRenderRef = useRef(true);
  useEffect(() => {
    if (firstStepRenderRef.current) {
      firstStepRenderRef.current = false;
      return;
    }
    if (step === 2) window.scrollTo({ top: 0 });
  }, [step]);

  function toggleIntent(i: FirstRunIntent) {
    setIntents((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else {
        next.add(i);
        // Identity-selection funnel signal (Pre-Advertising Launch
        // Readiness v1): fire only when an intent is ADDED, carrying the
        // coarse identity it opens and the intent itself — never any
        // identifying value.
        trackFunnel(FUNNEL_EVENTS.roleSelected, {
          role_context: INTENT_IDENTITY[i],
          intent: i,
        });
      }
      return next;
    });
  }

  function submit() {
    // Production 2026-10-26: 14 of 19 stuck sign-ups opened the profile step
    // and none submitted it; a failed check here was invisible. Each refusal
    // now names itself (bounded code, no PII) so the drop-off has a cause.
    const refuse = (code: string) =>
      trackFunnelFailure(FUNNEL_EVENTS.onboardingStepProfileCompleted, code, { step: "profile" });
    if (roles.size === 0) {
      // Was a silent return: the button did nothing. Say why and go back.
      refuse("no_role");
      setError(t("error_role_required"));
      setStep(1);
      return;
    }
    setError(null);
    setFieldError(null);
    if (!displayName.trim()) {
      refuse("name_missing");
      setFieldError("name");
      document.getElementById(nameInputId)?.focus();
      return;
    }
    if (!country) {
      refuse("country_missing");
      setFieldError("country");
      const toggle = document.getElementById(countryButtonId);
      toggle?.scrollIntoView({ block: "center" });
      toggle?.focus({ preventScroll: true });
      return;
    }
    // NO profession check. A person may not be working right now, may hold
    // several professions, or may simply not want to name one at the door
    // (owner direction 2026-09-27) — and the platform already reads an
    // occupation off the work itself when none was declared
    // (`bestEvidencedProfession`, guard no-mandatory-profession). An empty
    // field means "not stated here", never "has no profession".
    if (asksForCurrentEducation(intentList) && institutionName.trim().length < 2) {
      refuse("institution_missing");
      setError(t("step2.errorInstitution"));
      return;
    }
    const form = new FormData();
    form.set("intents", intentList.join(","));
    if (asksForCurrentEducation(intentList)) {
      form.set("institution_name", institutionName.trim());
      form.set("program_or_field", programOrField.trim());
      form.set("education_type_slug", educationTypeSlug);
    }
    // canonical order keeps the chosen primary deterministic server-side
    form.set(
      "roles",
      ROLE_CARDS.map((c) => c.key).filter((k) => roles.has(k)).join(","),
    );
    form.set("locale", locale);
    form.set("display_name", displayName.trim());
    form.set("country", country);
    // Registry picks keep the fields `complete_onboarding` has always read —
    // `profession_slug` is still the primary — and the person's OWN WORDS ride
    // beside them in their own field, so neither kind can be mistaken for the
    // other. The locale goes too: it is the language of THIS session, the only
    // honest source for what language they wrote in.
    if (roles.has("worker")) {
      const registrySlugs = professions
        .map((p) => p.slug)
        .filter((slug): slug is string => !!slug);
      // The words still sitting in the field count too (Codex P2 on #1880,
      // verified): somebody who types their profession and presses Finish
      // without pressing Add has answered the question, and silently dropping
      // what they can still see on screen is the same defect this whole slice
      // exists to fix. Added last, and only when it is not already in the list.
      const ownWords = professions
        .filter((p) => !p.slug && p.label)
        .map((p) => p.label as string);
      const pending = normalizeSelfDeclaredProfession(professionDraft);
      if (
        pending &&
        !ownWords.some(
          (w) =>
            selfDeclaredProfessionKey(w) === selfDeclaredProfessionKey(pending),
        )
      ) {
        ownWords.push(pending);
      }
      if (registrySlugs.length > 0) {
        form.set("profession_slug", registrySlugs[0]);
        form.set("profession_slugs", registrySlugs.join(","));
      }
      if (ownWords.length > 0) {
        form.set("profession_labels", serializeSelfDeclaredProfessions(ownWords));
      }
    }
    // A deep link (invitation) still wins; otherwise a company identity goes
    // straight to the one canonical setup form with the intent's presets.
    // A landing DOOR is not a deep link (window 6, lanes F + C): its path is
    // exactly what its pre-ticked card routes to, so the person's final
    // choice decides — keeping the tick lands on the door's own path, and a
    // corrected choice ("Ieškau darbo" after the institution door) is not
    // dragged back to the organisation setup.
    const cameThroughDoor = doorIntents.length > 0;
    if (returnTo && !cameThroughDoor) {
      form.set("next", returnTo);
    } else {
      const routedNext = nextPathForIntents(intentList);
      if (routedNext) form.set("next", routedNext);
    }
    if (addressedInvitationId) form.set("addressed_invitation_id", addressedInvitationId);
    // Primary role = first selected in canonical order (mirrors the
    // server-side primary derivation). Coarse, non-identifying.
    const primaryRole = ROLE_CARDS.map((c) => c.key).find((k) =>
      roles.has(k),
    );
    // Per-step drop-off signal (Pilot Onboarding and Measurement v1): the
    // profile step was filled in and SUBMITTED with valid inputs. Server
    // confirmation stays a separate event (onboarding_completed), so
    // "submitted but failed server-side" remains distinguishable from
    // "abandoned the form". Bounded metadata only — never PII.
    trackFunnel(FUNNEL_EVENTS.onboardingStepProfileCompleted, {
      step: "profile",
      role_context: primaryRole,
      intent: intentList.join(","),
    });
    start(async () => {
      try {
        // The person's analytics choice on this device (it lives in this
        // browser's storage, so the server cannot read it) and, only after a
        // yes, this device's first-touch campaign (the server's fallback when
        // the account record carries none): the server records
        // signup_completed only on an explicit yes. Both are read AFTER every
        // await, right before the payload is built (Codex P2), so a choice
        // withdrawn while the invitation is accepted is what is sent.
        // With a yes, the later-visit repair is marked PENDING first: the
        // write's outcome cannot come back through the action's redirect
        // (Codex P1). An invitation found WITHOUT its token is accepted by
        // completeOnboarding on the server, after it settles the role.
        await submitOnboardingWithSignupConsent(form, {
          before: async () => {
            if (invitationToken) {
              try {
                await acceptInvitationAfterSignup({
                  token: invitationToken,
                  locale,
                  surface: "onboarding",
                  reviewNotice: invitationReviewNotice ? REVIEW_NOTICE_VERSION : null,
                });
              } catch (e) {
                console.error("[onboarding] invitation auto-accept failed:", e);
              }
            }
          },
          readChoice: () => readAnalyticsConsent()?.choice ?? "none",
          // RESIDUAL (stated, Codex P2): on a shared browser this device
          // record may be another person's earlier click. The recorder uses
          // it only when the account record has no campaign of its own, and
          // replaces it with the account's campaign later; the same exposure
          // as the browser event on main, which read this same record.
          readFirstTouch: () => getStoredFirstTouchRecord(),
          markPending: markSignupRepairPending,
          submit: completeOnboarding,
        });
        clearOnboardingDraft(draftKey);
        // Reached only if the runtime resolves the action instead of
        // throwing NEXT_REDIRECT — exactly one of these two success
        // paths runs, so the event never double-fires.
        // First-touch campaign attribution rides UNDER the explicit keys
        // (2026-09-20): onboarding completion is the END of the campaign →
        // job → registration handoff and was the one step carrying no
        // campaign at all. BOTH success paths merge it, or the redirect path
        // (the usual one) would silently drop the attribution.
        trackFunnel(FUNNEL_EVENTS.onboardingCompleted, {
          ...getFirstTouchAttribution(),
          role_context: primaryRole,
          // The precise actor (student / education / agency …) — without it
          // the TTFV bucketing only had the coarse identity on this row.
          intent: intentList.join(","),
        });
      } catch (e) {
        // A successful onboarding ends in a server-side redirect
        // (NEXT_REDIRECT throws), so this branch — not code after the
        // await — is the reliable success signal. trackFunnel is
        // fire-and-forget, safe before the rethrow.
        if (e instanceof Error && /NEXT_REDIRECT/.test(e.message)) {
          clearOnboardingDraft(draftKey);
          trackFunnel(FUNNEL_EVENTS.onboardingCompleted, {
            ...getFirstTouchAttribution(),
            role_context: primaryRole,
            intent: intentList.join(","),
          });
          throw e;
        }
        console.error("[onboarding] completeOnboarding failed:", e);
        setError(t("error_generic"));
      }
    });
  }


  // THE PHONE ACTION BAR TAKES THE ROOM IT ACTUALLY NEEDS. The bar is fixed to the
  // bottom of the screen on a phone, and the step reserves space under its content so
  // nothing ends there. A fixed guess (128 / 144 px) was too small once the bar held a
  // multi-line refusal above two stacked buttons at 360 px. The step now reserves the
  // bar's measured height, kept current as the bar grows and shrinks; the guess is only
  // the value before the first measurement.
  const [actionBar, setActionBar] = useState<HTMLDivElement | null>(null);
  const [barHeight, setBarHeight] = useState<number | null>(null);
  useEffect(() => {
    if (!actionBar || typeof ResizeObserver === "undefined") return;
    const measure = () => setBarHeight(Math.ceil(actionBar.getBoundingClientRect().height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(actionBar);
    return () => observer.disconnect();
  }, [actionBar]);
  const barReserve = barHeight === null ? undefined : ({ "--onboarding-bar": `${barHeight + 16}px` } as CSSProperties);

  // A FIELD THAT TAKES FOCUS IS NOT LEFT UNDER THE BAR. A browser scrolls a focused
  // field to the edge of the screen, not above something drawn over it, so tabbing
  // down the profile on a phone could put the caret behind the bar. When focus lands
  // on something the fixed bar covers, the page moves it to the middle of the screen.
  const keepFocusClearOfBar = (event: FocusEvent<HTMLElement>) => {
    if (!actionBar || getComputedStyle(actionBar).position !== "fixed") return;
    const target = event.target as HTMLElement;
    if (actionBar.contains(target)) return;
    // Keyboard focus only. A tap or a click focuses what it lands on as well, and moving the
    // page between the press and the release makes the browser drop the click: the card a
    // person tapped would not be chosen (isolated walk P-1, 2026-11-14).
    if (!target.matches(":focus-visible")) return;
    const barTop = actionBar.getBoundingClientRect().top;
    if (target.getBoundingClientRect().bottom > barTop - 8) target.scrollIntoView({ block: "center" });
  };

  if (step === 1) {
    return (
      <div className="flex flex-col gap-6 pb-[var(--onboarding-bar,8rem)] sm:pb-0" style={barReserve} onFocus={keepFocusClearOfBar} data-testid="onboarding-step-role">
        <header className="flex flex-col gap-3">
          <h1 className="font-display text-3xl font-bold tracking-tightest text-text-primary">
            {t("rolePicker.intentHeading")}
          </h1>
          {/*
           * Doctrine §5.5 — no person fits in one category — still holds, and
           * the multi-select promise is still stated BEFORE anything is
           * picked. What changed (owner, 2026-09-23) is how much saying it
           * costs: this used to be a bordered callout carrying three
           * sentences, including an explanation of the person/organisation
           * split. On a 375px screen that pushed the cards themselves below
           * the fold, so the first thing a new person met was a paragraph
           * about the product instead of the choices that ARE the product.
           *
           * The rule is now one short line, and the cards do the explaining.
           * The callout styling is gone with it: a box around a single
           * sentence is chrome, and the brief was explicitly that no second
           * explanation box replaces the first. The person/organisation
           * distinction is not lost — it is carried by the cards and by the
           * workspace model itself, which is where it is real rather than
           * described.
           */}
          <p
            className="text-sm leading-relaxed text-text-secondary"
            data-testid="onboarding-role-multi-note"
          >
            {t("rolePicker.intentNote")}
          </p>
          {/* The landing sentence, shown back (walk-real-person-join,
              2026-09-06): the person is not asked again what they just
              wrote — the matching card is ticked below, and they can change
              it. Nothing is submitted until Continue → Finish. */}
          {saidSentence && (
            <p
              className="text-sm leading-relaxed text-text-secondary"
              data-testid="onboarding-said"
              data-preselected={defaultIntents.length > 0 ? "1" : "0"}
            >
              <span className="text-text-muted">{t("rolePicker.saidLabel")}</span>{" "}
              <span className="font-medium text-text-primary">
                &bdquo;{saidSentence}&ldquo;
              </span>
              {defaultIntents.length > 0 && (
                <>
                  {" "}
                  <span className="text-text-muted">{t("rolePicker.saidHint")}</span>
                </>
              )}
            </p>
          )}
          {/* The landing door, shown back (lanes F + C, 2026-09-06): the
              person who pressed "Atstovauju mokyklai, kolegijai ar
              universitetui" is not asked to guess which card is theirs —
              the card that door routes to is ticked below, with the same
              hint, and they can change it. */}
          {!saidSentence && doorWords && defaultIntents.length > 0 && (
            <p
              className="text-sm leading-relaxed text-text-secondary"
              data-testid="onboarding-door"
              data-preselected="1"
            >
              <span className="text-text-muted">{t("rolePicker.doorLabel")}</span>{" "}
              <span className="font-medium text-text-primary">
                &bdquo;{doorWords}&ldquo;
              </span>{" "}
              <span className="text-text-muted">{t("rolePicker.saidHint")}</span>
            </p>
          )}
        </header>

        {/* The one instruction of the step (UX gap SH-2): why Continue is not
            active yet. It goes with the first pick. */}
        {!error && intents.size === 0 && (
          <p className="text-xs leading-relaxed text-text-muted" data-testid="onboarding-continue-hint">
            {t("role_step_hint")}
          </p>
        )}

        {/* Desktop: all six cards share ONE height — the tallest card's —
            across all three rows (`sm:auto-rows-fr` makes every implicit
            row as tall as the tallest, `sm:h-full` makes each card fill its
            cell), so tops and bottoms line up and the gaps stay equal.
            Mobile (one column) keeps each card's natural height. */}
        <ul
          className="grid grid-cols-1 gap-3 sm:auto-rows-fr sm:grid-cols-2"
          data-testid="onboarding-intents"
        >
          {INTENT_CARDS.map((intent) => {
            const selected = intents.has(intent);
            return (
              <li key={intent}>
                <button
                  type="button"
                  onClick={() => toggleIntent(intent)}
                  aria-pressed={selected}
                  data-testid={`onboarding-intent-${intent}`}
                  className={cn(
                    "flex w-full items-start gap-3 rounded-md border bg-ink-800 p-4 text-left transition-colors sm:h-full",
                    selected
                      ? "border-brand-orange ring-1 ring-brand-orange"
                      : "border-ink-500 hover:border-text-muted",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded border text-meta",
                      selected
                        ? "border-brand-orange bg-brand-orange text-ink-900"
                        : "border-ink-500 text-transparent",
                    )}
                  >
                    ✓
                  </span>
                  <span className="flex flex-col gap-1">
                    <span className="flex items-center gap-2">
                      <RoleIcon
                        role={INTENT_ICON_ROLE[intent]}
                        className="h-5 w-5 text-text-secondary"
                      />
                      <span className="font-display text-sm font-semibold text-text-primary">
                        {t(`rolePicker.intent.${intent}.title`)}
                      </span>
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        {/* ON A PHONE THE WAY FORWARD STAYS ON SCREEN. Six cards in one column
            put this button 1.7–2.1 screens down (measured 2026-11-13, 360×560
            and 390×664), and choosing a card showed only a tick: nothing said
            a button existed below. The bar is FIXED to the bottom of the
            screen while the cards scroll under it (`sticky` cannot do this
            here: `html` and `body` both clip overflow, which makes the body
            the scroll container and leaves a sticky child at the end of the
            page). The step reserves the bar's height below its content, so
            nothing ends up underneath it. From `sm` up it is the ordinary
            in-flow button it always was. Solid background, no blur. */}
        <div className="fixed inset-x-0 bottom-0 z-10 flex flex-col gap-2 border-t border-ink-600 bg-ink-900 px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:static sm:border-0 sm:bg-transparent sm:p-0" data-testid="onboarding-action-bar" ref={setActionBar}>
          {error && (
            <p className="text-xs text-state-danger" role="alert">
              {error}
            </p>
          )}
          <Button
            type="button"
            disabled={intents.size === 0}
            data-testid="onboarding-intents-continue"
            onClick={() => {
              // Per-step drop-off signal (Pilot Onboarding and Measurement
              // v1): the role step is DONE the moment the user advances.
              // Bounded metadata only — a coarse step label + the intent set.
              trackFunnel(FUNNEL_EVENTS.onboardingStepRoleCompleted, {
                step: "role",
                intent: intentList.join(","),
              });
              setStep(2);
            }}
            className="min-h-11 w-full rounded-xl sm:w-auto sm:self-start"
          >
            {t("rolePicker.continue")}
          </Button>
        </div>
      </div>
    );
  }

  // A person joining through a staff invitation must MEET the review notice
  // before they can accept: submitting records that it was shown. The notice
  // sits right above the submit, in the page flow, so for them the button
  // stays in the flow too — fixing it to the screen would let them submit
  // with the notice still below the fold.
  const reviewNoticeShown = Boolean(invitationToken && invitationReviewNotice);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className={cn("flex flex-col gap-5", !reviewNoticeShown && "pb-[var(--onboarding-bar,9rem)] sm:pb-0")}
      style={reviewNoticeShown ? undefined : barReserve}
      onFocus={keepFocusClearOfBar}
      noValidate
    >
      <header>
        <h1 className="font-display text-3xl font-bold tracking-tightest text-text-primary">
          {t("step2.heading")}
        </h1>
      </header>

      <label className="flex flex-col gap-1.5 text-xs text-text-secondary">
        {t("display_name_label")}
        <input
          id={nameInputId}
          name="display_name"
          value={displayName}
          onChange={(e) => {
            setDisplayName(e.target.value);
            if (fieldError === "name") setFieldError(null);
          }}
          required
          autoComplete="name"
          aria-invalid={fieldError === "name" ? true : undefined}
          aria-describedby={fieldError === "name" ? nameErrorId : undefined}
          className={AUTH_INPUT_CLASS}
          data-testid="onboarding-display-name"
        />
        {fieldError === "name" ? (
          <span id={nameErrorId} role="alert" className="text-xs text-state-danger" data-testid="onboarding-name-error">
            {t("error_name_required")}
          </span>
        ) : null}
      </label>

      {/* SEARCHABLE (owner direction 2026-09-27). The list is every ISO
          country and stays that way — the global-access rule is that a market
          list orders it, never shortens it. What was wrong was the only way
          IN: 249 rows of scrolling, measured on production as a person in
          Germany unable to find Vokietija. Typing "Vok" now answers, through
          the canonical fold and the ONE country resolver
          (`filterCountryOptions`), with no second list of countries anywhere,
          and an exactly-named country ("DE", "Germany") leading the rest. */}
      {/* A <div>, not a <label>. A `<label>` forwards a click on ANY
          descendant to its labelled control, and `<button>` is labelable — so
          with the listbox inside a label, clicking a country closed the panel
          and the forwarded click on the toggle reopened it immediately
          (measured in Chromium: aria-expanded stayed "true" after a pick).
          A label cannot label a div-based listbox anyway; the control carries
          its own `aria-label`. */}
      <div
        className="flex flex-col gap-1.5 text-xs text-text-secondary"
        data-testid="onboarding-country-field"
      >
        <span>{t("country_label")}</span>
        <DarkListbox
          name="country"
          value={country}
          onChange={(next) => {
            setCountry(next);
            if (fieldError === "country") setFieldError(null);
          }}
          options={countryOptions}
          placeholder={t("country_placeholder")}
          ariaLabel={t("country_label")}
          searchable
          filter={filterCountryOptions}
          exactMatch={exactCountryOption}
          searchPlaceholder={t("country_search_placeholder")}
          searchEmptyLabel={t("country_search_empty")}
          testId="onboarding-country"
          buttonId={countryButtonId}
          invalid={fieldError === "country"}
          describedBy={fieldError === "country" ? countryErrorId : undefined}
        />
        {fieldError === "country" ? (
          <span id={countryErrorId} role="alert" className="text-xs text-state-danger" data-testid="onboarding-country-error">
            {t("error_country_required")}
          </span>
        ) : null}
      </div>

      {/* WHAT WORK THIS PERSON DOES — asked here because this is the moment
          of highest intent, and because it is the field the rest of the
          product reads: the match engine's subject, the profile-directed pool
          of external ads and the CV work direction.

          ASKED, NEVER REQUIRED, AND NEVER JUST ONE (owner direction
          2026-09-27). Three things were wrong with asking it as one mandatory
          pick. It assumed the person is working right now — somebody between
          jobs had to name a job to get through the door. It assumed ONE — the
          same person can be a welder and a warehouse worker, and
          `worker_professions` has held several directions per worker since
          0008. And a first answer read as a lock on a profile the person had
          not built yet.

          Registry values, from the platform's own 49-row `professions` table,
          sorted by the LOCALIZED label so the list reads alphabetically in the
          language on screen. A profession the registry does not carry cannot
          be stored anywhere today — `worker_professions.profession_id` is a
          foreign key, and there is no person-scoped free-text occupation
          column in the schema — so the field offers what it can honestly keep
          and nothing it would silently drop. */}
      {asksForCurrentEducation(intentList) && (
        <fieldset
          className="flex flex-col gap-3 rounded-md border border-ink-500 bg-ink-800 p-4"
          data-testid="onboarding-student-fields"
        >
          <legend className="px-1 font-display text-sm font-semibold text-text-primary">
            {t("step2.studentHeading")}
          </legend>
          <label className="flex flex-col gap-1.5 text-xs text-text-secondary">
            {t("step2.institutionLabel")}
            <input
              name="institution_name"
              value={institutionName}
              onChange={(e) => setInstitutionName(e.target.value)}
              placeholder={t("step2.institutionPlaceholder")}
              required
              minLength={2}
              maxLength={200}
              data-testid="onboarding-institution"
              className={AUTH_INPUT_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-xs text-text-secondary">
            {t("step2.programLabel")}
            <input
              name="program_or_field"
              value={programOrField}
              onChange={(e) => setProgramOrField(e.target.value)}
              maxLength={200}
              data-testid="onboarding-program"
              className={AUTH_INPUT_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-xs text-text-secondary">
            {t("step2.educationTypeLabel")}
            <select
              name="education_type_slug"
              value={educationTypeSlug}
              onChange={(e) => setEducationTypeSlug(e.target.value)}
              data-testid="onboarding-education-type"
              className={AUTH_INPUT_CLASS}
            >
              {educationTypeOptions.map((o) => (
                <option key={o.slug} value={o.slug}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
      )}

      {roles.has("worker") && (
        <div
          className="flex flex-col gap-1.5 text-xs text-text-secondary"
          data-testid="onboarding-profession-field"
        >
          <span>{t("profession_label")}</span>
          {/* What the person has named so far — registry professions and their
              own words in ONE list, because to them they are the same kind of
              answer. Each is removable, so a mistake is not a trap. */}
          {professions.length > 0 && (
            <ul
              className="flex flex-wrap gap-2"
              data-testid="onboarding-profession-chosen"
            >
              {professions.map((entry) => {
                const key = entry.slug ?? `own:${entry.label}`;
                return (
                  <li key={key}>
                    <span
                      className="inline-flex items-center gap-2 rounded-full border border-brand-blue/30 bg-brand-blue/10 py-1 pl-3 pr-1 text-sm text-text-primary"
                      data-own={entry.slug ? "0" : "1"}
                    >
                      {showProfession(entry)}
                      <button
                        type="button"
                        onClick={() =>
                          editProfessions((prev) =>
                            prev.filter((p) =>
                              entry.slug
                                ? p.slug !== entry.slug
                                : p.slug !== null || p.label !== entry.label,
                            ),
                          )
                        }
                        aria-label={t("profession_remove")}
                        data-testid={`onboarding-profession-remove-${key}`}
                        className="flex h-6 w-6 flex-none items-center justify-center rounded-full text-text-muted transition-colors hover:bg-state-danger/10 hover:text-state-danger"
                      >
                        ✕
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {/* A TEXT FIELD, not a closed list (owner direction 2026-09-27): the
              classifier may suggest, it may not be the list of permitted human
              answers. The registry offers matches as the person types; whatever
              they write can be added exactly as written, matched or not. */}
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap gap-2 sm:flex-nowrap">
              <input
                type="text"
                value={professionDraft}
                onChange={(e) => setProfessionDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    // Enter adds the words — it never silently picks a
                    // suggestion on the person's behalf.
                    e.preventDefault();
                    addOwnWords();
                  }
                }}
                placeholder={t("profession_placeholder")}
                aria-label={t("profession_label")}
                maxLength={SELF_DECLARED_PROFESSION_MAX_LENGTH}
                data-testid="onboarding-profession-input"
                className={`${AUTH_INPUT_CLASS} basis-full sm:basis-0 sm:flex-1`}
              />
              <Button
                type="button"
                variant="secondary"
                disabled={!normalizeSelfDeclaredProfession(professionDraft)}
                onClick={addOwnWords}
                data-testid="onboarding-profession-add"
                className="flex-none rounded-md"
              >
                {t("profession_add")}
              </Button>
            </div>
            {professionDraft.trim() === "" && declaredSuggestions.length > 0 && (
              <ul className="flex flex-wrap gap-2" data-testid="onboarding-declared-suggestions">
                {declaredSuggestions.map((p) => (
                  <li key={p.slug ?? `l:${p.label}`}>
                    <button
                      type="button"
                      onClick={() =>
                        p.slug
                          ? addRegistryProfession(p.slug)
                          : editProfessions((prev) => [...prev, { slug: null, label: p.label }])
                      }
                      data-testid="onboarding-declared-suggestion"
                      className="rounded-full border border-dashed border-ink-500 px-3 py-1 text-sm text-text-secondary transition-colors hover:border-text-muted hover:text-text-primary"
                    >
                      + {showProfession(p)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {professionSuggestions.length > 0 && (
              <ul
                className="flex flex-wrap gap-2"
                data-testid="onboarding-profession-suggestions"
              >
                {professionSuggestions.map((p) => (
                  <li key={p.slug}>
                    <button
                      type="button"
                      onClick={() => addRegistryProfession(p.slug)}
                      data-testid={`onboarding-profession-suggestion-${p.slug}`}
                      className="rounded-full border border-ink-500 bg-ink-800 px-3 py-1 text-sm text-text-secondary transition-colors hover:border-text-muted hover:text-text-primary"
                    >
                      {p.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <span className="text-meta leading-relaxed text-text-muted">
            {t("profession_hint")}
          </span>
        </div>
      )}

      {employerVisibility && roles.has("worker") ? (
        <div data-testid="onboarding-employer-visibility">{employerVisibility}</div>
      ) : null}

      {/* Landing→profile continuity (DESIGN.md): the real profile the user
          builds next, as concept labels only (no fake data, nothing
          auto-verified). Folded by default (owner 2026-11-22, decision 0032):
          four numbered lines and a note sat between the fields and Finish on
          every phone; the title alone says what is next, and the steps stay
          one tap away. */}
      <Fold title={t(`${nextStepsKey}.eyebrow`)} testId="onboarding-next-steps">
        <ul className="flex flex-col gap-2">
          {(["s1", "s2", "s3", "s4"] as const).map((k, i) => (
            <li
              key={k}
              className="flex items-start gap-2.5 text-sm leading-relaxed text-text-secondary"
            >
              <span className="mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-full border border-brand-blue/30 bg-brand-blue/10 font-mono text-meta font-semibold text-brand-blue">
                {i + 1}
              </span>
              {t(`${nextStepsKey}.${k}`)}
            </li>
          ))}
        </ul>
        <p className="text-xs leading-relaxed text-text-muted">
          {t(`${nextStepsKey}.note`)}
        </p>
      </Fold>

      {invitationToken && invitationReviewNotice ? (
        <StaffReviewNotice text={invitationReviewNotice} testId="onboarding-review-notice" />
      ) : null}

      {/* The submit stays on screen on a phone (it sat 2.7–3.4 screens down,
          below fields that are mostly optional), and a refusal is said right
          above it instead of somewhere down the page. Same bar as step 1 —
          except for an invited staff member, who keeps the in-flow button
          directly under the review notice (see reviewNoticeShown). */}
      <div
        ref={setActionBar}
        className={cn(
          "flex flex-col gap-2",
          !reviewNoticeShown &&
            "fixed inset-x-0 bottom-0 z-10 border-t border-ink-600 bg-ink-900 px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:static sm:border-0 sm:bg-transparent sm:p-0",
        )}
        data-testid="onboarding-action-bar"
      >
        {error && (
          <p className="text-xs text-state-danger" role="alert">
            {error}
          </p>
        )}
        {/* One row on a phone too (UX_GAPS ST-4): stacked, Back under Finish
            made the fixed bar 125 px. The submit stays first in the DOM (focus
            order); row-reverse shows Back on its left. */}
        <div className="flex flex-row-reverse items-center gap-3 sm:flex-row">
          <Button
            type="submit"
            disabled={pending}
            data-testid="onboarding-submit"
            className="min-h-11 flex-1 rounded-xl sm:w-auto sm:flex-none"
          >
            {pending ? t("saving") : t("step2.continue")}
          </Button>
          {!skipRoleStep && (
            <button
              type="button"
              onClick={() => setStep(1)}
              disabled={pending}
              className="min-h-11 px-2 text-xs text-text-muted hover:text-text-secondary disabled:opacity-60"
            >
              {t("back")}
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
