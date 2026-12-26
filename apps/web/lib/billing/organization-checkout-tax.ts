import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { ALL_ISO_COUNTRIES } from "@/lib/location/country-model";
import { EU_COUNTRIES, parseEuVatNumber, SELLER_COUNTRY, type ViesLookup } from "./sale-record-core";

const shortText = (limit: number) => z.string().trim().max(limit);
const stateToken = z.string().regex(/^[a-f0-9]{64}$/);
const billingFields = z.object({
  address: z.object({
    country: z.string().length(2).refine((value) => ALL_ISO_COUNTRIES.some((country) => country === value)),
    line1: shortText(200).min(1), line2: shortText(200).optional(), city: shortText(100).optional(),
    state: shortText(100).optional(), postalCode: shortText(32).optional(),
  }).strict(),
  vatNumber: shortText(32).optional(),
  replaceSavedTaxIds: z.literal(true).optional(),
  priorStateToken: stateToken.optional(),
  /** The buyer was told that VIES did not confirm the typed number and goes on. */
  continueUnconfirmedVat: z.literal(true).optional(),
}).strict();
const confirmSavedTax = z.object({
  replaceSavedTaxIds: z.literal(true), priorStateToken: stateToken,
  address: z.never().optional(), vatNumber: z.never().optional(), continueUnconfirmedVat: z.never().optional(),
}).strict();
export const organizationBillingTaxSchema = z.union([billingFields, confirmSavedTax]);

export type BillingTaxInput = z.infer<typeof organizationBillingTaxSchema>;
export type CustomerAddress = {
  country?: string | null; line1?: string | null; line2?: string | null;
  city?: string | null; state?: string | null; postal_code?: string | null;
};
export type CustomerTaxId = { id: string; type: string; value: string; status: string | null };
export type CustomerTaxState = {
  address: CustomerAddress | null; shipping: CustomerAddress | null; exemption: string | null;
  taxIds: readonly CustomerTaxId[];
};
export type TaxBinding = { digest: string; useSavedAddress: boolean; treatment: "taxable" | "reverse_charge"; checkedAt: string | null };
export type TaxPreparation =
  | { ok: true; binding: TaxBinding; confirmCurrent?: () => Promise<boolean> }
  | { ok: false; reason: "billing_tax_confirmation_required"; priorStateToken: string }
  | { ok: false; reason: "billing_tax_profile_review" | "billing_tax_address_conflict" | "billing_tax_changed" | "billing_tax_payment_open" | "billing_tax_verification_unavailable"
    | "billing_tax_correction_required" | "billing_tax_vat_unconfirmed" | "checkout_unavailable" };
export type PrepareTaxInput = {
  customerId: string; organizationId: string; operationId: string; readOnly: boolean; billingTax?: BillingTaxInput; forUpgrade?: true;
  /** Checkout: a typed number VIES did not confirm stops here, before any write, instead of being dropped. */
  stopOnUnconfirmedVat?: boolean;
};
/** Infrastructure implementations must read the one owned customer and every attached tax ID. */
export type TaxGateway = {
  read(): Promise<CustomerTaxState>;
  saveAddress(address: CustomerAddress): Promise<void>;
  attachVat(value: string): Promise<void>;
  removeVat(providerTaxId: string): Promise<void>;
};
function addressKey(address: CustomerAddress | null) {
  return ["country", "line1", "line2", "city", "state", "postal_code"].map((key) =>
    address?.[key as keyof CustomerAddress]?.trim() ?? "");
}
function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function normalizedVat(value: string | undefined) {
  const vat = parseEuVatNumber(value);
  return vat && { value: vat.countryCode + vat.number, country: vat.countryCode === "EL" ? "GR" : vat.countryCode };
}
function snapshot(input: PrepareTaxInput, state: CustomerTaxState, includeStatus = true) {
  return hash([input.organizationId, input.customerId, addressKey(state.address), addressKey(state.shipping), state.exemption,
    state.taxIds.map((id) => [id.id, id.type, id.value, includeStatus ? id.status : null])]);
}
const review = { ok: false, reason: "billing_tax_profile_review" } as const;

