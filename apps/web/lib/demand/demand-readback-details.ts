import type { CustomerRequestRow } from "@/lib/buyer/customer-requests";

/**
 * WHAT A STORED NEED SAYS ABOUT ITSELF — one precedence rule, two surfaces.
 *
 * The needs page's readback (`components/app/demand-requests-readback.tsx`)
 * shows a need's submitted details, and the Context Panel's need view states
 * the same facts. Both read them here, so the two can never disagree about
 * which field wins (the dashboard form's payload over the legacy column) or
 * which stored enum word means what.
 *
 * A field the need does not state is left out — never an empty row, never a
 * default. Pure: no React, no IO.
 */

export interface DemandReadbackDetailLabels {
  readonly fields: Readonly<{
    description: string;
    role: string;
    opportunityType: string;
    location: string;
    skills: string;
    urgency: string;
    notes: string;
  }>;
  /** Localized labels for the urgency enum stored in the payload. */
  readonly urgencyValues: Readonly<Record<string, string>>;
  /** Localized labels for `structured_v2.opportunity_type` (closed set). */
  readonly opportunityTypeValues: Readonly<Record<string, string>>;
}

/** The field a detail row names, so a caller can place one of them apart. */
export type DemandReadbackDetailField = keyof DemandReadbackDetailLabels["fields"];

export interface DemandReadbackDetail {
  readonly field: DemandReadbackDetailField;
  readonly label: string;
  readonly value: string;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** The need's stated details, in the readback's order; unstated ones omitted. */
export function demandReadbackDetails(
  r: Pick<CustomerRequestRow, "payload" | "needSummary" | "roleOrWorkType" | "location" | "notes">,
  labels: DemandReadbackDetailLabels,
): DemandReadbackDetail[] {
  const p = r.payload ?? {};
  const urgencyKey = str(p.urgency);
  // The DECLARED opportunity type (internship / apprenticeship / …) from the
  // structured cluster — the same thing the worker board and compass show.
  const s2 =
    p.structured_v2 && typeof p.structured_v2 === "object"
      ? (p.structured_v2 as Record<string, unknown>)
      : null;
  const opportunityTypeKey = s2 ? str(s2.opportunity_type) : "";
  const rows: DemandReadbackDetail[] = [
    { field: "description", label: labels.fields.description, value: str(r.needSummary) },
    { field: "role", label: labels.fields.role, value: str(p.role) || str(r.roleOrWorkType) },
    {
      field: "opportunityType",
      label: labels.fields.opportunityType,
      value: opportunityTypeKey ? (labels.opportunityTypeValues[opportunityTypeKey] ?? "") : "",
    },
    { field: "location", label: labels.fields.location, value: str(p.location) || str(r.location) },
    { field: "skills", label: labels.fields.skills, value: str(p.skills) },
    {
      field: "urgency",
      label: labels.fields.urgency,
      value: urgencyKey ? (labels.urgencyValues[urgencyKey] ?? "") : "",
    },
    { field: "notes", label: labels.fields.notes, value: str(p.notes) || str(r.notes) },
  ];
  return rows.filter((row) => row.value.length > 0);
}
