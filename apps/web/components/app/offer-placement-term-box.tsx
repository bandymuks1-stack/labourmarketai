"use client";

import { Checkbox } from "@/components/ui/Choice";

/** The offering agency's placement term, as the employer must see it before
 *  accepting (migration 20261210120000). Absent when the agency states none. */
export type OfferPlacementTerm = {
  readonly id: string;
  /** "Placement fee – <amount> per successfully placed worker", already worded. */
  readonly feeLine: string;
  /** The agency's own condition, in its own words and language. */
  readonly conditionText: string;
  readonly conditionLanguage: string;
  readonly termsUrl: string | null;
};

export type OfferPlacementTermLabels = {
  readonly title: string;
  readonly conditionLabel: string;
  readonly termsLink: string;
  readonly termsPending: string;
  readonly onlyOnPlacement: string;
  readonly accept: string;
  readonly mustAccept: string;
  readonly changed: string;
};

/** The term as the employer must read it, and the box to accept it. Inside a
 *  form it posts `acceptedTermId` + `termsAccepted`; with `onAgree` the caller
 *  holds the answer itself. */
export function OfferPlacementTermBox({
  id,
  term,
  labels,
  agreed,
  onAgree,
}: {
  readonly id: string;
  readonly term: OfferPlacementTerm;
  readonly labels: OfferPlacementTermLabels;
  readonly agreed?: boolean;
  readonly onAgree?: (agreed: boolean) => void;
}) {
  return (
    <div
      className="flex max-w-prose flex-col gap-1.5 rounded-md border border-ink-500 bg-ink-800/40 p-3"
      data-testid={`offer-placement-term-${id}`}
    >
      <p className="font-mono text-meta uppercase tracking-label text-text-muted">{labels.title}</p>
      <p className="text-sm font-semibold text-text-primary" data-testid={`offer-placement-fee-${id}`}>
        {term.feeLine}
      </p>
      <p className="text-xs text-text-secondary">
        <span className="text-text-muted">{labels.conditionLabel} </span>
        <span lang={term.conditionLanguage} data-testid={`offer-placement-condition-${id}`}>
          {term.conditionText}
        </span>
      </p>
      <p className="text-xs text-text-muted">{labels.onlyOnPlacement}</p>
      {term.termsUrl ? (
        <a
          href={term.termsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="w-fit text-xs text-brand-blue underline-offset-2 hover:underline"
          data-testid={`offer-placement-terms-link-${id}`}
        >
          {labels.termsLink}
        </a>
      ) : (
        <p className="text-xs text-text-muted" data-testid={`offer-placement-terms-pending-${id}`}>
          {labels.termsPending}
        </p>
      )}
      <input type="hidden" name="acceptedTermId" value={term.id} readOnly />
      <Checkbox
        name="termsAccepted"
        value="yes"
        required
        {...(onAgree ? { checked: agreed ?? false, onChange: (e: React.ChangeEvent<HTMLInputElement>) => onAgree(e.target.checked) } : {})}
        label={labels.accept}
        className="text-xs"
        data-testid={`offer-placement-accept-${id}`}
      />
    </div>
  );
}
