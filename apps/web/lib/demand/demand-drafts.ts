/**
 * Structured-demand draft persistence — now on the CANONICAL intake
 * `customer_requests` (Phase 3 / Slice 3.1 fold). The "express your need/offer"
 * form is the single demand front door; this module keeps its old
 * getDemandDraft / saveDemandDraft API but writes/reads `customer_requests`
 * (status='draft', kind=<draft_type>, payload=<per-type fields>) instead of the
 * retired `pilot_drafts` path. `leads` is a separate pre-auth funnel, not this.
 *
 * Writes go through the `save_demand_draft` SECURITY DEFINER RPC because
 * customer_requests INSERT RLS is admin-only; reads are owner-scoped by RLS
 * (profile_id = auth.uid(), or is_admin() for the admin metrics).
 *
 * Type note: the new columns (kind/payload/original_language) + the RPC are not
 * in the generated `Database` type until `pnpm db:types` runs post-apply — same
 * boundary-cast pattern this file already used for the (now folded) table.
 */
import "server-only";
import { demandsOfWorkspaceFilter } from "@/lib/demand/demand-org-scope";
import { EMPTY_DRAFT_PAYLOAD } from "@/lib/demand/market-direction";
import { demandWrittenLanguage } from "@/lib/demand/demand-written-language";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import { resolveCountryCode } from "@/lib/location/country-model";
import { readStructuredDemandInput, type StructuredDemandV2 } from "@/lib/demand/structured-demand-v2";
import type { EstimateInputs } from "@/lib/estimate/estimate";
import { readEstimateInputs } from "@/lib/estimate/estimate-payload";

export type DraftType =
  | "company_request"
  | "agency_offer"
  | "buyer_request";

/**
 * Org demand spine — Stage A (surface gates, zero migration).
 *
 * The EMPLOYER draft kinds are demand-chain data and must be workspace-gated
 * through the ONE canonical resolver (fail-closed, named reasons, no
 * profile-only fallback). `buyer_request` is deliberately NOT in this set: the
 * buyer spine is the customer identity (a person OR a company action, keyed to
 * the self-owned `customers` row) — an employer workspace gate here would
 * fail-closed every person-buyer in their personal space, which is a different
 * actor, not an employer surface.
 */
const EMPLOYER_DRAFT_TYPES: ReadonlySet<DraftType> = new Set([
  "company_request",
  "agency_offer",
]);

export type CompanyRequestPayload = {
  title?: string;
  capabilities?: string;
  location?: string;
  timing?: string;
  /**
   * HOW MANY workers the need is for. Stored as the decimal string the rest of
   * this payload uses, because `sanitize` accepts strings only.
   *
   * It was missing entirely until an employer reported that their request "did
   * not save": the submit leg persists `team_size`, but the DRAFT leg silently
   * dropped the count — so ticking "Išsaugoti kaip juodraštį" lost the single
   * number the request is about while the UI reported success.
   */
  teamSize?: string;
  /**
   * The DECLARED opportunity type (`structured_v2.opportunity_type` vocabulary:
   * employment / internship / apprenticeship / …). Kept on the draft so "save
   * as draft" no longer discards what the employer picked; re-validated on
   * prefill against the closed set, never inferred.
   */
  opportunityType?: string;
  /**
   * The COUNTRY the employer picked on the criteria step (ISO-3166 alpha-2).
   * Until 2026-09-22 "save as draft" discarded it — the same silent-loss class
   * as `teamSize` / `opportunityType` — and the prefill reads the draft's
   * `customer_requests.country` COLUMN, so a company in Vietnam continued its
   * draft with no country at all. Kept here AND stamped onto the column by
   * `saveDemandDraft` (owner-scoped UPDATE, ISO-validated, never a guess).
   */
  country?: string;
  /** Organisation's role ON THIS need — situational, not a permanent identity. */
  projectRole?:
    | "client"
    | "general_contractor"
    | "contractor"
    | "subcontractor"
    | "labour_supplier"
    | "service_provider"
    | "other"
    | "";
  accommodation?: string;
  languages?: string;
  notes?: string;
  /** The rest of what the need wizard asks, under the keys the submitted
   *  request uses, so one prefill reads both. */
  skills?: string;
  workType?: string;
  transport?: string;
  required_tools?: string[];
  structured_v2?: StructuredDemandV2;
  /** The estimate as typed so far; it may be unfinished, so it has no result. */
  estimate?: EstimateInputs;
};

