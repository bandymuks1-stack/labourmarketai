export const taxableBinding = {
  digest: "a".repeat(64), useSavedAddress: false, treatment: "taxable" as const, checkedAt: null,
};
export const taxableOrder = { operationId: "op-1", binding: taxableBinding };
export const mockOrganizationTax = {
  prepareOrganizationCheckoutTax: async () => ({ ok: true as const, binding: taxableBinding }),
  resumeOrganizationCheckout: async ({ sessionId }: { sessionId: string | null }) => sessionId
    ? { ok: true as const, state: "open" as const, url: "https://checkout.stripe.com/c/existing", sessionId }
    : { ok: false as const, reason: "checkout_unavailable" },
};
