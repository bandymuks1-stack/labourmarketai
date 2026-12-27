import { STATED_PAY_BASES, STATED_PAY_UNITS } from "@/lib/worker/stated-pay";
import type { WorkCardLabels } from "@/components/app/work-card-editor";
import { countryOptionsForLocale } from "@/lib/location/country-options";

type T = (key: string) => string;

/** What the card's fields and their save button say. */
export type WorkCardFieldLabels = Pick<
  WorkCardLabels,
  | "availabilityLabel"
  | "availabilityOptionAvailable"
  | "availabilityOptionBusy"
  | "availabilityOptionUnavailable"
  | "availabilityOptionNone"
  | "availableFromLabel"
  | "locationLabel"
  | "locationHint"
  | "locationOptions"
  | "preferredLabel"
  | "countryAdd"
  | "countryRemove"
  | "salaryMinLabel"
  | "salaryMaxLabel"
  | "payUnitLabel"
  | "payUnitOptions"
  | "payBasisLabel"
  | "payBasisOptions"
  | "save"
  | "saving"
  | "saved"
  | "errorMsg"
  | "needsMigration"
  | "visibilityAsk"
>;

/** `tCard` is `auth.dashboard.workCard`, `tDemand` is `structuredDemand` (the
 *  need form's own words for a pay unit); `remove` the platform's "Remove". */
export function workCardFieldLabels(
  tCard: T,
  tDemand: T,
  remove: string,
  locale: string,
): WorkCardFieldLabels {
  return {
    availabilityLabel: tCard("editor.availabilityLabel"),
    availabilityOptionAvailable: tCard("editor.availabilityOption.available"),
    availabilityOptionBusy: tCard("editor.availabilityOption.busy"),
    availabilityOptionUnavailable: tCard(
      "editor.availabilityOption.unavailable",
    ),
    availabilityOptionNone: tCard("editor.availabilityOption.none"),
    availableFromLabel: tCard("editor.availableFromLabel"),
    locationLabel: tCard("editor.locationLabel"),
    locationHint: tCard("editor.locationHint"),
    // The ONE country list (active markets first, then every ISO country in
    // the person's language) — the same one the company need form uses.
    locationOptions: countryOptionsForLocale(locale).map((o) => ({
      code: o.value,
      label: o.label,
    })),
    preferredLabel: tCard("editor.preferredLabel"),
    countryAdd: tCard("editor.countryAdd"),
    countryRemove: remove,
    salaryMinLabel: tCard("editor.salaryMinLabel"),
    salaryMaxLabel: tCard("editor.salaryMaxLabel"),
    payUnitLabel: tDemand("payUnitLabel"),
    payUnitOptions: STATED_PAY_UNITS.map((unit) => ({ value: unit, label: tDemand(`payUnit.${unit}`) })),
    payBasisLabel: tDemand("payBasisLabel"),
    payBasisOptions: (["unspecified", ...STATED_PAY_BASES] as const).map((basis) => ({ value: basis, label: tDemand(`payBasis.${basis}`) })),
    save: tCard("editor.save"),
    saving: tCard("editor.saving"),
    saved: tCard("editor.saved"),
    errorMsg: tCard("editor.error"),
    needsMigration: tCard("editor.needsMigration"),
    visibilityAsk: {
      title: tCard("visibilityAsk.title"),
      body: tCard("visibilityAsk.body"),
      open: tCard("visibilityAsk.open"),
      dismiss: tCard("visibilityAsk.dismiss"),
    },
  };
}
