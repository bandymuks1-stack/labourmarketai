import type { ExperienceProject } from "@/lib/journal/professional-experience";
import type { VerifiedCvProofRow } from "./verified-cv";

/** Each worked organization/project row stays visible. Count project identities
 *  once, including a named confirmed project with no worked row. */
export function cvProjectRecords(projects: readonly ExperienceProject[], proof: readonly VerifiedCvProofRow[]) {
  const confirmationByProject = new Map<string, VerifiedCvProofRow>();
  const ownWord = (row: VerifiedCvProofRow) => row.selfConfirmed || row.automatic;
  for (const row of proof) {
    if (!row.projectId) continue;
    const held = confirmationByProject.get(row.projectId);
    if (!held || (ownWord(held) && !ownWord(row))) confirmationByProject.set(row.projectId, row);
  }

  const rowsPerProject = new Map<string, number>();
  for (const p of projects) rowsPerProject.set(p.projectId, (rowsPerProject.get(p.projectId) ?? 0) + 1);
  const worked = projects.map((project) => {
    const proofRow = confirmationByProject.get(project.projectId);
    return {
      project,
      title: project.projectName ?? proofRow?.projectTitle,
      // Identity alone does not attach a confirmation to one of two employers.
      confirmation: rowsPerProject.get(project.projectId) === 1 ? proofRow : undefined,
      // The ledger removes capacity excess from otherwise counted hours.
      excludedHours: project.listedApartHours + project.capacityExcessHours,
    };
  });
  const confirmedOnly = [...confirmationByProject].flatMap(([key, confirmation]) => {
    const title = confirmation.projectTitle?.trim();
    return !rowsPerProject.has(key) && title ? [{ key, title, confirmation }] : [];
  });
  return { worked, confirmedOnly, count: rowsPerProject.size + confirmedOnly.length };
}
