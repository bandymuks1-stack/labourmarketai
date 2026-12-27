"use client";

import { useState } from "react";

import type { OrganizationHistoryLines } from "./organization-history-lines";

const PREVIEW = 8;
const FACETS = ["organization", "project", "year", "proof"] as const;
type Facet = (typeof FACETS)[number];
type Row = Record<Exclude<Facet, "proof">, string | null> & { lines: OrganizationHistoryLines };
type Labels = Record<
  Facet | "any" | "clear" | "expand" | "collapse" | "shown" | "none" | "contested",
  string
>;

/** Only display fields cross this boundary. In particular neither the grouping
 * key nor the raw source label belongs in the client payload. */
export function CvOrganizationHistoryList({
  rows,
  labels,
  bodyClassName,
}: {
  rows: readonly Row[];
  labels: Labels;
  bodyClassName: string;
}) {
  const [values, setValues] = useState<Partial<Record<Facet, string>>>({});
  const [expanded, setExpanded] = useState(false);
  function valuesOf(row: Row, key: Facet): string[] {
    if (key === "proof") {
      const facts = row.lines.proof.map((p) => p.text);
      return row.lines.contested ? [...facts, labels.contested] : facts;
    }
    const value = row[key];
    return value ? [value] : [];
  }
  const facets = FACETS.map((key) => {
    const choices = [...new Set(rows.flatMap((row) => valuesOf(row, key)))];
    if (key === "year") choices.sort().reverse();
    const value = values[key];
    return { key, choices, value: value && choices.includes(value) ? value : "" };
  }).filter(({ choices, key }) =>
    choices.length > 1 || (choices.length === 1 && rows.some((row) => !valuesOf(row, key).length)),
  );
  // Always filter the entire authorized history, including entries past the preview.
  const active = facets.filter((f) => f.value);
  const match = rows.map((row) => active.every(({ key, value }) => valuesOf(row, key).includes(value)));
  const count = match.filter(Boolean).length;
  const folded = active.length === 0 && rows.length > PREVIEW;
  const shown = folded && !expanded ? PREVIEW : count;

  return (
    <>
      {facets.length || folded ? (
        <div className="space-y-2 print:hidden" data-testid="cv-history-controls">
          {facets.length ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {facets.map(({ key, value, choices }) => (
                <label key={key} className="flex min-w-0 flex-col justify-end gap-1 text-xs font-medium text-text-secondary">
                  {labels[key]}
                  <select
                    className="min-h-11 w-full min-w-0 truncate rounded-lg border border-ink-600 bg-surface-1 px-2 text-base text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue"
                    data-testid={`cv-history-${key}`}
                    value={value}
                    onChange={(event) => {
                      setValues({ ...values, [key]: event.target.value });
                      setExpanded(false);
                    }}
                  >
                    <option value="">{labels.any}</option>
                    {choices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
                  </select>
                </label>
              ))}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-x-3 border-b border-ink-600 text-sm">
            <span role="status" aria-atomic="true" className="py-2 text-text-secondary tabular-nums">
              {shown === 0 ? labels.none : <>{labels.shown} <strong className="text-text-primary">{shown}</strong> / {rows.length}</>}
            </span>
            {active.length || folded ? (
              <button
                type="button"
                className="min-h-11 font-semibold text-brand-blue underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2"
                aria-expanded={folded ? expanded : undefined}
                data-testid="cv-organization-history-more"
                onClick={() => {
                  if (active.length) setValues({});
                  else setExpanded(!expanded);
                }}
              >
                {active.length ? labels.clear : expanded ? labels.collapse : labels.expand}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {/* One DOM row per entry. Screen filters must never trim a printed CV. */}
      <ul className="flex min-w-0 flex-col">
        {rows.map(({ lines: l }, index) => {
          const visible = match[index] && (!folded || expanded || index < PREVIEW);
          return (
            <li
              key={index}
              className={`${visible ? "flex" : "hidden print:flex"} relative min-w-0 break-inside-avoid flex-col gap-1.5 border-l border-ink-600 pb-6 pl-5 [overflow-wrap:anywhere]`}
              data-testid="cv-organization-history-entry"
              data-provenance="organization_provided"
              data-proof={l.proof.map((p) => p.concept).join(" ")}
            >
              <span aria-hidden="true" className="absolute -left-[5px] top-1.5 size-[9px] rounded-full border-2 border-brand-blue bg-surface-1" />
              {l.period ? (
                <span className="text-sm font-semibold tabular-nums text-brand-blue">{l.period}</span>
              ) : null}
              <span className={`font-semibold ${bodyClassName}`}>{l.heading}</span>
              {l.subheading ? (
                <span className="text-sm text-text-secondary">{l.subheading}</span>
              ) : null}
              {l.details.length > 0 ? (
                <dl className="flex flex-col gap-1 border-l-2 border-brand-blue/35 pl-3">
                  {l.details.map((d, i) => (
                    <div key={i} className="flex flex-wrap gap-x-2 text-sm text-text-secondary">
                      <dt className="text-text-muted">{d.term}</dt>
                      <dd>{d.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {l.proof.length > 0 || l.contested ? (
                <ul className="flex flex-col gap-0.5 text-sm text-text-secondary">
                  {l.proof.map((p) => (
                    <li key={p.concept} data-concept={p.concept}>
                      {p.text}
                    </li>
                  ))}
                  {l.contested ? <li data-concept="CONTESTED">{labels.contested}</li> : null}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}