export type AgencyOfferPayload = {
  candidateRoles?: string;
  skillAreas?: string;
  countries?: string;
  languages?: string;
  availability?: string;
  documentation?: string;
  notes?: string;
};

export type BuyerRequestPayload = {
  serviceType?: string;
  location?: string;
  timing?: string;
  budget?: string;
  notes?: string;
};

export type DemandDraftPayload =
  | CompanyRequestPayload
  | AgencyOfferPayload
  | BuyerRequestPayload;

export type BuyerDraftView = {
  viewerId: string;
  draftId: string | null;
  updatedAt: string | null;
};

export type DemandDraftRow = {
  id: string;
  profile_id: string;
  draft_type: DraftType;
  payload: DemandDraftPayload;
  visibility: "closed";
  created_at: string;
  updated_at: string;
};

const MAX_FIELD_LEN = 1000;
const MAX_NOTES_LEN = 4000;
/** The long texts, notes included: as long as the submitted request keeps them. */
const LONG_KEYS: ReadonlySet<string> = new Set(["notes", "capabilities", "skills"]);

// Keys allowed PER draft type. Anything else gets dropped before the
// row is written. Typed as `ReadonlySet<string>` (not
// `ReadonlySet<keyof DemandDraftPayload>`) because the union of payload
// types narrows to only the shared keys — defeating the per-type
// whitelist intent. The allowed-keys check still uses Set.has() so the
// behavior is identical; only the type position is broader.
const ALLOWED_KEYS: Record<DraftType, ReadonlySet<string>> = {
  company_request: new Set<string>([
    "title",
    "capabilities",
    "location",
    "timing",
    "teamSize",
    "projectRole",
    "opportunityType",
    "country",
    "accommodation",
    "languages",
    "notes",
    "skills",
    "workType",
    "transport",
  ]),
  agency_offer: new Set<string>([
    "candidateRoles",
    "skillAreas",
    "countries",
    "languages",
    "availability",
    "documentation",
    "notes",
  ]),
  buyer_request: new Set<string>([
    "serviceType",
    "location",
    "timing",
    "budget",
    "notes",
  ]),
};

// customer_requests is in the generated types, but the new demand columns
// (kind / payload / original_language) + the save_demand_draft RPC are not until
// `pnpm db:types` runs post-apply. Cast at the boundary; this file is the only
// place that needs the escape hatch.
type DemandClient = {
  from: (name: string) => ReturnType<SupabaseClient["from"]>;
  rpc: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;
};
function cr(supabase: SupabaseClient) {
  return (supabase as unknown as DemandClient).from("customer_requests");
}
function rowToDraft(r: unknown): DemandDraftRow | null {
  if (r === null || typeof r !== "object") return null;
  const row = r as Record<string, unknown>;
  return {
    id: row.id as string,
    profile_id: row.profile_id as string,
    draft_type: row.kind as DraftType,
    payload: (row.payload ?? {}) as DemandDraftPayload,
    visibility: "closed",
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  };
}

/** The company draft's values that are not one line of text. The prefill checks
 *  the tools against its closed set, like every other choice a draft holds.
 *  Throws when the details cannot be stored: a draft is never "saved" without
 *  them. */
