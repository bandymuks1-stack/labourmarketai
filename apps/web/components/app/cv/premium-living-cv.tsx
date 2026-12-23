import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { PersonPortrait } from "@/components/app/identity/person-portrait";
import { CARD_LINK_CLASS } from "@/components/ui/card-link";
import { cn } from "@/lib/utils";

/**
 * Living CV identity and canonical facts, before the detailed sections.
 * The owner's 2026-11-25 correction makes both identities inherit the page
 * theme. Gold marks identity; it does not create a second colour environment.
 * All figures and labels are resolved by the page's existing canonical reader.
 * Skills and work records remain in their own addressed blocks, once each.
 */
export function LivingCvIdentityFrame({ children, testId }: { readonly children: ReactNode; readonly testId: string }) {
  return (
    <div
      className="living-cv-identity-frame mx-auto w-full max-w-[12rem] self-start rounded-2xl border border-brand-blue/35 bg-ink-800 p-2 text-text-primary shadow-sm"
      data-testid={testId}
    >
      {children}
    </div>
  );
}

export type PremiumCvFact = {
  readonly value: string;
  readonly label: string;
  readonly testid?: string;
  /** The records this figure is made of (owner standard 2026-11-26: every aggregate opens its source). */
  readonly href?: string;
  readonly icon?: LucideIcon;
};

const FACT_LINK =
  "inline-flex min-h-11 min-w-0 items-center [overflow-wrap:anywhere] hover:text-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue";

