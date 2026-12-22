import { buttonLinkClassName } from "@/components/ui/Button";
import { WaitlistModal } from "@/components/marketing/waitlist-modal";
import { TrackedCta } from "@/components/app/tracked-cta";

/** Shared sub-page hero: small-caps chip → two-line headline with the accent
 *  word in the brand gradient → honest sub-copy → one CTA. CTA is a real
 *  signup (workers), the canonical company-demand entry (/company-need),
 *  or the waitlist modal — per the M1 honest-positioning brief and the
 *  canonical demand-funnel rule (all start/submit-need CTAs → /company-need). */
export function PageHero({
  eyebrow,
  title,
  accent,
  subcopy,
  ctaKind,
  ctaLabel = "",
  ctaSource,
  ctaNext,
  ctaAudience,
  ctaNeedQuery,
}: {
  eyebrow: string;
  title: string;
  accent: string;
  subcopy: string;
  /** "none": the page's own first block carries the action. */
  ctaKind: "signup" | "companyNeed" | "waitlist" | "none";
  ctaLabel?: string;
  ctaSource: string;
  /**
   * OPT-IN post-signup destination for a `signup` CTA, as an internal path.
   *
   * A landing page that promises ONE specific thing ("create a CV", "start a
   * journal") must not drop the visitor on the generic dashboard after signup
   * — the promise is lost at the first hop. `signup-form` already reads
   * `?next=`, sanitises it through `getSafeReturnPath` and propagates it
   * across onboarding; this prop is simply how a page opts into that chain.
   *
   * Omitted on every other hero on purpose: a generic page has no single
   * destination to promise, so the default `/dashboard` is the honest landing.
   */
  ctaNext?: string;
  /**
   * Which audience this CTA belongs to, for funnel attribution.
   *
   * The signup branch hard-coded `audience="workers"` for every caller, so
   * `/for-agencies` and `/for-companies` signup clicks were reported as
   * WORKER-funnel events (owner readiness window 2026-09-09, Priority 6).
   * First-touch attribution is untouched — `TrackedCta` still merges
   * `getFirstTouchAttribution()` exactly as before; only this one label,
   * which describes the PAGE the click happened on, is now the page's to
   * state.
   *
   * It defaults to "workers", and ONLY the two pages whose audience is
   * actually different pass it: `/for-agencies` and `/for-companies`.
   * `/for-workers` and `/create-cv` keep the default because for them it is
   * already correct — writing `ctaAudience="workers"` there would change
   * nothing, and on `/create-cv` it would also drag a surface with an
   * existing product-gate waiver into an unrelated diff and re-open its A-01
   * findings. A no-op edit is not free.
   */
  ctaAudience?: string;
  /**
   * OPT-IN query for a `companyNeed` CTA (e.g. `country=LU`), read by the
   * form's bounded prefill. Used by the employer market versions of
   * `/for-companies`; every other caller keeps the plain entry.
   */
  ctaNeedQuery?: string;
}) {
  const signupHref = ctaNext
    ? `/auth/signup?next=${encodeURIComponent(ctaNext)}`
    : "/auth/signup";
  return (
    // V2 SCALE (owner P0 2026-11-13): the inner pages kept the old oversized
    // hero — a 60px headline, a bordered pill with a green "live" dot, wide
    // gaps — beside the landing's quieter first screen. Same content and
    // order; the headline is one step above the landing's question, the
    // eyebrow is a plain label (nothing on these pages is live), and the
    // spacing matches the landing's.
    <section className="relative mx-auto max-w-container px-4 pb-8 pt-8 sm:px-12 sm:pt-10">
      <p className="font-mono text-meta uppercase tracking-label text-text-muted">{eyebrow}</p>
      <h1 className="mt-2 max-w-3xl font-display text-3xl font-bold leading-tight tracking-tightest text-text-primary sm:text-4xl">
        {title} <span className="text-gradient-accent">{accent}</span>
      </h1>
      <p className="mt-3 max-w-2xl text-sm leading-relaxed text-text-secondary sm:text-base">
        {subcopy}
      </p>
      {ctaKind === "none" ? null : (
      <div className="mt-6">
        {ctaKind === "signup" ? (
          <TrackedCta
            href={signupHref}
            ctaId={ctaSource}
            audience={ctaAudience ?? "workers"}
            className={buttonLinkClassName()}
          >
            {ctaLabel} →
          </TrackedCta>
        ) : ctaKind === "companyNeed" ? (
          <TrackedCta
            // `from=` tells the inquiry which button opened it (company-need-prefill.ts).
            href={`/company-need?${[ctaNeedQuery, `from=${ctaSource}`].filter(Boolean).join("&")}`}
            ctaId={ctaSource}
            audience="companies"
            className={buttonLinkClassName()}
          >
            {ctaLabel} →
          </TrackedCta>
        ) : (
          <WaitlistModal
            trigger={ctaLabel}
            source={ctaSource}
            triggerClassName={buttonLinkClassName("secondary")}
          />
        )}
      </div>
      )}
    </section>
  );
}
