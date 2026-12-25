import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getPersonBillingConfig } from "@/lib/billing/config";
import { readPersonAddOns } from "@/lib/billing/person-addons";
import type { PersonAddOns } from "@/lib/billing/person-addons-core";
import type { TranslationProvider } from "@/lib/translation/translation-service";
import {
  buildTranslatedCvView,
  cvTranslatableSegments,
  evaluateCvTranslationGate,
  type CvTranslationRefusal,
  type CvTranslationSourceInput,
  type TranslatedCvView,
} from "./cv-translation-core";

/**
 * TRANSLATED CV VIEW — the server read (OI-197). Rules: cv-translation-core.ts.
 *
 * DARK BY DEFAULT. With `BILLING_PERSON_ENABLED` off the gate refuses before
 * any read. With it on, the add-on read follows (the person's own rows, under
 * the person's own RLS), then the opt-in, then the translation.
 *
 * TWO OWNER STEPS STAY OPEN, both honest defaults here:
 *   - OPT-IN RECORD. No storage for a "translate my CV" opt-in exists yet: the
 *     consent registry (lib/privacy/consent-definitions.ts) pins purposes and
 *     their hashed texts in the DB, so a new purpose is a migration plus
 *     owner-approved wording. Until then `NO_OPT_IN_RECORD` answers "not
 *     opted in" and nothing is translated.
 *   - PROVIDER UNDER AN EGRESS GRANT. CV text is personal free text; no
 *     external provider may receive it without an owner egress grant naming a
 *     CV-translation task (lib/ai/runtime/data-egress.ts). The message grant
 *     (`translate_message`) is NOT reused for it. Until then the provider is
 *     `NO_PROVIDER_CONFIGURED` and every segment shows its original.
 *
 * NO WRITES. This module reads the add-on layer and returns a view; it never
 * writes the CV, the profile, skills, journal or any other record
 * (lib/guards/person-cv-translation-never-writes.test.ts).
 */

/** Where the person's explicit CV-translation opt-in is read from. */
export interface CvTranslationOptInStore {
  readonly id: string;
  isOptedIn(profileId: string): Promise<boolean>;
}

/** No opt-in storage exists yet: nobody is opted in. */
export const NO_OPT_IN_RECORD: CvTranslationOptInStore = {
  id: "none",
  async isOptedIn(): Promise<boolean> {
    return false;
  },
};

export type TranslatedCvRead =
  | { readonly ok: true; readonly view: TranslatedCvView }
  | { readonly ok: false; readonly reason: CvTranslationRefusal | "nothing_to_translate" };

export async function readTranslatedCvView(input: {
  /** The SESSION person; the CV must be their own. */
  readonly profileId: string;
  /** The person's own CV, as the CV builder already read it. Never written. */
  readonly cv: CvTranslationSourceInput;
  readonly sourceLanguage: string | null;
  readonly targetLanguage: string;
  /** The person's add-ons when the caller already holds them. */
  readonly addOns?: PersonAddOns;
  readonly optInStore?: CvTranslationOptInStore;
  readonly provider?: TranslationProvider;
  /** Test seam: the person switch (default: BILLING_PERSON_ENABLED). */
  readonly personBillingActive?: boolean;
}): Promise<TranslatedCvRead> {
  const personBillingActive =
    input.personBillingActive ??
    (() => {
      const c = getPersonBillingConfig();
      return c.state === "stripe_test" || c.state === "stripe_live";
    })();
  // Switch off: refuse before any read.
  if (!personBillingActive) return { ok: false, reason: "person_billing_disabled" };

  let grants: PersonAddOns["grants"] = input.addOns?.grants ?? new Set();
  if (!input.addOns) {
    try {
      const { createClient } = await import("@/lib/supabase/server");
      const { createAdminClient } = await import("@/lib/supabase/admin");
      const reader = (await createClient()) as unknown as SupabaseClient;
      grants = (
        await readPersonAddOns(reader, input.profileId, {
          disputeReader: () => createAdminClient() as unknown as SupabaseClient,
        })
      ).grants;
    } catch {
      grants = new Set();
    }
  }

  let optedIn = false;
  try {
    optedIn = await (input.optInStore ?? NO_OPT_IN_RECORD).isOptedIn(input.profileId);
  } catch {
    optedIn = false;
  }

  const gate = evaluateCvTranslationGate({
    personBillingActive,
    grants,
    optedIn,
    sourceLanguage: input.sourceLanguage,
    targetLanguage: input.targetLanguage,
  });
  if (!gate.ok) return gate;

  const segments = cvTranslatableSegments(input.cv);
  if (segments.length === 0) return { ok: false, reason: "nothing_to_translate" };
  const view = await buildTranslatedCvView({
    segments,
    sourceLanguage: input.sourceLanguage,
    targetLanguage: input.targetLanguage,
    provider: input.provider,
  });
  return { ok: true, view };
}
