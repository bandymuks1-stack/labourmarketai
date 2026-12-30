import "server-only";

import { NO_READABLE_NAME } from "@/lib/journal/worker-name";
import { createClient } from "@/lib/supabase/server";

/**
 * Project management-strip facts (train D): the project's organization and
 * its responsible pointer. RLS-scoped read — a caller who cannot see the
 * project gets null. The responsible column ships in a LEAD-gated migration
 * (20260817152000); until applied the column is missing (42703) and the
 * read FALLS BACK to org-only so the operations page never regresses.
 */
export type ProjectManageFacts = {
  readonly organizationId: string | null;
  /** Only a database NULL means nobody is assigned. */
  readonly responsibleProfileId: string | null | undefined;
};

export async function getProjectManageFacts(
  projectId: string,
): Promise<ProjectManageFacts | null> {
  try {
    return await readManageFacts(projectId);
  } catch {
    return null;
  }
}

async function readManageFacts(projectId: string): Promise<ProjectManageFacts | null> {
  const supabase = await createClient();
  const run = (columns: string) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from("projects")
      .select(columns)
      .eq("id", projectId)
      .maybeSingle();
  let res = await run("organization_id, responsible_profile_id");
  if (res.error && res.error.code === "42703") {
    res = await run("organization_id");
  }
  if (res.error || !res.data) return null;
  const row = res.data as {
    organization_id?: string | null;
    responsible_profile_id?: string | null;
  };
  return {
    organizationId: row.organization_id ?? null,
    responsibleProfileId: row.responsible_profile_id,
  };
}

type ProjectPerson = { profileId: string; name: string };

/** Both inputs are the existing caller-scoped active lists for this project’s
 * organization. An employee need not have a second company membership.
 * Only offer employees the manager can identify. No extra profile lookup. */
export function projectResponsibleOptions(
  members: readonly ProjectPerson[],
  employees: readonly ProjectPerson[],
) {
  const people = new Map(members.map((member) => [member.profileId, member]));
  for (const { profileId, name } of employees) {
    if (!profileId || !name.trim() || name.trim() === NO_READABLE_NAME || people.has(profileId)) continue;
    people.set(profileId, { profileId, name });
  }
  return [...people.values()];
}

/** A responsible worker may be eligible through an engagement without being
 * in the bounded membership picker. Never submit the first alternative by default. */
export function projectResponsibleChoice(
  id: ProjectManageFacts["responsibleProfileId"],
  members: readonly ProjectPerson[] | null,
  labels: { none: string; assigned: string; unavailable: string },
) {
  const listed = members?.find((person) => person.profileId === id);
  const name = id === undefined ? labels.unavailable : id === null ? labels.none
    : listed?.name || labels.assigned;
  return {
    name,
    // React transmits the key. Never send an unlisted person's identifier.
    key: listed?.profileId ?? (id ? "unlisted" : "unassigned"),
    editable: id !== undefined && members !== null && (members.length > 0 || id !== null),
    choices: [
      { value: "keep", label: name },
      ...(id ? [{ value: "clear", label: labels.none }] : []),
      ...(members ?? []).filter((person) => person.profileId !== id)
        .map((person) => ({ value: person.profileId, label: person.name })),
    ],
  };
}