export async function prepareOrganizationTax(input: PrepareTaxInput, gateway: TaxGateway, vies: ViesLookup): Promise<TaxPreparation> {
  if (input.forUpgrade && (!input.readOnly || input.billingTax)) return review;
  const state = await gateway.read();
  if (state.exemption !== "none") return review;
  const form = input.billingTax;
  const { postalCode, ...fields } = form?.address ?? {};
  const addressUpdate = form?.address ? { ...fields, ...(postalCode !== undefined ? { postal_code: postalCode } : {}) } : null;
  const address = addressUpdate ? { ...state.address, ...addressUpdate } : state.address;
  const country = address?.country;
  const useSavedAddress = Boolean(form?.address || state.address?.line1 || state.taxIds.length || state.shipping);
  if (useSavedAddress && (!country || !ALL_ISO_COUNTRIES.some((code) => code === country) || !address?.line1)) return review;
  if (state.shipping && hash(addressKey(state.shipping)) !== hash(addressKey(address))) {
    return { ok: false, reason: "billing_tax_address_conflict" };
  }

  const desired = normalizedVat(form?.vatNumber);
  if (form?.vatNumber && (!desired || desired.country !== country || !EU_COUNTRIES.has(desired.country))) return review;
  const existing = state.taxIds[0];
  const outsideEu = Boolean(country && !EU_COUNTRIES.has(country));
  // Local non-EU identifiers are outside this EU rule. Preserve them in place
  // only on an unchanged, known non-EU address, without adding an EU ID.
  const localNonEu = outsideEu && !desired && !state.taxIds.some((id) => id.type === "eu_vat")
    && hash(addressKey(address)) === hash(addressKey(state.address));
  if (!localNonEu && (state.taxIds.length > 1 || (existing && existing.type !== "eu_vat"))) return review;

  const saved = existing?.type === "eu_vat" ? normalizedVat(existing.value) : null;
  if (saved && state.address?.country && state.address.country !== country) return review;
  if (existing?.type === "eu_vat" && (!saved || saved.country !== country)) return review;
  // Retain a domestic ID on the invoice. For another EU state, an authorized
  // manager may reuse the saved ID or submit the same ID for VIES verification.
  const candidate = desired ?? saved;
  const check = candidate && country !== SELLER_COUNTRY ? await vies(parseEuVatNumber(candidate.value)!) : null;
  if (saved && check === "unavailable") return { ok: false, reason: "billing_tax_verification_unavailable" };
  if (desired && saved && desired.value !== saved.value) {
    // Stripe offers separate create/delete calls. Replacing an existing invoice
    // identity requires the seller's verified correction process (terms §6.4).
    return country === SELLER_COUNTRY || check === "valid"
      ? { ok: false, reason: "billing_tax_correction_required" } : review;
  }
  const accepted = candidate && (country === SELLER_COUNTRY || check === "valid") ? candidate.value : null;
  if (desired && !accepted && !saved && input.stopOnUnconfirmedVat) return { ok: false, reason: "billing_tax_vat_unconfirmed" };
  const remove = Boolean(saved && check === "invalid");
  const prior = snapshot(input, state);
  if (remove) {
    // Bind affirmative consent to the exact original ID, address, requested
    // billing facts and organization. A stale browser cannot clear a new ID.
    const token = hash(["ordinary-vat", prior, addressKey(address), desired?.value ?? null]);
    if (!form?.replaceSavedTaxIds || token !== form.priorStateToken) {
      return { ok: false, reason: "billing_tax_confirmation_required", priorStateToken: token };
    }
  }
  const add = Boolean(accepted && !saved);
  const changeAddress = Boolean(addressUpdate && hash(addressKey(state.address)) !== hash(addressKey(address)));
  // Another payment already holds the saved details: the buyer finishes it or waits until it expires.
  if (input.readOnly && (add || remove || changeAddress)) return { ok: false, reason: "billing_tax_payment_open" };
  let final = state;
  if (add || remove || changeAddress) {
    if (snapshot(input, await gateway.read()) !== prior) return { ok: false, reason: "billing_tax_changed" };
    if (changeAddress && addressUpdate) {
      await gateway.saveAddress(addressUpdate);
      // A rejected or incomplete address update must leave the saved ID intact.
      const now = await gateway.read();
      if (snapshot(input, now) !== snapshot(input, { ...state, address })) return { ok: false, reason: "billing_tax_changed" };
    }
    if (remove && existing) await gateway.removeVat(existing.id);
    if (add && accepted) await gateway.attachVat(accepted);
    final = await gateway.read();
    const expectedIds = accepted ? [accepted] : localNonEu ? state.taxIds.map((id) => id.value) : [];
    const finalIds = final.taxIds.map((id) => id.type === "eu_vat" ? normalizedVat(id.value)?.value : id.value);
    if (final.exemption !== "none" || hash(finalIds) !== hash(expectedIds)
      || hash(addressKey(final.shipping)) !== hash(addressKey(state.shipping))
      || hash(addressKey(final.address)) !== hash(addressKey(address))) return { ok: false, reason: "billing_tax_changed" };
  }
  // The binding crosses into Stripe metadata without sending customer-entered
  // tax IDs or addresses. The address and ID are reread on every resume.
  const treatment = accepted && country !== SELLER_COUNTRY ? "reverse_charge" : "taxable";
  return { ok: true, ...(input.forUpgrade ? {
    // Keep the fresh VIES verdict inside this one server request. A changed
    // address, exemption or attached ID requires a new decision.
    confirmCurrent: async () => snapshot(input, await gateway.read()) === snapshot(input, final),
  } : {}), binding: {
    useSavedAddress, treatment, checkedAt: treatment === "reverse_charge" ? new Date().toISOString() : null,
    digest: hash([input.operationId, snapshot(input, final, false), useSavedAddress, accepted, treatment]),
  } };
}
