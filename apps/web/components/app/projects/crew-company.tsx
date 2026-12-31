import type { ReactNode } from "react";
import type { getTranslations } from "next-intl/server";

type TeamText = Awaited<ReturnType<typeof getTranslations<"projectOps.stadium.teams">>>;

/** Active roster membership does not establish who employs the person. */
export function RosterCompany({ name, t }: { readonly name: string; readonly t: TeamText }) {
  if (!name.trim()) return null;
  return (
    <span className="[overflow-wrap:anywhere]">
      {t.rich("rosterOf", {
        company: name,
        name: (text) => <bdi data-testid="stadium-person-company">{text}</bdi>,
      })}
    </span>
  );
}

/** The company whose offer brought a crew, beside the crew; nothing when none
 *  is recorded. Rendered inside Suspense: the offers are read per need. */
export async function CrewCompany({ company, t }: { readonly company: Promise<string | null>; readonly t: TeamText }) {
  const name = await company;
  if (!name?.trim()) return null;
  return (
    <span className="[overflow-wrap:anywhere]">
      {" · "}
      {t.rich("offeredBy", {
        company: name,
        name: (text) => <bdi data-testid="stadium-team-company">{text}</bdi>,
      })}
    </span>
  );
}

/** A member's own company, unless the whole crew came from a supplier. */
export async function UnlessSupplied({
  company,
  children,
}: {
  readonly company: Promise<string | null>;
  readonly children: ReactNode;
}) {
  return (await company) ? null : children;
}
