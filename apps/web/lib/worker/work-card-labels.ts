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
  | "save"
  | "saving"
  | "saved"
  | "errorMsg"
  | "needsMigration"
  | "visibilityAsk"
>;

/** `tCard` is `auth.dashboard.workCard`; `remove` the platform's "Remove". */
export function workCardFieldLabels(
  tCard: T,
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
