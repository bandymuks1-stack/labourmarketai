import { getTranslations } from "next-intl/server";
import { ArrowRight } from "lucide-react";
import { Link } from "@/lib/i18n/navigation";

/**
 * The company action room's ONE first action (/dashboard/candidates, /buyer).
 * Owner rule 2026-12-20: no lead sentence, no step list, no "what happens
 * next" line — the button names the action.
 *
 * The label lives in `companyActionRooms.<room>.primaryLabel`. `primaryHref`
 * is the room's real first-action route (passed by the page so it always
 * points at an existing destination).
 */
export type CompanyActionRoomKey =
  | "company"
  | "candidates"
  | "buyer"
  | "agency"
  | "projects";

export async function CompanyActionNextActions({
  room,
  primaryHref,
}: {
  readonly room: CompanyActionRoomKey;
  readonly primaryHref: string;
}) {
  const t = await getTranslations(`companyActionRooms.${room}`);
  return (
    <section className="flex flex-col gap-2" data-testid="company-action-next-actions">
      <Link
        href={primaryHref as "/dashboard"}
        data-testid="company-action-primary"
        className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-md bg-gradient-cta px-4 py-2 text-sm font-semibold text-text-on-brand transition-opacity hover:opacity-95"
      >
        {t("primaryLabel")}
        <ArrowRight className="h-4 w-4" strokeWidth={2} aria-hidden />
      </Link>
    </section>
  );
}