function structuredDraftValues(
  raw: CompanyRequestPayload,
): Pick<CompanyRequestPayload, "required_tools" | "structured_v2" | "estimate"> {
  const tools = Array.isArray(raw.required_tools)
    ? [...new Set(raw.required_tools)].filter((s) => typeof s === "string" && /^[a-z-]{1,60}$/.test(s)).sort().slice(0, 50)
    : [];
  const details = readStructuredDemandInput(raw.structured_v2);
  if (details === "refused") throw new Error("the structured details cannot be stored");
  const estimate = readEstimateInputs(raw.estimate);
  return {
    ...(tools.length > 0 ? { required_tools: tools } : {}),
    ...(details ? { structured_v2: details } : {}),
    ...(estimate ? { estimate } : {}),
  };
}

/**
 * Drop everything that is not an allowed, non-empty string field of this draft
 * type, or one of the company draft's structured values. Exported for tests:
 * the allowlist is a silent data-loss surface — a field the form collects but
 * this set omits is discarded while the UI still reports "Išsaugota.", which is
 * exactly how the draft leg lost an employer's worker count. Pure; no IO.
 */
export function sanitizeDemandDraftPayload<T extends DemandDraftPayload>(
  type: DraftType,
  raw: unknown,
): T {
  if (raw === null || typeof raw !== "object") return {} as T;
  const out: Record<string, unknown> = {};
  const allowed = ALLOWED_KEYS[type];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowed.has(key)) continue;
    if (typeof value !== "string") continue;
    const cap = LONG_KEYS.has(key) ? MAX_NOTES_LEN : MAX_FIELD_LEN;
    const trimmed = value.trim().slice(0, cap);
    if (trimmed.length === 0) continue;
    out[key] = trimmed;
  }
  if (type === "company_request") Object.assign(out, structuredDraftValues(raw));
  return out as T;
}

/** Read the signed-in user's structured-demand draft of the given type, or
 *  null. Backed by customer_requests (status='draft', kind=type). */
export async function getDemandDraft(
  type: DraftType,
): Promise<DemandDraftRow | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  // Stage A workspace gate: an employer draft may only be read while the
  // caller is actually acting for a company (fail-closed; null = the form
  // simply starts empty, no other tenant's / context's draft is echoed).
  let own = cr(supabase)
    .select("id, profile_id, kind, payload, created_at, updated_at")
    .eq("profile_id", user.id)
    .eq("kind", type)
    .eq("status", "draft");
  // The buyer's private notes use the unscoped draft for every operation.
  // Never prefill them from an organization row, even for its manager.
  if (type === "buyer_request") own = own.is("organization_id", null);
  if (EMPLOYER_DRAFT_TYPES.has(type)) {
    const employer = await requireEmployerCompany();
    if (!employer.ok) return null;
    own = own.or(demandsOfWorkspaceFilter(user.id, employer.organizationId));
  }

  // The organization's own draft before one that has no organization yet.
  const { data, error } = await own.order("organization_id").limit(1).maybeSingle();

  if (error) {
    console.error("[demand-draft] get failed:", error.message);
    return null;
  }
  return rowToDraft(data);
}

/** The person's open draft of this kind belongs to another organization. */
export class DraftOfOtherOrganizationError extends Error {
  constructor() {
    super("the open draft belongs to another organization");
    this.name = "DraftOfOtherOrganizationError";
  }
}

/** The person's open drafts of this kind that they may see, wherever they
 *  belong. */
async function visibleDrafts(
  supabase: SupabaseClient,
  userId: string,
  kind: DraftType,
): Promise<{ id: string; organization_id: string | null }[]> {
  const { data, error } = await cr(supabase)
    .select("id, organization_id")
    .eq("profile_id", userId)
    .eq("kind", kind)
    .eq("status", "draft");
  if (error) throw new Error(`save failed: ${error.message}`);
  return (data ?? []) as { id: string; organization_id: string | null }[];
}

