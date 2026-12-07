/**
 * THE COMPANY'S PEOPLE WHO ARE IN NO TEAM - pure, from the company's own
 * roster, minus everyone who is a member of a team.
 *
 * The source is the people page's canonical roster reads, never a team's
 * invite picker: the legacy roster (`listActiveCompanyWorkers`, active rows)
 * plus the people who joined through an invitation and hold only the
 * canonical engagement (`getOrgMembersData`). So the group exists before the
 * first team is created and after the last is disbanded.
 *
 * HONEST BOUNDS. The roster read takes at most `COMPANY_ROSTER_READ_LIMIT`
 * rows; when it returned that many, more people may exist and the result says
 * `capped` - the caller states that the list rests on the rows read, never
 * that it is complete. `null` = UNKNOWN: the roster could not be read, so "in
 * no team" cannot be said for anyone; the caller shows no such group. When
 * only the engagement members read failed (`getOrgMembersData`'s
 * `membersReadFailed`), the legacy half is still known: the result keeps it
 * and says `incomplete`, so the caller states that people who joined only by
 * invitation may be missing instead of presenting the list as whole.
 */

/** Relationships whose people belong to a company's team pool (an employee,
 *  a collaborator, a freelancer) - the same rule the team invite picker uses. */
export const TEAM_POOL_ENGAGEMENT_SLUGS = ["employee", "collaborator", "freelancer"] as const;

export type RosterPerson = { readonly profileId: string; readonly name: string };

export type CompanyRoster = {
  readonly people: readonly RosterPerson[];
  /** The roster read returned as many rows as it may read: more may exist. */
  readonly capped: boolean;
  /** The engagement members read failed: people who joined only by an
   *  invitation are unknown and may be missing from `people`. */
  readonly incomplete: boolean;
};

type RosterRow = {
  readonly profileId: string;
  readonly status: string | null;
  readonly displayName: string | null;
  readonly email: string | null;
};

type MemberRow = {
  readonly profileId: string | null;
  readonly name: string;
  readonly role: string;
  readonly isRegisteredOwner: boolean;
};

/** The company's people from the page's two roster reads. `null` when the
 *  roster itself could not be read (UNKNOWN, never an empty company). */
export function companyRosterPeople(
  roster: { readonly kind: string; readonly rows?: readonly RosterRow[] } | null,
  members: readonly MemberRow[] | null,
  readLimit: number,
  { membersReadFailed = false }: { readonly membersReadFailed?: boolean } = {},
): CompanyRoster | null {
  if (!roster || roster.kind !== "ok" || !roster.rows) return null;
  const rows = roster.rows;
  const people = new Map<string, RosterPerson>();
  for (const w of rows) {
    if (w.status !== "active" || !w.profileId || people.has(w.profileId)) continue;
    const name = w.displayName?.trim() || (w.email ? w.email.split("@")[0] : "") || "—";
    people.set(w.profileId, { profileId: w.profileId, name });
  }
  const poolSlugs: ReadonlySet<string> = new Set(TEAM_POOL_ENGAGEMENT_SLUGS);
  for (const m of members ?? []) {
    if (!m.profileId || m.isRegisteredOwner || !poolSlugs.has(m.role) || people.has(m.profileId)) continue;
    people.set(m.profileId, { profileId: m.profileId, name: m.name });
  }
  return { people: [...people.values()], capped: rows.length >= readLimit, incomplete: membersReadFailed };
}

export function peopleOutsideTeams(
  roster: CompanyRoster | null,
  teams: readonly { readonly members: readonly { readonly profileId: string }[] }[],
): CompanyRoster | null {
  if (roster === null) return null;
  const inSomeTeam = new Set(teams.flatMap((t) => t.members.map((m) => m.profileId)));
  const people = roster.people
    .filter((p) => !inSomeTeam.has(p.profileId))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { people, capped: roster.capped, incomplete: roster.incomplete };
}
