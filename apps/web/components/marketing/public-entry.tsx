"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight } from "lucide-react";

import { AuthCtaLink } from "@/components/layouts/auth-cta-link";
import { buttonLinkClassName } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Link } from "@/lib/i18n/navigation";
// The field renders with the small carry half only. The READING half
// (`readPublicEntry`, which imports the whole intent router) is loaded on
// first use, so a visitor who never types does not download or parse it
// (lighter landing first screen, 2026-11-12).
import {
  entryDoorHref,
  entryRequestRoute,
  PUBLIC_ENTRY_MAX_CHARS,
  type EntryDoor,
} from "@/lib/marketing/public-entry-carry";
import type { PublicEntryReading } from "@/lib/marketing/public-entry";
import type { FirstRunIntent } from "@/lib/onboarding/first-run-intent";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { trackFunnel } from "@/lib/telemetry/task";
import { cn } from "@/lib/utils";

/**
 * THE PUBLIC ENTRY — the first screen understands a real sentence.
 *
 * Frozen design contract 2026-09-05, package P1. The visitor types what they
 * need in their own words; the SAME deterministic router the authenticated
 * conversation dispatches through reads it (read-only, through
 * `lib/marketing/public-entry.ts`); the page says what it understood in
 * ordinary human words and opens the two real doors — create an account or
 * log in — with the sentence carried in `?next=` so it arrives at the
 * conversation root after auth through the existing return-path mechanism.
 *
 * WHAT THIS IS NOT. Not a scripted scenario, not a worked example on the
 * visitor's topic, not a copy of the chat component, not a second intent
 * vocabulary. When the router cannot read the sentence the page asks ONE
 * question with exactly two chips — work / hire, the first-run families
 * onboarding itself asks about — and says so instead of answering a question
 * nobody asked.
 *
 * NUMBERS. The line under the field prints the public counts the page
 * already resolved from the ONE canonical market reader; when that reader
 * could not answer, the line is omitted — never a stale constant.
 *
 * TELEMETRY. One `landing_intent` event per reading, through the anon-insert
 * path: the routed intent id (or "unrecognised" / "chip"), the family and
 * the resolution. The sentence is never recorded.
 */

export type EntrySupply = {
  readonly vacancies: number;
  readonly employers: number;
  readonly refreshedAt: string | null;
};

/** The two chips of the one question. The FIRST-RUN families onboarding
 *  asks about — not a new taxonomy. */
const QUESTION_CHIPS = ["work", "hire"] as const satisfies readonly FirstRunIntent[];

/** The example sentences under the field, keyed for i18n. Each is routed
 *  LIVE through the same router when tapped — nothing here is pre-answered. */
export const EXAMPLE_KEYS = [
  "hire",
  "work",
  "internship",
  // Window 6 (2026-09-06, gap G-D1): a professional worker, a service need
  // and a service offer — the same live routing, no pre-answer. Each reading
  // is pinned per locale in lib/marketing/public-entry.test.ts.
  "professional",
  "needService",
  "offerService",
  // ── Window 11 (2026-09-07, owner §16/§18): the examples must span the
  //    GRAPH, not one edge of it. Every sentence above is a person or a
  //    company looking for the other — which is exactly the reading §16 says
  //    a visitor leaves with ("job board + worker profile + work journal").
  //    These four are the directions that reading has no room for, and each
  //    lands on a capability that already exists:
  //      offerCapacity — an organisation with SPARE CAPACITY (supply)
  //      brigade       — a TEAM wanted for a site (measured 2026-09-07: this
  //                      classified as the person LOOKING FOR WORK — the
  //                      demand/supply inversion, on the landing)
  //      logWork       — real work recorded (the evidence spine)
  //      verifyWork    — who can verify it (the verification chain)
  "offerCapacity",
  "brigade",
  "logWork",
  "verifyWork",
] as const;

export type EntryExampleKey = (typeof EXAMPLE_KEYS)[number];