/**
 * An empty draft of this kind for the save RPC to fill; its id, or null when
 * the person already has an open one. Asked when none is visible here.
 *
 * Since 20261222170000 the database keeps one draft per person, kind AND
 * organization, so a draft of another organization no longer collides. Before
 * it there was one per person and kind, and the save RPC wrote into it whatever
 * its organization; a database rolled back to that is still asked first, because
 * the draft may belong to an organization the person has left: row security
 * hides it from every read, but its managers read it, rates and margin
 * included. Only the unique index tells: a row WITHOUT a kind never collides,
 * and giving it the kind does, before anything of the need is sent and without
 * touching the other draft.
 *
 * A row that got no kind stays an empty draft (EMPTY_DRAFT_PAYLOAD) and is the
 * one asked with next time: at most one per person, and no list shows it.
 */
export async function openEmptyDraft(
  supabase: SupabaseClient,
  userId: string,
  kind: DraftType,
): Promise<string | null> {
  const { data: kept, error: keptError } = await cr(supabase)
    .select("id")
    .eq("profile_id", userId)
    .eq("status", "draft")
    .is("kind", null)
    .contains("payload", EMPTY_DRAFT_PAYLOAD)
    .limit(1)
    .maybeSingle();
  if (keptError) throw new Error(`save failed: ${keptError.message}`);
  let id = (kept as { id: string } | null)?.id ?? null;
  if (id === null) {
    const { data, error } = await (supabase as unknown as DemandClient).rpc("save_customer_request", {
      p_request_id: null,
      p_title: "—",
    });
    if (error || typeof data !== "string") throw new Error(`save failed: ${error?.message ?? "no draft"}`);
    id = data;
  }
  const { data: taken, error: refused } = await cr(supabase)
    .update({ kind, customer_id: null, payload: {} })
    .eq("id", id)
    .eq("profile_id", userId)
    .eq("status", "draft")
    .is("kind", null)
    .select("id")
    .maybeSingle();
  if (taken) return id;
  // No error and no row: another save of this person took the same row, and it
  // is that save's now.
  if (!refused) return null;
  await emptyDraftAgain(supabase, userId, id);
  if (refused.code === "23505") return null;
  throw new Error(`save failed: ${refused.message}`);
}

/** Puts a draft no need was written into back among the empty ones. A row the
 *  save did reach is stamped with its organization, or has a need: it stays. */
export async function emptyDraftAgain(supabase: SupabaseClient, userId: string, id: string): Promise<void> {
  const { error } = await cr(supabase)
    .update({ kind: null, customer_id: null, payload: EMPTY_DRAFT_PAYLOAD })
    .eq("id", id)
    .eq("profile_id", userId)
    .eq("status", "draft")
    .is("organization_id", null)
    .eq("payload", "{}");
  if (error) console.error("[demand-draft] empty draft not kept:", error.message);
}

/** Upsert the user's structured-demand draft of the given type onto the
 *  canonical intake via the owner-scoped save_demand_draft_v2 RPC (one draft
 *  per profile, kind and organization, enforced by a partial unique index). */
