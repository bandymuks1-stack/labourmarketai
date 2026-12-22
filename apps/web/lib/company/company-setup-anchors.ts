/**
 * The one form that changes an organization's own facts
 * (`components/app/company-setup-form.tsx`), addressed field by field, so a
 * fact shown anywhere in the organization's space opens its own field.
 */
export const COMPANY_SETUP_FIELDS = [
  "legal_name",
  "company_type",
  "country",
  "registration_code",
  "address",
  "website",
  "contact_email",
  "requester_role",
] as const;

export type CompanySetupField = (typeof COMPANY_SETUP_FIELDS)[number];

export const COMPANY_SETUP_OPTIONAL_ID = "company-setup-optional";

export const companySetupFieldId = (field: CompanySetupField): string => `company-field-${field}`;

export const companySetupHref = (field: CompanySetupField): string =>
  `/dashboard/start/company#${companySetupFieldId(field)}`;