/**
 * FOUR BY DEFAULT, ALL TEN ONE TAP AWAY (owner directive 2026-09-23, landing
 * §22 "fix the story, not CSS").
 *
 * Ten chips of equal weight were the only interactive mass on the first
 * screen, and they arrived before the page had said what it is. The owner
 * explicitly superseded the #1609 §18 reading that all ten must be visible by
 * default; what §18 protects — the BREADTH of the graph — is kept, because
 * the catalogue still holds all ten sentences in every locale and every one
 * stays reachable from the "more examples" control.
 *
 * The default four are one per direction a first-time visitor most often
 * means: someone hiring, someone looking for work, an organisation with
 * spare people, and real work being recorded. They are not a ranking of the
 * other six. `hire` stays FIRST because both CI landing specs click the
 * first chip and assert the need-workers reading.
 */
export const DEFAULT_EXAMPLE_KEYS = [
  "hire",
  "work",
  "offerCapacity",
  "logWork",
] as const satisfies readonly EntryExampleKey[];

/** The chips the entry MOUNTS: the default four, or all ten with the default
 *  four still first (so opening the rest never moves a chip already seen). */
export function visibleExampleKeys(showAll: boolean): readonly EntryExampleKey[] {
  if (!showAll) return DEFAULT_EXAMPLE_KEYS;
  const defaults: readonly EntryExampleKey[] = DEFAULT_EXAMPLE_KEYS;
  return [...defaults, ...EXAMPLE_KEYS.filter((key) => !defaults.includes(key))];
}

/**
 * One tracked landing CTA. The wrapper hears the anchor's click in the
 * capture phase (pointer AND keyboard activation both dispatch `click` on the
 * anchor), so the funnel event fires without the link primitive growing a
 * telemetry prop. The entry's own doors and the landing's primary actions
 * (`landing-primary-actions.tsx`, a server component) share this ONE
 * wrapper, so every landing CTA reports the same bounded shape.
 */
export function LandingCtaCapture({
  surface,
  ctaId,
  intent,
  testId,
  children,
}: {
  readonly surface: "landing_entry" | "landing_hero" | "landing_close";
  readonly ctaId: string;
  readonly intent?: FirstRunIntent;
  readonly testId?: string;
  readonly children: ReactNode;
}) {
  return (
    <span
      data-testid={testId}
      data-cta-id={ctaId}
      className="inline-flex"
      onClickCapture={() =>
        trackFunnel(FUNNEL_EVENTS.ctaClicked, {
          surface,
          cta_id: ctaId,
          intent,
        })
      }
    >
      {children}
    </span>
  );
}

/** The two chips of the short variant: one for each side of the market. */
export const SHORT_EXAMPLE_KEYS = ["hire", "work"] as const satisfies readonly EntryExampleKey[];