export async function saveDemandDraft(
  type: DraftType,
  rawPayload: unknown,
  displayedBuyer?: BuyerDraftView,
): Promise<DemandDraftRow> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  // The buyer form may still be open in a tab from an earlier sign-in.
  // This is a stale-form check only. Never use a client value to select a row.
  if (type === "buyer_request") {
    if (displayedBuyer?.viewerId !== user.id) throw new Error("Buyer changed");
    if ((displayedBuyer.draftId === null) !== (displayedBuyer.updatedAt === null)) throw new Error("Draft changed");
  }

  // Stage A workspace gate (same fail-closed contract as the submit path in
  // lib/demand/demand-request.ts): an employer draft written from the personal
  // space / an unbound organization would produce a row nothing can later
  // attribute — refused with the module's established failure shape (throw).
  let organizationId: string | null = null;
  if (EMPLOYER_DRAFT_TYPES.has(type)) {
    const employer = await requireEmployerCompany();
    if (!employer.ok) {
      throw new Error(`no company context: ${employer.reason}`);
    }
    organizationId = employer.organizationId;
  }

  const payload = sanitizeDemandDraftPayload(type, rawPayload);
  const title =
    typeof (payload as { title?: unknown }).title === "string"
      ? ((payload as { title?: string }).title ?? null)
      : null;

  // The RPC may write only into a draft of this workspace: see openEmptyDraft.
  let opened: string | null = null;
  if (organizationId !== null) {
    const isHere = (d: { organization_id: string | null }) =>
      d.organization_id === null || d.organization_id === organizationId;
    const open = await visibleDrafts(supabase, user.id, type);
    if (!open.some(isHere)) {
      opened = await openEmptyDraft(supabase, user.id, type);
      // Two first saves at once: the other one's draft is here by now.
      if (opened === null && !(await visibleDrafts(supabase, user.id, type)).some(isHere)) {
        throw new DraftOfOtherOrganizationError();
      }
    }
  }

  // M-P0-6: prefer the v2 RPC (validated-workspace organization stamping;
  // server re-verifies live membership). Falls back honestly to v1
  // (unstamped) while the owner-gated migration is unapplied.
  const draftArgs = {
    p_kind: type,
    p_title: title,
    p_payload: payload,
    p_original_language: await demandWrittenLanguage(),
  };
  let { data, error } = await (supabase as unknown as DemandClient).rpc(
    "save_demand_draft_v2",
    {
      ...draftArgs,
      p_organization_id: organizationId,
      // Preserve the timestamp as received, including sub-millisecond digits.
      ...(type === "buyer_request" && displayedBuyer ? {
        p_buyer_view: { id: displayedBuyer.draftId, updatedAt: displayedBuyer.updatedAt },
      } : {}),
    },
  );
  // A stale schema cache cannot turn a conditional buyer save into a blind upsert.
  if (type !== "buyer_request" && error && ["42883", "PGRST202"].includes(error.code ?? "")) {
    ({ data, error } = await (supabase as unknown as DemandClient).rpc(
      "save_demand_draft",
      draftArgs,
    ));
  }

  if (error) {
    console.error("[demand-draft] save failed:", error.message);
    if (opened) await emptyDraftAgain(supabase, user.id, opened);
    throw new Error(`save failed: ${error.message}`);
  }

  // The save took this organization's own draft, opened meanwhile by another
  // save: the row opened for this one stayed empty.
  if (opened && data !== opened) await emptyDraftAgain(supabase, user.id, opened);

  // Global-access rule (2026-09-22): the draft's country lives on the SAME
  // column the submit path stamps and the prefill reads
  // (`customer_requests.country`), not only inside the payload — an
  // owner-scoped UPDATE under the existing RLS (profile_id = auth.uid()), the
  // identical pattern `submitDemandRequestCore` uses. Only a resolvable ISO
  // code is written (any of the 249 countries, never a market-gated subset);
  // an unresolvable value is dropped here rather than stored as junk. A
  // failure of this leg never fails the save — the draft already exists — but
  // it is logged, never swallowed silently.
  const draftId = typeof data === "string" ? data : null;
  const draftCountry =
    type === "company_request"
      ? resolveCountryCode((payload as CompanyRequestPayload).country)
      : null;
  // A cleared country is cleared on the column too, or it comes back.
  if (draftId && type === "company_request") {
    const { error: countryError } = await cr(supabase)
      .update({ country: draftCountry })
      .eq("id", draftId)
      .eq("profile_id", user.id)
      .eq("status", "draft");
    if (countryError) {
      console.error("[demand-draft] country stamp failed:", countryError.message);
    }
  }

  revalidatePath("/", "layout");
  const saved = await getDemandDraft(type);
  if (!saved) throw new Error("save failed: the draft cannot be read back");
  if (type === "buyer_request" && (saved.id !== draftId ||
    (displayedBuyer?.draftId && saved.id !== displayedBuyer.draftId))) throw new Error("Draft changed");
  return saved;
}

