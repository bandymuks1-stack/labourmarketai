"use client";

import { useState } from "react";

import { ScreenLink } from "@/components/app/cv/screen-link";
import { CARD_LINK_CLASS } from "@/components/ui/card-link";

/**
 * Per-export privacy toggle for the Verified CV (Full CV System v1).
 *
 * Salary expectation + availability are the worker's PRIVATE facts: they are
 * on the CV printout ONLY while this checkbox is ticked. Default OFF, state
 * is local-only (deliberately NOT persisted — the choice is per export/print,
 * not a saved setting). The checkbox row itself never prints (print:hidden);
 * the section prints only when the worker opted in.
 */

export interface CvPrivateDetailRow {
  label: string;
  value: string;
}

export function CvPrivateDetails({
  toggleLabel,
  title,
  rows,
  editHref,
}: {
  toggleLabel: string;
  title: string;
  /** Pre-localised label/value rows — only real saved facts (page filters). */
  rows: CvPrivateDetailRow[];
  /** Where these facts are changed. */
  editHref: string;
}) {
  const [include, setInclude] = useState(false);

  if (rows.length === 0) return null;

  return (
    <>
      {/* Screen-only control — never printed. */}
      <label
        className="flex w-fit cursor-pointer items-center gap-2 rounded-md border border-ink-600 px-3 py-2 text-sm text-text-secondary print:hidden"
        data-testid="cv-private-toggle"
      >
        <input
          type="checkbox"
          checked={include}
          onChange={(e) => setInclude(e.target.checked)}
        />
        {toggleLabel}
      </label>

      {include ? (
        <section
          className="flex flex-col gap-2"
          data-testid="cv-private-details"
        >
          <h2 className="font-display text-lg font-bold">{title}</h2>
          <dl className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {rows.map((r) => (
              <div key={r.label} className="relative flex min-h-11 items-center gap-2 print:min-h-0">
                <dt className="text-xs text-text-muted">{r.label}:</dt>
                <dd className="text-sm text-text-primary">
                  <ScreenLink
                    href={editHref}
                    aria-label={`${r.label}: ${r.value}`}
                    className={`${CARD_LINK_CLASS} hover:text-brand-blue`}
                  >
                    {r.value}
                  </ScreenLink>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
    </>
  );
}
