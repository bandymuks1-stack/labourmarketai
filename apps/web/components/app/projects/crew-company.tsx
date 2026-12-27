import type { ReactNode } from "react";

/** The company whose offer brought a crew, beside the crew; nothing when none
 *  is recorded. Rendered inside Suspense: the offers are read per need. */
export async function CrewCompany({ company }: { readonly company: Promise<string | null> }) {
  const name = await company;
  return name ? (
    <>
      {" · "}
      <span data-testid="stadium-team-company">{name}</span>
    </>
  ) : null;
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
