import type { StoredPublicVacancyV1 } from "./vacancy-read";

/**
 * What the public job page knows from the MEMBER read of one ad.
 *
 * Only `not_found` means the ad is gone (withdrawn or expired between the
 * anonymous preview and the member read). A missing table or a read that threw
 * says nothing about the ad, so it is `unavailable` — never "closed"
 * (decision 0022: a failed read is unknown, never a fact). PURE.
 */
export type MemberVacancyRead =
  | { readonly status: "ok"; readonly vacancy: StoredPublicVacancyV1 }
  | { readonly status: "not_found" }
  | { readonly status: "unavailable" };

export function memberVacancyReadOf(
  result:
    | { readonly status: "ok"; readonly vacancy: StoredPublicVacancyV1 }
    | { readonly status: "not_found" }
    | { readonly status: "not_provisioned" },
): MemberVacancyRead {
  if (result.status === "ok") return { status: "ok", vacancy: result.vacancy };
  if (result.status === "not_found") return { status: "not_found" };
  return { status: "unavailable" };
}
