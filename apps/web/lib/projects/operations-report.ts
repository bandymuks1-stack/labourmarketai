import type { ProjectOperations, WorkerOps } from "@/lib/projects/operations-derive";

/**
 * Project operations report builder (slice pilot-ops-launch-v1) — PURE, DB-free.
 *
 * Turns a ProjectOperations view into a CSV the authenticated manager can
 * download. It only ever serialises data that was already read under the
 * manager's own RLS (see lib/projects/operations.ts). It NEVER invents a value:
 * an empty project produces a header-only CSV, not fake rows; "ready" reflects
 * exactly the derived honest flag; missing reasons are the real reason codes.
 */

/** RFC-4180-ish escaping: quote when the cell holds a comma, quote or newline. */
export function csvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Neutralise spreadsheet FORMULA INJECTION, then RFC-4180-escape.
 *
 * A cell that would start with `=`, `+`, `-`, `@`, a tab or a CR is prefixed
 * with an apostrophe, so a spreadsheet shows the text instead of evaluating
 * it. Quoting alone does NOT prevent this: Excel and Sheets both strip the
 * quotes and then evaluate what is inside.
 *
 * It matters wherever a cell can carry text one person typed and another
 * person downloads — a project name, a programme name, a worker's own note.
 * `csvCell` stays the plain escaper for cells that can only hold values this
 * codebase generated (an id, a slug, a number, an ISO date).
 *
 * Lives here, beside `csvCell`, because a second copy of an escaping rule is
 * how the two drift — it was previously defined inside the estimate
 * calculator's own CSV module, which is not where an export in another domain
 * would look for it. That module re-exports this one.
 */
export function csvSafeCell(value: string): string {
  const guarded = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return csvCell(guarded);
}

/**
 * A cell of an export that mixes free text with amounts: text a person typed
 * is guarded like csvSafeCell, a plain signed number ("-12.50") stays a
 * number (a spreadsheet reads it as a value, never as a formula).
 */
export function csvExportCell(value: string): string {
  return /^-\d+(?:\.\d+)?$/.test(value) ? csvCell(value) : csvSafeCell(value);
}

function csvRow(cells: string[]): string {
  return cells.map(csvCell).join(",");
}

function workerRow(w: WorkerOps): string[] {
  return [
    w.name,
    w.operationalStatus ?? "not_set",
    w.ready ? "ready_checked_fields" : w.readinessUnknown ? "unknown" : "not_ready",
    w.declaredSkills === null ? "unknown" : String(w.declaredSkills),
    w.confirmedSkills === null ? "unknown" : String(w.confirmedSkills),
    w.journalEntries === null ? "unknown" : String(w.journalEntries),
    w.openReviewItems === null ? "unknown" : String(w.openReviewItems),
    String(w.docsMissing),
    String(w.docsReceived),
    String(w.docsChecked),
    String(w.docsBlocked),
    w.declaredSkills === null ? "unknown" : w.declaredSkills <= 0 ? "yes" : "no", // needs_skill_info (manager-visible proxy)
    w.lastActivity ?? "",
    w.missing.join("|"),
    w.journalEntries === null ? "unknown" : w.needsFollowUp ? "yes" : "no",
    w.assignedAt,
  ];
}

export const OPS_CSV_HEADER = [
  "worker_name",
  "operational_status",
  "readiness",
  "declared_skills",
  "confirmed_skills",
  "work_evidence_entries",
  "open_review_items",
  "docs_missing",
  "docs_received",
  "docs_checked",
  "docs_blocked",
  "needs_skill_info",
  "last_activity",
  "missing",
  "needs_follow_up",
  "assigned_at",
] as const;

/** Build the full CSV string for a project operations export. */
export function buildOperationsCsv(ops: ProjectOperations): string {
  const lines: string[] = [];
  lines.push(csvRow([...OPS_CSV_HEADER]));
  // The worker's name is the one cell a PERSON typed (their own profile) and
  // another person opens in a spreadsheet, so it is formula-guarded; every
  // other cell is a value this codebase generated (codes, counts, dates).
  for (const w of ops.workers) {
    const [name, ...rest] = workerRow(w);
    lines.push([csvSafeCell(name), ...rest.map(csvCell)].join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

/**
 * A person-typed name as one part of a download's filename: Latin diacritics
 * folded first ("Šiauliai" → "siauliai"), so a Lithuanian or Polish name keeps
 * its letters; other scripts keep theirs ("Сергей" stays "сергей"). Empty when
 * nothing usable is left.
 */
export function exportFileSlug(name: string): string {
  const slug = name
    .normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-");
  // By whole characters: half of one cannot be encoded into the header.
  return [...slug].slice(0, 48).join("").replace(/^-+|-+$/g, "");
}

/** `Content-Disposition` for a download whose filename carries a name: the
 *  exact name in RFC 5987 form, an ASCII one for clients that lack it. */
export function exportDisposition(filename: string): string {
  const ascii = filename.replace(/[^a-zA-Z0-9._-]+/g, "").replace(/-{2,}/g, "-");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/** A filesystem-safe filename for the export, scoped to the project. */
export function operationsCsvFilename(ops: ProjectOperations): string {
  // This one goes out in a plain ASCII header, so other scripts drop out here.
  const base = exportFileSlug(ops.project.title ?? "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `operations-${base || ops.project.id.slice(0, 8)}.csv`;
}