export function PublicEntry({
  supply,
  examples: exampleSet = "standard",
  requestLabel,
  quietLabel = false,
}: {
  readonly supply: EntrySupply | null;
  /** The request block's own title ("Submit a request"), from the server so the
   *  landing's client messages stay `landing.entry` only. Without it the entry
   *  offers no request route. */
  readonly requestLabel?: string;
  /** The field's label stays for assistive tech and is not printed
   *  (decision 0032): the placeholder already says what to type. */
  readonly quietLabel?: boolean;
  /**
   * `short` (the landing since 2026-11-13, owner: less noise on the first
   * screen): two example chips and no "more examples". `standard`: the four
   * defaults with the rest one tap away.
   */
  readonly examples?: "standard" | "short" | "none";
}) {
  const t = useTranslations("landing.entry");
  const locale = useLocale();
  const inputId = useId();
  const questionId = useId();
  const examplesId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  /** The first chip the "more examples" control mounts — focus lands there,
   *  because the control itself unmounts once it has done its job. */
  const firstMoreRef = useRef<HTMLButtonElement>(null);

  const [draft, setDraft] = useState("");
  const [reading, setReading] = useState<PublicEntryReading | null>(null);
  /** The chip answer to the one question, when the router could not read. */
  const [chosen, setChosen] = useState<FirstRunIntent | null>(null);
  /** All ten examples mounted? Four until the visitor asks for more. */
  const [showAllExamples, setShowAllExamples] = useState(false);

  useEffect(() => {
    if (showAllExamples) firstMoreRef.current?.focus();
  }, [showAllExamples]);

  // TEXT TYPED BEFORE HYDRATION COUNTS. The box is server-rendered, so a
  // visitor can type into it before React attaches; the browser keeps those
  // characters in the DOM while `draft` is still "", and no change event
  // replays them — the submit stayed disabled until the visitor typed again
  // (production walk 2026-10-25). On mount, adopt whatever the field already
  // holds; the submit below reads the field itself for the same reason.
  useEffect(() => {
    const typed = inputRef.current?.value ?? "";
    if (typed.length > 0) setDraft(typed);
  }, []);

  // The one reader, loaded once. Started when the field is first focused or
  // touched, so it is normally ready before the person submits.
  const readerRef = useRef<Promise<typeof import("@/lib/marketing/public-entry")> | null>(null);
  const loadReader = useCallback(() => {
    readerRef.current ??= import("@/lib/marketing/public-entry");
    return readerRef.current;
  }, []);
  // The newest question wins if two are asked before the reader arrives.
  const askSeq = useRef(0);

  const ask = useCallback(async (text: string) => {
    const seq = (askSeq.current += 1);
    let next: PublicEntryReading;
    try {
      next = (await loadReader()).readPublicEntry(text);
    } catch {
      // The reader could not be loaded (offline, a failed request). Let the
      // next attempt fetch it again; nothing is shown as understood.
      readerRef.current = null;
      return;
    }
    if (seq !== askSeq.current) return;
    setChosen(null);
    if (next.kind === "empty") {
      setReading(null);
      inputRef.current?.focus();
      return;
    }
    setReading(next);
    // Never the sentence: the routed id, the family, the resolution.
    trackFunnel(FUNNEL_EVENTS.landingIntent, {
      surface: "landing_entry",
      step: next.kind === "recognised" ? next.intent : "unrecognised",
      intent: next.kind === "recognised" ? next.family : undefined,
      resolution: "deterministic",
    });
  }, [loadReader]);

  const choose = useCallback((family: FirstRunIntent) => {
    setChosen(family);
    trackFunnel(FUNNEL_EVENTS.landingIntent, {
      surface: "landing_entry",
      step: "chip",
      intent: family,
    });
  }, []);

  const sentence =
    reading && reading.kind !== "empty" ? reading.sentence : "";
  const family: FirstRunIntent | null =
    reading?.kind === "recognised" ? reading.family : chosen;

  /** What was understood, in the visitor's language: a line for the exact
   *  intent when the catalogue has one, else the line for its family. */
  const understanding: string | null = (() => {
    if (reading?.kind === "recognised") {
      const key = `understood.${reading.intent}`;
      return t.has(key) ? t(key) : t(`family.${reading.family}`);
    }
    if (reading?.kind === "unrecognised" && chosen) return t(`family.${chosen}`);
    return null;
  })();

  /** A request this page can take WITHOUT an account (employer path P0
   *  2026-11-15). The page promises it, and both forms below work signed out,
   *  yet a sentence about needing workers or a job done got only sign-up and
   *  sign-in. Workers: the public need form, written with the sentence. A job
   *  for someone to do: the project request on this page. Sign-up stays, second. */
  const requestRoute = !requestLabel ? null : entryRequestRoute(
    reading?.kind === "recognised" ? reading.intent : null,
    chosen,
    sentence,
  );

  const numbers = new Intl.NumberFormat(locale);
  const refreshedAt = supply?.refreshedAt
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
        new Date(supply.refreshedAt),
      )
    : null;

  /** One of the two real doors, reported through the shared capture. */
  const door = (kind: EntryDoor) => (
    <LandingCtaCapture
      testId={`entry-${kind}`}
      surface="landing_entry"
      ctaId={`entry_${kind}`}
      intent={family ?? undefined}
    >
      <AuthCtaLink
        relPath={entryDoorHref(locale, kind, sentence)}
        className={cn(
          buttonLinkClassName(kind === "signup" && !requestRoute ? "primary" : "secondary"),
          "gap-1.5 rounded-full",
        )}
      >
        {t(kind)}
        {kind === "signup" ? <ArrowRight className="size-3.5 shrink-0" aria-hidden /> : null}
      </AuthCtaLink>
    </LandingCtaCapture>
  );

  const short = exampleSet === "short";
  const examples: readonly EntryExampleKey[] = short
    ? SHORT_EXAMPLE_KEYS
    : visibleExampleKeys(showAllExamples);
  const firstMoreKey = visibleExampleKeys(true)[DEFAULT_EXAMPLE_KEYS.length];

  return (
    // The entry claimed 768px of a 1904px viewport — 40% — leaving the wide
    // desktop composition half empty (owner §4). It widens only from `xl`,
    // where the room actually exists; below that the 3xl measure is what keeps
    // the sentence readable, so narrow layouts are untouched.
    <section
      data-testid="public-entry"
      aria-label={t("label")}
      className="max-w-3xl xl:max-w-5xl"
    >
      <Card className="flex flex-col gap-4">
        {/* ── The sentence ─────────────────────────────────────────────── */}
        <form
          // Fetch the reader as soon as the person turns to the field.
          onFocus={() => void loadReader()}
          onPointerEnter={() => void loadReader()}
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            // The field is the truth for what was typed (see the mount
            // effect above); `draft` mirrors it once React holds it.
            const typed = inputRef.current?.value ?? draft;
            if (typed !== draft) setDraft(typed);
            void ask(typed);
          }}
        >
          <label
            htmlFor={inputId}
            className={quietLabel ? "sr-only" : "font-mono text-meta uppercase tracking-label text-text-muted"}
          >
            {t("label")}
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              ref={inputRef}
              id={inputId}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={t("placeholder")}
              maxLength={PUBLIC_ENTRY_MAX_CHARS}
              autoComplete="off"
              enterKeyHint="send"
              data-testid="entry-input"
              // `w-0` IS LOAD-BEARING: an <input> without an explicit width
              // carries a ~205px intrinsic min-content that `min-w-0` does not
              // remove, and at 320px that dragged the whole landing past the
              // viewport (measured 2026-08-09; proven by
              // tests/e2e/landing-mobile-overflow.spec.ts). `flex-1` still
              // grows the field to fill the row.
              className="min-h-11 w-full min-w-0 rounded-full sm:w-0 sm:flex-1 border border-ink-500 bg-ink-900/60 px-4 text-basis text-text-primary placeholder:text-text-muted max-sm:placeholder:text-sm focus:border-brand-blue"
            />
            <button
              type="submit"
              data-testid="entry-submit"
              // Nothing typed = nothing to read: the control says so instead
              // of answering an empty submit. The reading itself is
              // synchronous (the router is pure and local), so there is no
              // pending state to invent.
              disabled={draft.trim().length === 0}
              className="flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-brand-blue px-4 text-support font-semibold text-text-on-brand transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t("submit")}
            </button>
          </div>
        </form>

        {/* ── Examples — routed live when tapped, never pre-answered ──────
               TEN sentences, all reachable, FOUR mounted by default (owner
               directive 2026-09-23, see DEFAULT_EXAMPLE_KEYS): each is a
               different DIRECTION of the graph, which is the whole answer to
               §16 (a visitor reading only "job + worker + hire" leaves
               believing this is a job board), so none is dropped — the other
               six are MOUNTED by the "more examples" control, never hidden
               with CSS, because tests/e2e/landing-mobile-overflow.spec.ts
               asserts a real box for every chip that exists.
               ── THE CHIP SAYS THE TOPIC; THE FIELD SAYS THE SENTENCE ──────
               (owner window 11 §18 + §19, 2026-09-07)

               Ten full sentences as chips measured 523px at 375px — 64% of the
               viewport — and pushed the entry below the fold. Two wrong answers
               were tried and rejected before this one:

                 · a horizontally scrolling strip (shipped, reverted same day in
                   #1607): 48px tall and eight of ten chips outside the
                   viewport. Hiding breadth is not a density fix, and the e2e
                   overflow spec said so correctly.
                 · dropping examples: that removes directions, which is the §16
                   problem it was meant to solve.

               The chip now carries a SHORT PLAIN-LANGUAGE topic — "Reikia
               darbuotojų", "Turime laisvų žmonių", "Užrašyti atliktą darbą" —
               and tapping it writes the FULL example sentence into the field,
               visibly, then routes that sentence live. Breadth is entirely
               preserved (all ten, all widths, nothing behind a gesture) at
               roughly a third of the height, and the interaction now TEACHES
               the front door: you watch a topic become a sentence you could
               have typed yourself.

               The labels are ordinary speech, never the product's vocabulary:
               no SUPPLY, no DEMAND, no "capacity", no "evidence" (§18). */}
        {exampleSet === "none" ? null : (
        <div id={examplesId} className="flex flex-wrap items-center gap-1.5">
          <span className="text-meta text-text-muted">{t("examplesLabel")}</span>
          {examples.map((key) => {
            const example = t(`examples.${key}`);
            return (
              <button
                key={key}
                ref={key === firstMoreKey ? firstMoreRef : undefined}
                type="button"
                data-testid="entry-example"
                // The routed sentence is what the button is FOR, so it is the
                // accessible name — a screen-reader user hears the same thing
                // the field is about to be filled with, not the short topic.
                aria-label={example}
                title={example}
                onClick={() => {
                  setDraft(example);
                  void ask(example);
                }}
                // COMPACT WRAPPING, not fewer chips (owner correction,
                // 2026-09-09). MEASURED on the built app: at 320px the ten
                // chips took TEN rows and 494px — 68.6% of the viewport — and
                // at 390px eight rows / 46.7%. The examples are meant to be
                // secondary; they were the page.
                //
                // Capping each chip at half the row makes them wrap two-up
                // below `sm`. Every chip that is MOUNTED renders at every
                // width, which is what tests/e2e/landing-mobile-overflow.spec.ts
                // depends on — that spec asserts a non-null bounding box for
                // every chip, so `display:none` disclosure would fail it; the
                // rest are mounted on demand instead (2026-09-23), and a
                // horizontal scroll strip was already tried and reverted
                // (#1607).
                //
                // THE LABEL WRAPS; IT IS NEVER CUT (owner directive
                // 2026-09-24, landing verified at 375px). The half-row cap
                // used to be paired with `truncate`, and on a 375px phone
                // three of the four default chips rendered as "Reikia
                // darbuo…", "Turime laisvų …", "Užrašyti atlikt…" — the
                // visitor could not read the example the chip exists to show.
                // A screen reader was fine (the sentence is the accessible
                // name); a sighted visitor was not. So the label now wraps to
                // a second line inside the same half-row cap: same density,
                // every word visible. `overflow-wrap:anywhere` is the last
                // resort for one word wider than a 320px chip; it never
                // fires at 375px with the current catalogues (pinned in
                // lib/guards/landing-375-polish.test.ts).
                className="min-h-11 max-w-[calc(50%-0.375rem)] rounded-full border border-ink-500 px-3 py-1.5 text-support font-medium leading-snug text-text-secondary [overflow-wrap:anywhere] transition-colors hover:border-brand-champagne hover:text-brand-champagne sm:max-w-none"
              >
                {t(`exampleLabels.${key}`)}
              </button>
            );
          })}
          {/* The rest of the graph, one tap away. Quieter than a chip on
              purpose: it is a way to see more, not a fifth thing to choose. */}
          {showAllExamples || short ? null : (
            <button
              type="button"
              data-testid="entry-more-examples"
              aria-expanded={false}
              aria-controls={examplesId}
              onClick={() => setShowAllExamples(true)}
              className="min-h-11 rounded-full px-3 text-support font-medium text-text-muted underline-offset-4 transition-colors hover:text-text-primary hover:underline"
            >
              {t("moreExamples")}
            </button>
          )}
        </div>
        )}

        {/* ── What was understood ──────────────────────────────────────── */}
        {understanding ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="entry-understanding"
            data-intent={reading?.kind === "recognised" ? reading.intent : `chip:${chosen}`}
            className="rounded-card border border-brand-blue/35 bg-ink-900/70 p-3.5"
          >
            <p className="font-mono text-meta uppercase tracking-label text-text-muted">
              {t("understoodLabel")}
            </p>
            <p className="mt-1 text-meta text-text-muted">&bdquo;{sentence}&ldquo;</p>
            <p className="mt-2 font-display text-card-title font-semibold text-text-primary">
              {understanding}
            </p>
            {/* "Sign in to save your request" is not true when the request can be
                sent right here, so it is said only when it is. */}
            {requestRoute ? null : (
              <p className="mt-3 border-t border-ink-600 pt-2.5 text-basis text-text-secondary">
                {t("nextHint")}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {requestRoute ? (
                <LandingCtaCapture
                  testId="entry-request"
                  surface="landing_entry"
                  ctaId={requestRoute.kind === "need-form" ? "entry_need_form" : "entry_request_project"}
                  intent={family ?? undefined}
                >
                  {requestRoute.kind === "need-form" ? (
                    <Link
                      href={requestRoute.href}
                      className={cn(buttonLinkClassName("primary"), "gap-1.5 rounded-full")}
                    >
                      {requestLabel}
                      <ArrowRight className="size-3.5 shrink-0" aria-hidden />
                    </Link>
                  ) : (
                    // The project request is on this page: a plain fragment link,
                    // so the browser announces the change the request block
                    // listens for.
                    <a
                      href={requestRoute.href.slice(1)}
                      className={cn(buttonLinkClassName("primary"), "gap-1.5 rounded-full")}
                    >
                      {requestLabel}
                      <ArrowRight className="size-3.5 shrink-0" aria-hidden />
                    </a>
                  )}
                </LandingCtaCapture>
              ) : null}
              {door("signup")}
              {door("login")}
              {/* A person looking for WORK can look at real open jobs right
                  now, without an account: the public board is anonymous by
                  design. Offering only "create an account" to "Ieškau darbo"
                  sent that visitor through a sign-up to see what the board
                  already shows anyone. Somebody looking for housing did not
                  ask for jobs. */}
              {family === "work" && !(reading?.kind === "recognised" && reading.intent === "find-housing") ? (
                <LandingCtaCapture
                  testId="entry-jobs"
                  surface="landing_entry"
                  ctaId="entry_jobs"
                  intent={family}
                >
                  <Link
                    href="/jobs"
                    className={cn(buttonLinkClassName("secondary"), "gap-1.5 rounded-full")}
                  >
                    {t("browseJobs")}
                  </Link>
                </LandingCtaCapture>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* ── The one question, two chips — when the router could not read */}
        {reading?.kind === "unrecognised" && !chosen ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="entry-question"
            className="rounded-card border border-state-amber/40 bg-ink-900/70 p-3.5"
          >
            <p id={questionId} className="text-basis text-text-primary">
              {t("unrecognised")}
            </p>
            <div role="group" aria-labelledby={questionId} className="mt-2.5 flex flex-wrap gap-2">
              {QUESTION_CHIPS.map((fam) => (
                <button
                  key={fam}
                  type="button"
                  data-testid="entry-chip"
                  data-family={fam}
                  onClick={() => choose(fam)}
                  className="min-h-11 rounded-full border border-ink-500 px-4 text-support font-semibold text-text-primary transition-colors hover:border-brand-blue hover:text-brand-blue"
                >
                  {t(`chips.${fam}`)}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {/* ── Public numbers — from the canonical reader, or nothing ───── */}
        {supply ? (
          <p data-testid="entry-numbers" className="font-mono text-meta text-text-muted">
            {t("numbers", {
              vacancies: numbers.format(supply.vacancies),
              employers: numbers.format(supply.employers),
            })}
            {refreshedAt ? ` · ${t("refreshed", { date: refreshedAt })}` : ""}
          </p>
        ) : null}
      </Card>
    </section>
  );
}
