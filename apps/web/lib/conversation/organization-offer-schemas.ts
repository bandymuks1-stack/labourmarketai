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

/** The supplier takes back its own offer. */
export const companyWithdrawTeamOfferSchema = z.object({ offerId: uuid }).strict();

/** Confirm ONE terms version the person has read. */
export const companyConfirmOfferTermsSchema = z
  .object({
    offerId: uuid,
    version: z.number().int().min(1),
    /** The crew the person was shown; the PREPARE step fills it in. */
    crewToken: z.string().min(1).max(300).optional(),
  })
  .strict();

/** The supplier names one of its own crews. */
export const companyNameOfferCrewSchema = z.object({ offerId: uuid, crewId: uuid }).strict();

/** The client starts the work: on an existing project, or on a new one. */
export const companyStartOfferWorkSchema = z
  .object({
    offerId: uuid,
    /** One of the client's own projects (organization_offer_progress_get). */
    projectId: uuid.nullable().optional(),
    /** The name of a NEW project; used only when projectId is absent. */
    projectTitle: z.string().trim().min(2).max(120).nullable().optional(),
  })
  .strict();

export const companyProposeOfferTermsSchema = z
  .object({
    offerId: uuid,
    terms: offerTermsFieldsSchema,
  })
  .strict();
