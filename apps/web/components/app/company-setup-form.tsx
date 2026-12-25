"use client";

import type { CountryOption } from "@/lib/location/country-options";

import { useActionState, useEffect, useRef, useState } from "react";

import { Link } from "@/lib/i18n/navigation";
import { NeedDoorLink } from "@/components/app/need-door-link";
import { Button, buttonLinkClassName } from "@/components/ui/Button";
import { DetailsHashOpener } from "@/components/app/details-hash-opener";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import {
  saveCompanySetupAction,
  type CompanySetupFormState,
} from "@/lib/company/setup-actions";
import {
  COMPANY_TYPES,
  type CompanyType,
} from "@/lib/company/company-profile-shared";
import { COMPANY_SETUP_OPTIONAL_ID, companySetupFieldId } from "@/lib/company/company-setup-anchors";
import { OptionCards } from "@/components/ui/OptionCards";
import type {
  CompanyRow,
  CompanyRequesterRole,
} from "@/lib/company/company-setup";

/**
 * Company profile-REQUEST form (real persistence, honest verification).
 *
 * Posts FormData to save_company_setup via the server action. Two buttons:
 *   - "Save draft" (intent=draft)   → keeps verification_status = 'draft'
 *   - "Submit request" (intent=submit) → moves to 'pending_verification'
 *
 * Neither path can create a VERIFIED company. The banner copy states plainly
 * that full company use requires verification, which is a manual human step
 * that does not happen automatically (PLATFORM_DOCTRINE §7 — no fake
 * verification, no fake AI, no fake paid claims).
 */

export interface CompanySetupFormLabels {
  readonly title: string;
  readonly legalName: string;
  readonly legalNameHelp: string;
  readonly legalNamePlaceholder: string;
  readonly companyType: string;
  readonly companyTypeOptions: Record<CompanyType, string>;
  readonly country: string;
  readonly countryPlaceholder: string;
  /** countries.code → localized country name (only seeded codes). */
  readonly countryOptions: Record<string, string>;
  /** The page locale — country labels for the whole world come from CLDR in it. */
  readonly locale: string;
  /** Every country, named ON THE SERVER (countryOptionsForLocale). Built here
   *  in the browser, the browser's ICU named four countries differently from
   *  Node's ("Hong Kong" vs "Hong Kong SAR China") and the page failed to
   *  hydrate (React #418, agency onboarding walk 2026-10-08). */
  readonly countryList: readonly CountryOption[];
  readonly statusInvalidCountry: string;
  readonly registrationCode: string;
  /** The "optional" marker beside the registration code label. */
  readonly registrationCodeOptional: string;
  /** Summary of the closed group of optional fields on a first setup. */
  readonly optionalDetails: string;
  readonly address: string;
  readonly addressPlaceholder: string;
  readonly website: string;
  readonly websitePlaceholder: string;
  readonly contactEmail: string;
  readonly contactPhone: string;
  readonly requesterRole: string;
  readonly requesterRoleOptions: Record<CompanyRequesterRole, string>;
  readonly verificationNotice: string;
  /** Shown above the legal fields when the company is VERIFIED and its
   *  legal-registry data is locked (read-only) against silent overwrite. */
  readonly legalLockedNotice: string;
  readonly saveDraft: string;
  readonly submitRequest: string;
  readonly statusDraftSaved: string;
  readonly statusSubmitted: string;
  /** The door after a successful save — the company workspace. */
  readonly goToWorkspace: string;
  /** Shown when the first-run education preset could not be recorded. */
  readonly capabilityNotDeclared: string;
  readonly statusNeedsMigration: string;
  readonly statusInvalid: string;
  /** M-P0-2: same creator already has a company with this canonical name. */
  readonly statusDuplicateCompany: string;
  readonly statusError: string;
}

const REQUESTER_ROLE_ORDER: readonly CompanyRequesterRole[] = [
  "owner",
  "director",
  "manager",
  "hr",
  "other",
];

