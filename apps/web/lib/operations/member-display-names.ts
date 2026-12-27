import "server-only";

/**
 * THE ONE fallback for a member's name when the caller cannot read that
 * person's `profiles` row.
 *
 * An organization owner or manager cannot read another person's `profiles`
 * row (RLS), so a `profiles(full_name, email)` embed on an engagement comes
 * back empty and the person was shown as "—". The members panel fixed this in
 * 2026-09-28 by reading the worker row's own `display_name` — what the roster
 * on the same page shows. The lifecycle section on the SAME page read the
 * SAME engagement rows without it and still printed "—" for the employee
 * (local UX review 2026-10-24, row 3.23). Both now share this one read.
 *
 * Bounded: one `workers` read, only for the profiles whose name is missing,
 * and only when there is one. Never an e-mail, never a raw id.
 */
type WorkersReader = {
  from: (table: "workers") => {
    select: (cols: string) => {
      in: (
        col: string,
        values: readonly string[],
      ) => PromiseLike<{ data: unknown; error: unknown }>;
    };
  };
};

export async function workerDisplayNamesByProfile(
  supabase: unknown,
  profileIds: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const [profileId, w] of await workerRowsByProfile(supabase, profileIds)) {
    if (w.displayName) out.set(profileId, w.displayName);
  }
  return out;
}

/** The same read with the worker id: a row the viewer can read here is a
 *  person page (`/dashboard/people/<id>`) the viewer can open. */
export async function workerRowsByProfile(
  supabase: unknown,
  profileIds: readonly string[],
): Promise<Map<string, { readonly workerId: string | null; readonly displayName: string | null }>> {
  const out = new Map<string, { workerId: string | null; displayName: string | null }>();
  const ids = [...new Set(profileIds.filter(Boolean))];
  if (ids.length === 0) return out;
  try {
    const { data } = await (supabase as WorkersReader)
      .from("workers")
      .select("id, profile_id, display_name")
      .in("profile_id", ids);
    for (const w of (Array.isArray(data) ? data : []) as {
      id?: string | null;
      profile_id: string | null;
      display_name: string | null;
    }[]) {
      if (w.profile_id) {
        out.set(w.profile_id, { workerId: w.id ?? null, displayName: w.display_name?.trim() || null });
      }
    }
  } catch {
    // A failed fallback read leaves the honest "—"; it never invents a name.
  }
  return out;
}

/**
 * People an organization's own records name after they may have left (a
 * document confirmation outlives a membership). A departed person's worker row
 * is no longer readable, so the organization's roster line linked to them
 * names them next. `former: true` is stated only when both live relationships
 * were read and neither holds the person; otherwise nothing is claimed.
 */
export async function organizationRecordPeople(
  supabase: unknown,
  organizationId: string,
  profileIds: readonly string[],
): Promise<Map<string, { readonly name: string | null; readonly former: boolean }>> {
  const ids = [...new Set(profileIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const [workers, roster, members, engaged] = await Promise.all([
    workerDisplayNamesByProfile(supabase, ids),
    db
      .from("organization_people")
      .select("linked_profile_id, display_name")
      .eq("organization_id", organizationId)
      .eq("link_state", "linked")
      .in("linked_profile_id", ids),
    db
      .from("company_memberships")
      .select("profile_id")
      .eq("organization_id", organizationId)
      .in("status", ["invited", "active"])
      .in("profile_id", ids),
    db
      .from("engagement_contexts")
      .select("profile_id")
      .eq("organization_id", organizationId)
      .in("status", ["active", "paused"])
      .in("profile_id", ids),
  ]);
  const rosterNames = new Map(
    ((roster.data ?? []) as { linked_profile_id: string; display_name: string | null }[]).map(
      (r) => [r.linked_profile_id, r.display_name?.trim() || null] as const,
    ),
  );
  const live = members.error || engaged.error
    ? null
    : new Set([...(members.data ?? []), ...(engaged.data ?? [])].map((r: { profile_id: string }) => r.profile_id));
  return new Map(
    ids.map((id) => [id, { name: workers.get(id) ?? rosterNames.get(id) ?? null, former: live !== null && !live.has(id) }]),
  );
}