/** "Remove" the user's draft of the given type, or only the one with `id` (the
 *  draft a submit just superseded). customer_requests DELETE is admin-only
 *  RLS; an owner closes their own draft (owner UPDATE is allowed), which
 *  honestly takes it out of the draft form. */
export async function deleteDemandDraft(type: DraftType, id?: string, displayedBuyer?: BuyerDraftView): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const buyer = type === "buyer_request";
  if (buyer && displayedBuyer?.viewerId !== user.id) throw new Error("Buyer changed");
  if (buyer && (!id || id !== displayedBuyer?.draftId || !displayedBuyer.updatedAt)) throw new Error("Draft changed");

  // Stage A workspace gate — same rule as the save path above.
  // Only this workspace's draft: another organization's stays as it is.
  let workspace: string | null = null;
  if (EMPLOYER_DRAFT_TYPES.has(type)) {
    const employer = await requireEmployerCompany();
    if (!employer.ok) {
      throw new Error(`no company context: ${employer.reason}`);
    }
    workspace = demandsOfWorkspaceFilter(user.id, employer.organizationId);
  }

  // `discarded` (lifecycle contract): a draft that leaves the form was never
  // in the market, so it is never reopened into it. Without the column
  // (migration unapplied) the close happens exactly as before.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const own = (rows: any) => {
    let q = rows.eq("profile_id", user.id).eq("kind", type).eq("status", "draft");
    if (id !== undefined) q = q.eq("id", id);
    if (buyer) q = q.is("organization_id", null).eq("updated_at", displayedBuyer?.updatedAt);
    return workspace !== null ? q.or(workspace) : q;
  };
  // A stale tab must not interpret zero changed rows as a successful removal.
  // Request only the count, never a representation of a closed row.
  const options = buyer ? { count: "exact" as const } : undefined;
  let { error, count } = await own(cr(supabase).update({ status: "closed", closed_outcome: "discarded" }, options));
  if (error && (error.code === "42703" || error.code === "PGRST204")) {
    // Older schemas lack closed_outcome. Keep the buyer's revision and exact
    // count even here, and keep the original close for all other draft kinds.
    const legacy = buyer
      ? cr(supabase).update({ status: "closed" }, { count: "exact" })
      : cr(supabase).update({ status: "closed" });
    ({ error, count } = await own(legacy));
  }

  if (error) {
    console.error("[demand-draft] delete failed:", error.message);
    throw new Error(`delete failed: ${error.message}`);
  }
  if (buyer && count !== 1) throw new Error("Draft changed");
  revalidatePath("/", "layout");
}

/** Admin-only: aggregate draft counts per kind (read-only metrics). Non-admins
 *  get empty counts (RLS scopes the read). */
export async function getDemandDraftCounts(): Promise<
  Record<DraftType, number>
> {
  const supabase = await createClient();
  const { data, error } = await cr(supabase).select("kind").eq("status", "draft");
  const counts: Record<DraftType, number> = {
    company_request: 0,
    agency_offer: 0,
    buyer_request: 0,
  };
  if (error || !data) return counts;
  for (const row of data as { kind: DraftType }[]) {
    if (row.kind in counts) counts[row.kind]++;
  }
  return counts;
}

/** Admin-only: list a profile's structured-demand drafts (per-user inspect). */
export async function listDemandDraftsForProfile(
  profileId: string,
): Promise<DemandDraftRow[]> {
  const supabase = await createClient();
  const { data, error } = await cr(supabase)
    .select("id, profile_id, kind, payload, created_at, updated_at")
    .eq("profile_id", profileId)
    .eq("status", "draft")
    .order("kind");
  if (error) return [];
  return (data ?? [])
    .map(rowToDraft)
    .filter((x): x is DemandDraftRow => x !== null);
}
