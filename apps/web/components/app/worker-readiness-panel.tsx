import { getTranslations } from "next-intl/server";
import { Check, ArrowRight, FileText } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import type { WorkerPlayerCard } from "@/lib/player-card/player-card";
import { deriveWorkerReadiness } from "@/lib/player-card/readiness";
import { readinessNextSteps } from "@/lib/player-card/readiness-steps";

/**
 * Worker readiness panel (full-completion train PR 2) — closes the chain
 * Documents + Skills + Work Journal → Readiness → next action.
 *
 * Honest by construction:
 *   - shows every readiness signal as met (✓) or a concrete NEXT STEP the
 *     worker controls (a real in-app route) — never a fake "verified";
 *   - the country-fit line states plainly that cross-border work needs the
 *     right documents and that, without them, the worker is NOT shown as ready
 *     abroad (only legal-route options). No fake eligibility, no legal promise.
 *
 * Server component; copy from the `playerCard.readinessSteps` /
 * `playerCard.readinessPanel` namespaces.
 */
export async function WorkerReadinessPanel({ card }: { card: WorkerPlayerCard }) {
  const t = await getTranslations("playerCard");
  const readiness = deriveWorkerReadiness(card);
  const steps = readinessNextSteps(readiness);
  const stepKeys = new Set(steps.map((s) => s.pillar));
  // Never "all ready" while a pillar could not be read.
  const complete = readiness.met === readiness.total && !readiness.pillars.some((p) => p.unknown);

  // F8 (production UX repair v2): ONE readiness model. When everything is
  // done the improvement checklist may not keep occupying a large section —
  // it collapses to one compact completed line, with the checklist behind a
  // disclosure for anyone who wants to re-inspect it.
  if (complete) {
    return (
      <section
        className="card-border flex flex-col gap-2 p-4"
        data-testid="worker-readiness-panel"
        data-readiness-complete="yes"
      >
        <p className="inline-flex items-center gap-2 text-sm font-medium text-text-primary">
          <span
            aria-hidden
            className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-state-success/15 text-state-success"
          >
            <Check className="h-3 w-3" />
          </span>
          {t("readinessPanel.allReady")}
        </p>
        <details data-testid="readiness-complete-details">
          <summary className="cursor-pointer text-xs text-text-secondary hover:text-text-primary">
            {t("readinessPanel.title")}
          </summary>
          <ul className="mt-2 flex flex-col gap-2" data-testid="readiness-pillars">
            {readiness.pillars.map((p) => (
              <li
                key={p.key}
                className="flex items-center gap-2 rounded-md border border-ink-600 bg-ink-800/40 px-3 py-2 text-sm text-text-primary"
                data-pillar={p.key}
                data-met="yes"
              >
                <span
                  aria-hidden
                  className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-state-success/15 text-state-success"
                >
                  <Check className="h-3 w-3" />
                </span>
                {t(`readinessSteps.pillar.${p.key}`)}
              </li>
            ))}
          </ul>
        </details>

        {/* OWNER-REPORTED CONTRADICTION, fixed at the root (2026-09-07).
            Production showed this panel saying the profile was complete while
            another surface reported missing documents. Both statements were
            true of their OWN scope and neither said so: `deriveWorkerReadiness`
            measures six PROFILE-CARD pillars (profession, availability, skills,
            journal, evidence, work card) and documents are not among them.

            The wording now names its scope, and the country-fit line below is
            rendered HERE TOO. It used to appear only in the incomplete branch,
            so the one sentence that explains documents disappeared at exactly
            the moment the panel made its strongest claim - which is what made
            two honest surfaces read as a contradiction. A caveat is needed most
            where the claim is largest. */}
        <div
          className="flex items-start gap-2 rounded-md border border-border-subtle bg-surface-1/60 px-3 py-2 text-meta leading-relaxed text-text-secondary"
          data-testid="readiness-country-fit"
        >
          <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden />
          <span>{t("readinessPanel.countryFit")}</span>
        </div>
      </section>
    );
  }

  return (
    <section
      className="card-border flex flex-col gap-4 p-5"
      data-testid="worker-readiness-panel"
    >
      <header className="flex flex-col gap-1">
        <h2 className="font-display text-base font-semibold text-text-primary">
          {t("readinessPanel.title")}
        </h2>
        <p className="text-xs leading-relaxed text-text-secondary">
          {t("readinessPanel.intro")}
        </p>
      </header>

      <ul className="flex flex-col gap-2" data-testid="readiness-pillars">
        {readiness.pillars.map((p) => {
          const isStep = stepKeys.has(p.key);
          const step = steps.find((s) => s.pillar === p.key);
          return (
            <li
              key={p.key}
              className="flex items-center justify-between gap-3 rounded-md border border-ink-600 bg-ink-800/40 px-3 py-2"
              data-pillar={p.key}
              data-met={p.unknown ? "unknown" : p.met ? "yes" : "no"}
            >
              {/* `min-w-0` lets this label shrink. Without it the label's
                  `min-width: auto` floor wins over `justify-between`, and the
                  action link beside it — which is legitimately `shrink-0` —
                  gets pushed OUTSIDE the row: measured at 320px on
                  /lt/dashboard/journal it ended 26px past the viewport, on a
                  page whose `scrollWidth` still read exactly 320. The label
                  wraps instead; the row height is unchanged at 58px. */}
              <span className="flex min-w-0 items-center gap-2 text-sm text-text-primary">
                <span
                  aria-hidden
                  className={
                    p.met
                      ? "inline-flex h-5 w-5 items-center justify-center rounded-full bg-state-success/15 text-state-success"
                      : "inline-flex h-5 w-5 items-center justify-center rounded-full border border-ink-500 text-text-muted"
                  }
                >
                  {p.met ? <Check className="h-3 w-3" /> : null}
                </span>
                {t(`readinessSteps.pillar.${p.key}`)}
                {p.unknown ? (
                  <span className="text-meta text-text-muted" data-testid={`readiness-unknown-${p.key}`}>
                    — {t("skillsUnavailable")}
                  </span>
                ) : null}
              </span>
              {!p.met && isStep && step ? (
                <Link
                  href={step.href as "/dashboard"}
                  className="inline-flex min-h-11 shrink-0 items-center gap-1 text-xs font-medium text-brand-blue hover:text-brand-champagne"
                  data-testid={`readiness-step-${p.key}`}
                >
                  {t(`readinessSteps.action.${step.labelKey}`)}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>

      {/* Honest country-fit / documents gate — never "ready abroad" without docs. */}
      <div
        className="flex items-start gap-2 rounded-md border border-border-subtle bg-surface-1/60 px-3 py-2 text-meta leading-relaxed text-text-secondary"
        data-testid="readiness-country-fit"
      >
        <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden />
        <span>{t("readinessPanel.countryFit")}</span>
      </div>
    </section>
  );
}