export function CompanySetupForm({
  existing,
  labels,
  targetCompanyId,
  presetCompanyType,
  presetCapability,
  firstSetup = false,
}: {
  readonly existing: CompanyRow | null;
  readonly labels: CompanySetupFormLabels;
  /** M-P0-2 explicit save target, posted as the hidden `company_id` field:
   *  "new" = create a NEW company (insert-only), a uuid = edit exactly that
   *  company (server re-verifies ownership), undefined = legacy singleton
   *  behaviour. Editing pages pass `existing.id`; the create entry passes
   *  "new" so a second organization NEVER renames the first. */
  readonly targetCompanyId?: string;
  /** First-run router presets: pre-select the company type (agency intent)
   *  and carry a capability to declare once the company exists (education
   *  intent). Presets never override an EXISTING company's stored type. */
  readonly presetCompanyType?: CompanyType;
  readonly presetCapability?: "training_provider";
  /** The row being edited is an unnamed SHELL from onboarding (first setup):
   *  the first-run preset is the person's actual choice, the shell's stored
   *  default type is not — so the preset wins here and only here. */
  readonly firstSetup?: boolean;
}) {
  const [state, formAction, isPending] = useActionState<
    CompanySetupFormState | null,
    FormData
  >(saveCompanySetupAction, null);

  // Which button was pressed must reach the server action. In React 19 the
  // submitter button's name/value is NOT carried into a function `formAction`,
  // so we drive the intent through a hidden field set on click instead.
  const intentRef = useRef<HTMLInputElement>(null);
  const setIntent = (v: "draft" | "submit") => {
    if (intentRef.current) intentRef.current.value = v;
  };
  // The company type the person just saved — read from the submitted form
  // (onSubmit runs before the action), so the success state can name the
  // right first door: a staffing agency's Needs door opens on its OFFER, so
  // it is not told to "describe a need".
  const [submittedType, setSubmittedType] = useState<string | null>(null);
  const savedType = submittedType || existing?.companyType || presetCompanyType || null;
  // The first door after setup (activation audit 2026-10-26 §2, fix #3): for a
  // company that hires, describing its first need; the workspace stays one
  // tap away. An agency or an education institution keeps the workspace as
  // its door — their first step is clients / learners, not a need.
  const needFirst = savedType !== "staffing_agency" && presetCapability !== "training_provider";
  // An institution whose capability really landed goes straight to its
  // education home (programmes, groups, learners) — the page it registered
  // for — instead of the generic workspace where it had to find that door.
  // Only on a confirmed declaration: the education page redirects away
  // without the capability.
  const educationHome =
    presetCapability === "training_provider" && state?.ok === true && state.capabilityDeclared === true;

  // UX gaps 2026-11-18, E-2: a first setup asks for what is needed (name, type,
  // country); everything optional waits in one closed group. Editing an
  // existing company keeps every field open.
  const collapseOptional = existing === null || firstSetup;
  // The page shows the existing company's status card only for a company
  // that is set up (`company && !firstSetup`); everywhere else the form is
  // where the person reads what creating a company means.
  const showCreateFrame = existing === null || firstSetup;
  // E-3: after a save, the result and its next door come into view; the door
  // is then the one primary action and Save steps back to secondary.
  const resultRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!state) return;
    const reduce =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    resultRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, [state]);

  // Verified companies have LOCKED legal-registry fields (legal name,
  // country, registration code, address): rendered read-only so a normal
  // user can't overwrite verified data. Contacts / website / type / role
  // stay editable. The server (saveCompanySetup) enforces this too.
  const legalLocked = existing?.verificationStatus === "verified";
  // A locked legal field keeps the shared field and only dims itself; the
  // state variants win over the primitive's base colours.
  const lockedInputCls =
    "max-sm:min-h-11 max-sm:text-base read-only:cursor-not-allowed read-only:bg-ink-800 read-only:text-text-muted disabled:cursor-not-allowed disabled:bg-ink-800 disabled:text-text-muted";

  const banner: { tone: "success" | "warning"; text: string } | null = (() => {
    if (!state) return null;
    if (state.ok) {
      return {
        tone: "success",
        text: state.submitted ? labels.statusSubmitted : labels.statusDraftSaved,
      };
    }
    switch (state.code) {
      case "needs_migration":
        return { tone: "warning", text: labels.statusNeedsMigration };
      case "invalid":
        return { tone: "warning", text: state.message ?? labels.statusInvalid };
      case "invalid_country":
        return { tone: "warning", text: labels.statusInvalidCountry };
      case "duplicate_company":
        return { tone: "warning", text: labels.statusDuplicateCompany };
      default:
        // Always the calm localized text — raw technical messages never
        // reach this banner (owner smoke: organizations_country_fkey).
        return { tone: "warning", text: labels.statusError };
    }
  })();

  const optionalFields = (
    <>
      <label id={companySetupFieldId("registration_code")} className="scroll-mt-20 flex flex-col gap-1 text-xs">
        <span className="text-text-secondary">
          {labels.registrationCode} <span className="text-text-muted">({labels.registrationCodeOptional})</span>
        </span>
        <Input
          type="text"
          name="registration_code"
          maxLength={100}
          defaultValue={existing?.registrationCode ?? ""}
          readOnly={legalLocked}
          aria-readonly={legalLocked}
          className={lockedInputCls}
          data-testid="company-setup-registration-code"
        />
      </label>

      <label id={companySetupFieldId("address")} className="scroll-mt-20 flex flex-col gap-1 text-xs">
        <span className="text-text-secondary">{labels.address}</span>
        <Input
          type="text"
          name="address"
          maxLength={300}
          defaultValue={existing?.address ?? ""}
          placeholder={labels.addressPlaceholder}
          readOnly={legalLocked}
          aria-readonly={legalLocked}
          className={lockedInputCls}
          data-testid="company-setup-address"
        />
      </label>

      <label id={companySetupFieldId("website")} className="scroll-mt-20 flex flex-col gap-1 text-xs">
        <span className="text-text-secondary">{labels.website}</span>
        <Input
          type="text"
          name="website"
          maxLength={200}
          defaultValue={existing?.website ?? ""}
          placeholder={labels.websitePlaceholder}
          className="max-sm:min-h-11 max-sm:text-base"
          data-testid="company-setup-website"
        />
      </label>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label id={companySetupFieldId("contact_email")} className="scroll-mt-20 flex flex-col gap-1 text-xs">
          <span className="text-text-secondary">{labels.contactEmail}</span>
          <Input
            type="email"
            name="contact_email"
            maxLength={200}
            defaultValue={existing?.contactEmail ?? ""}
            className="max-sm:min-h-11 max-sm:text-base"
            data-testid="company-setup-contact-email"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-text-secondary">{labels.contactPhone}</span>
          <Input
            type="text"
            name="contact_phone"
            maxLength={50}
            defaultValue={existing?.contactPhone ?? ""}
            className="max-sm:min-h-11 max-sm:text-base"
            data-testid="company-setup-contact-phone"
          />
        </label>
      </div>

      <fieldset id={companySetupFieldId("requester_role")} className="scroll-mt-20 flex flex-col gap-1.5 text-xs">
        <legend className="text-text-secondary">{labels.requesterRole}</legend>
        <OptionCards
          name="requester_role"
          ariaLabel={labels.requesterRole}
          defaultValue={existing?.requesterRole ?? "owner"}
          columns={3}
          testId="company-setup-requester-role"
          options={REQUESTER_ROLE_ORDER.map((role) => ({
            value: role,
            label: labels.requesterRoleOptions[role],
          }))}
        />
      </fieldset>
    </>
  );

  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        const type = new FormData(e.currentTarget).get("company_type");
        setSubmittedType(typeof type === "string" && type !== "" ? type : null);
      }}
      className="flex flex-col gap-4"
      data-testid="company-setup-form"
    >
      <input type="hidden" name="intent" ref={intentRef} defaultValue="draft" />
      {presetCapability ? (
        <input type="hidden" name="capability" value={presetCapability} readOnly />
      ) : null}
      {targetCompanyId !== undefined ? (
        <input type="hidden" name="company_id" value={targetCompanyId} readOnly />
      ) : null}
      <header className="flex flex-col gap-1">
        <h2 className="font-display text-lg font-semibold text-text-primary">
          {labels.title}
        </h2>
      </header>

      {/* Honest verification notice — full company use requires human
          verification that does not happen automatically. On the CREATE form
          and on the FIRST setup of the shell row sign-up makes (no status card
          is shown then): only an existing company's card above already
          states its status and what it means
          (company-start-verification-explainer), so only its edit form said
          it a second time (decision 0032, 2026-11-24; R2 review on #3786). */}
      {showCreateFrame ? (
        <p
          className="rounded-md border border-state-warning/40 bg-state-warning/5 px-3 py-2 text-xs leading-relaxed text-text-secondary"
          data-testid="company-setup-verification-notice"
        >
          {labels.verificationNotice}
        </p>
      ) : null}

      {legalLocked ? (
        <p
          className="rounded-md border border-state-success/40 bg-state-success/5 px-3 py-2 text-xs leading-relaxed text-text-secondary"
          data-testid="company-setup-legal-locked-notice"
        >
          {labels.legalLockedNotice}
        </p>
      ) : null}

      <label id={companySetupFieldId("legal_name")} className="scroll-mt-20 flex flex-col gap-1 text-xs">
        <span className="text-text-secondary">{labels.legalName}</span>
        <Input
          type="text"
          name="legal_name"
          required
          minLength={2}
          maxLength={200}
          defaultValue={existing?.legalName ?? ""}
          placeholder={labels.legalNamePlaceholder}
          readOnly={legalLocked}
          aria-readonly={legalLocked}
          className={lockedInputCls}
          data-testid="company-setup-legal-name"
        />
        <span className="text-meta text-text-muted">{labels.legalNameHelp}</span>
      </label>

      {/* One canonical company profile. The field is the org's PRIMARY ACTIVITY,
          not a permanent identity — copy says plainly it does not lock the org in,
          and the per-project role is chosen later on each need. Agency stays a
          companyType ('staffing_agency'), never a separate root role/mode.
          Radio cards replace the clumsy mobile <select> (one-tap, no native modal). */}
      <fieldset id={companySetupFieldId("company_type")} className="scroll-mt-20 flex flex-col gap-1.5 text-xs">
        <legend className="text-text-secondary">{labels.companyType}</legend>
        <OptionCards
          name="company_type"
          ariaLabel={labels.companyType}
          defaultValue={
            (firstSetup
              ? (presetCompanyType ?? existing?.companyType)
              : (existing?.companyType ?? presetCompanyType)) ?? "other"
          }
          testId="company-setup-company-type"
          options={COMPANY_TYPES.map((type) => ({
            value: type,
            label: labels.companyTypeOptions[type],
          }))}
        />
      </fieldset>

      {/* Country is a SELECT over the seeded countries — free text here used
          to crash with a raw FK error (owner smoke). NO silent default (PR-G):
          with no saved country the select shows a placeholder and the user
          must actively choose; an unchosen country posts as empty and the
          server stores NULL (honest absence), never Lithuania. */}
      <label id={companySetupFieldId("country")} className="scroll-mt-20 flex flex-col gap-1 text-xs">
        <span className="text-text-secondary">{labels.country}</span>
        <Select
          name="country"
          defaultValue={existing?.country ?? ""}
          disabled={legalLocked}
          aria-disabled={legalLocked}
          className={lockedInputCls}
          data-testid="company-setup-country"
        >
          <option value="" disabled>
            {labels.countryPlaceholder}
          </option>
          {labels.countryList.map((o) => (
            <option key={o.value} value={o.value}>
              {labels.countryOptions[o.value] ?? o.label}
            </option>
          ))}
        </Select>
      </label>

      {/* The optional fields stay inside the form either way: a closed
          <details> still submits its controls. */}
      {collapseOptional ? <DetailsHashOpener targetId={COMPANY_SETUP_OPTIONAL_ID} /> : null}
      {collapseOptional ? (
        <details id={COMPANY_SETUP_OPTIONAL_ID} className="group flex flex-col gap-4" data-testid="company-setup-optional">
          <summary className="flex min-h-11 cursor-pointer select-none items-center text-sm font-medium text-text-primary marker:text-text-muted">
            {labels.optionalDetails}
          </summary>
          <div className="flex flex-col gap-4 pt-2">
            {optionalFields}
          </div>
        </details>
      ) : (
        optionalFields
      )}

      <div className="flex flex-wrap gap-3">
        {/* AUTOMATIC-FIRST: the primary action saves the company as usable
            now (active_unverified / needs_checks). Requesting a manual review
            is an OPTIONAL secondary action, never required to use the company. */}
        <Button
          type="submit"
          onClick={() => setIntent("draft")}
          disabled={isPending}
          variant={state?.ok ? "secondary" : "primary"}
          size="sm"
          className="min-h-11"
          data-testid="company-setup-save-draft"
        >
          {labels.saveDraft}
        </Button>
        <Button
          type="submit"
          onClick={() => setIntent("submit")}
          disabled={isPending}
          variant="secondary"
          size="sm"
          className="min-h-11"
          data-testid="company-setup-submit-request"
        >
          {labels.submitRequest}
        </Button>
      </div>

      {banner ? (
        <p
          className={
            banner.tone === "success"
              ? "scroll-mt-20 rounded-md border border-state-success bg-state-success/10 px-3 py-2 text-xs text-state-success"
              : "scroll-mt-20 rounded-md border border-state-warning bg-state-warning/10 px-3 py-2 text-xs text-state-warning"
          }
          role="status"
          ref={resultRef}
          data-testid="company-setup-result"
        >
          {banner.text}
        </p>
      ) : null}
      {/* "Company saved" used to be a dead end — the person had to find the
          workspace themselves. Offer the one next door, and say plainly when
          the education preset did not land (the capability card in the
          workspace is where it is declared; nothing is faked).
          A company that hires gets its FIRST NEED as the primary door (the
          shared, tracked need door) with the workspace beside it, secondary
          — one primary action. Agencies and institutions keep the workspace
          as their primary door. */}
      {state?.ok ? (
        <div className="flex flex-col gap-2" data-testid="company-setup-next" data-first-door={needFirst ? "need" : educationHome ? "education" : "workspace"}>
          {state.capabilityDeclared === false ? (
            <p className="text-xs leading-relaxed text-state-warning" role="status">
              {labels.capabilityNotDeclared}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            {needFirst ? (
              <NeedDoorLink
                surface="company_setup"
                testId="company-setup-describe-need"
                className={`${buttonLinkClassName("primary", "sm")} w-fit max-md:w-full`}
              />
            ) : null}
            <Link
              href={educationHome ? "/dashboard/company/education" : "/dashboard/company"}
              className={`${buttonLinkClassName(needFirst ? "secondary" : "primary", "sm")} w-fit max-md:w-full`}
              data-testid="company-setup-go-workspace"
            >
              {labels.goToWorkspace} →
            </Link>
          </div>
        </div>
      ) : null}
    </form>
  );
}
