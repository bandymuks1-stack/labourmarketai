import { EMPLOYER_INTENTS } from "@/lib/marketing/employer-markets";

/** Public form values. The server-side engagement list is pinned equal by test. */
export const PREFILL_ENGAGEMENTS = ["employment", "subcontracting", "agency_supply"] as const;
export type PrefillEngagement = (typeof PREFILL_ENGAGEMENTS)[number];
export const COMPANY_NEED_RETURN_MAX_CHARS = 1000;

/** The two bounded selections shared by the public form and its login return. */
export function companyNeedSelection(params: URLSearchParams) {
  const result: { numberOfWorkers?: number; engagement?: PrefillEngagement } = {};
  const workers = params.get("number_of_workers")?.trim();
  // Match the existing public form and companyNeedSchema, including worker-search requests.
  if (workers && /^\d{1,6}$/.test(workers)) {
    const count = Number(workers);
    if (count >= 1 && count <= 100_000) result.numberOfWorkers = count;
  }
  const rawEngagement = params.get("engagement")?.trim();
  const engagement = PREFILL_ENGAGEMENTS.find((value) => value === rawEngagement);
  if (engagement) result.engagement = engagement;
  return result;
}

/** The ordinary password-request page's two navigation directions. Only the
 * current locale's public form and bounded selections may travel between them. */
export function companyNeedPasswordLink(
  path: "/auth/forgot-password" | "/auth/login",
  locale: string,
  next: string | null | undefined,
): string {
  const form = `/${locale}/company-need`;
  if (!next || next.length > COMPANY_NEED_RETURN_MAX_CHARS || next.includes("#") ||
      (next !== form && !next.startsWith(`${form}?`))) return path;
  const params = new URLSearchParams(next.slice(form.length));
  const { numberOfWorkers, engagement } = companyNeedSelection(params);
  const safe = new URLSearchParams();
  if (numberOfWorkers) safe.set("number_of_workers", String(numberOfWorkers));
  if (engagement) safe.set("engagement", engagement);
  const source = params.get("from");
  if (source && Object.keys(EMPLOYER_INTENTS).some((intent) => source === `companies_need_${intent}`)) {
    safe.set("from", source);
  }
  const destination = safe.size ? `${form}?${safe}` : form;
  return `${path}?next=${encodeURIComponent(destination)}`;
}
