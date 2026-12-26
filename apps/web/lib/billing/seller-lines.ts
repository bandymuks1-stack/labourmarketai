import { PLATFORM_OPERATOR } from "@/lib/legal/entity-identity";

/** The seller a consumer contracts with, as the order box and the withdrawal
 *  receipt name it. `t` reads the `personAddOns` namespace. */
export function sellerLines(t: (key: "companyCode" | "vatCode", values: { code: string }) => string): readonly string[] {
  const { address } = PLATFORM_OPERATOR;
  return [
    PLATFORM_OPERATOR.name,
    t("companyCode", { code: PLATFORM_OPERATOR.companyCode }),
    t("vatCode", { code: PLATFORM_OPERATOR.vatCode }),
    address.street, address.city, address.country,
    PLATFORM_OPERATOR.businessEmail,
  ];
}
