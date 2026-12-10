import { z } from "zod";

/**
 * OI-195: an ORGANIZATION answers another organization's open need by
 * offering ITSELF (the supply side), and either side of that offer proposes
 * the next version of its terms. Shape gates only, like every schema in
 * `company-schemas.ts`: who may offer, which need is offerable and who is a
 * party to an offer are decided by the SECURITY DEFINER RPCs
 * (`offer_team_to_demand_v1`, `propose_team_demand_offer_terms_v1`).
 *
 * No organization id is accepted: the offering organization is the caller's
 * ACTIVE workspace, resolved server-side (`requireEmployerCompany`).
 */

const uuid = z.string().uuid();
const isoDate = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/);

/** The terms fields, as the web offer form and the terms box carry them
 *  (`normalizeTermsInput` keeps the same bounds). */
export const offerTermsFieldsSchema = z
  .object({
    capacity: z.number().int().min(1).max(500).nullable().optional(),
    rateText: z.string().trim().max(200).nullable().optional(),
    startDate: isoDate.nullable().optional(),
    endDate: isoDate.nullable().optional(),
    scopeText: z.string().trim().max(2000).nullable().optional(),
    conditionsText: z.string().trim().max(2000).nullable().optional(),
    placeText: z.string().trim().max(300).nullable().optional(),
  })
  .strict();

export const companyOfferOrganizationSchema = z
  .object({
    /** The open need, as `open_needs.list` returned it. */
    requestId: uuid,
    note: z.string().trim().max(500).nullable().optional(),
    /** Optional first version of the terms, sent with a NEW offer only. */
    terms: offerTermsFieldsSchema.nullable().optional(),
  })
  .strict();

export const companyProposeOfferTermsSchema = z
  .object({
    offerId: uuid,
    terms: offerTermsFieldsSchema,
  })
  .strict();