/** ISO-3166 alpha-2 to the stated country's flag, or null. */
function flagOf(countryCode: string | null): string | null {
  const c = (countryCode ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return null;
  return String.fromCodePoint(...[...c].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

export function PremiumLivingCv({
  name,
  eyebrow,
  summary,
  facts,
  portraitUrl = null,
  initials = "",
  countryCode = null,
  countryName = null,
  languages = [],
  actions,
  editors,
}: {
  readonly name: string;
  readonly eyebrow: string;
  readonly summary: string | null;
  readonly facts: readonly PremiumCvFact[];
  readonly portraitUrl?: string | null;
  readonly initials?: string;
  readonly countryCode?: string | null;
  readonly countryName?: string | null;
  readonly languages?: readonly string[];
  readonly actions?: ReactNode;
  /** The person's own editors: pressing a fact opens where it is changed. */
  readonly editors?: {
    readonly photo: string;
    readonly profession: string;
    readonly summary: string;
    readonly languages: string;
    readonly country?: string;
  };
}) {
  const flag = flagOf(countryCode);
  const country = (
    <>
      <span className="leading-none text-text-primary" role="img" aria-label={countryName ?? countryCode ?? undefined} data-testid="premium-cv-card-flag">{flag}</span>
      {countryName ? <span aria-hidden="true">{countryName}</span> : null}
    </>
  );
  return (
    <article className="flex min-w-0 flex-col gap-3 print:hidden sm:gap-4" data-testid="premium-living-cv">
      <section
        className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-4 rounded-2xl border border-brand-blue/30 bg-ink-800 bg-gradient-to-r from-brand-blue/10 to-transparent p-4 sm:gap-x-6 sm:p-6 md:grid-cols-[10rem_minmax(0,1fr)] lg:grid-cols-[10rem_minmax(0,1fr)_auto]"
        data-testid="premium-cv-identity"
      >
        <LivingCvIdentityFrame testId="premium-cv-card">
          <div className="relative flex min-w-0 flex-col items-center">
            {editors ? <a href={editors.photo} aria-label={name} className={CARD_LINK_CLASS} data-testid="premium-cv-photo-open" /> : null}
            <PersonPortrait
              name={name}
              avatarUrl={portraitUrl}
              initials={initials}
              width="clamp(84px, 14vw, 140px)"
              className="max-w-full"
              testids={{ photo: "premium-cv-photo", monogram: "premium-cv-monogram" }}
            />
            <p aria-hidden="true" className="sr-only" data-testid="premium-cv-card-name">{name}</p>
            <p aria-hidden="true" className="sr-only" data-testid="premium-cv-card-profession">{eyebrow}</p>
          </div>
        </LivingCvIdentityFrame>

        <div className="flex min-w-0 flex-col gap-2.5">
          <div className="min-w-0">
            <h1 className="break-words font-display text-[clamp(1.5rem,3.5vw,2.5rem)] font-semibold leading-tight tracking-tight text-text-primary" data-testid="premium-cv-name">{name}</h1>
            <p className="mt-1 text-sm leading-relaxed text-text-secondary sm:text-base" data-testid="premium-cv-professions">
              {editors ? <a href={editors.profession} className={FACT_LINK}>{eyebrow}</a> : eyebrow}
            </p>
          </div>
          {flag || languages.length > 0 ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {flag ? (
                editors?.country ? (
                  <a href={editors.country} className={cn("mr-1 inline-flex min-h-11 items-center gap-1.5 text-sm text-text-secondary", FACT_LINK)}>{country}</a>
                ) : (
                  <span className="mr-1 inline-flex min-h-7 items-center gap-1.5 text-sm text-text-secondary">{country}</span>
                )
              ) : null}
              {languages.length > 0 ? (
                <span className="flex flex-wrap gap-1.5" data-testid="premium-cv-languages">
                  {languages.map((l) => {
                    const chip = "inline-flex items-center rounded-md border border-ink-600 bg-ink-700/40 px-2 text-meta font-medium text-text-secondary";
                    return editors ? (
                      <a key={l} href={editors.languages} className={cn(chip, "min-h-11 min-w-11 justify-center hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue")}>{l}</a>
                    ) : (
                      <span key={l} className={cn(chip, "min-h-7")}>{l}</span>
                    );
                  })}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        {actions ? (
          <div className="col-span-2 flex flex-wrap gap-2 max-sm:[&>*]:flex-1 lg:col-span-1 lg:flex-col" data-testid="premium-cv-actions">{actions}</div>
        ) : null}
        {summary ? <p className="col-span-2 max-w-[72ch] text-sm leading-relaxed text-text-secondary lg:col-span-3">
          {editors ? <a href={editors.summary} className={FACT_LINK}>{summary}</a> : summary}
        </p> : null}
      </section>

      {facts.length > 0 ? (
        <dl className="grid min-w-0 grid-cols-2 gap-2 sm:gap-3 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none" data-testid="premium-cv-facts">
          {facts.map((f) => {
            const Icon = f.icon;
            return (
              <div
                key={f.label}
                className={cn(
                  "relative flex min-w-0 flex-col justify-center gap-1 rounded-xl border border-ink-600 bg-ink-800 p-3 transition-colors focus-within:border-brand-blue has-[a]:hover:border-brand-blue sm:p-4",
                  Icon && "sm:pl-[4.25rem]",
                )}
                data-testid={f.testid}
              >
                <dt className="text-meta leading-snug text-text-muted">
                  {Icon ? (
                    <span className="absolute left-4 top-1/2 hidden size-10 -translate-y-1/2 items-center justify-center rounded-lg border border-brand-blue/30 bg-brand-blue/10 text-brand-blue sm:inline-flex" aria-hidden="true">
                      <Icon className="size-5" />
                    </span>
                  ) : null}
                  <span className="block first-letter:uppercase">{f.label}</span>
                </dt>
                <dd className="min-w-0 break-words font-display text-[clamp(1.125rem,2.2vw,1.5rem)] font-semibold leading-tight tracking-tight tabular-nums text-text-primary">
                  {f.href ? (
                    <a href={f.href} aria-label={`${f.label}: ${f.value}`} className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand-blue">{f.value}</a>
                  ) : f.value}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : null}
    </article>
  );
}
