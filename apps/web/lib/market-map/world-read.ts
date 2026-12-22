import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { readOpenDemandForWorkersOnce } from "@/lib/demand/canonical-demand";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { requireEmployerCompany } from "@/lib/company/employer-company-context";
import {
  DEMAND_KIND_OR_FILTER,
  NON_EMPLOYER_DEMAND_KIND_OR_FILTER,
  isDemandKind,
} from "@/lib/demand/market-direction";
import {
  dedupeCanonicalDemand,
  placeableDemand,
  toCanonicalDemand,
  type CanonicalDemand,
} from "@/lib/demand/canonical-demand-model";
import { opportunityBoardHref } from "@/lib/home/opportunity-focus";
import { COUNTRY_CENTROID, listKnownCities } from "@/lib/location/city-coordinates";
import { readOwnExperienceRelationships } from "@/lib/journal/professional-experience-read";
import { rowWorkspaceOf } from "@/lib/navigation/workspace-href";
import { listWorkerProjectsResult } from "@/lib/projects/worker-project-access";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { getOwnMarketSignals } from "./signals";
import { ownNeedHref } from "./demand-locations";
import { buildPersonPresenceLayer } from "./spatial-entities";
import {
  WORLD_ROW_LIMIT,
  buildWorldLayerView,
  countriesForBounds,
  placeWorldRow,
  type PlaceablePoint,
  type WorldLayer,
  type WorldNote,
  type WorldObject,
  type WorldRequest,
  type WorldViewResult,
} from "./world-model";
import {
  UNDATED_PERIOD,
  assignmentPeriod,
  demandPeriod,
  projectPeriod,
  worldPeriod,
  type WorldPeriod,
} from "./world-time";

/**
 * WORLD — the bounded read (P8 discovery subset, stage H2).
 *
 * ONE request = ONE layer for ONE viewport. The viewport is turned into the
 * set of countries that can produce a point inside it (`countriesForBounds`
 * over the known-city table + centroids) and every DB leg filters
 * `country in (...)` on the EXISTING column and stops at `WORLD_ROW_LIMIT`.
 * No new RPC, no new table, no migration; RLS is the authorization on every
 * leg exactly as on the surfaces these rows already appear on.
 *
 * THE QUERY SHAPES (evidence for the PR, kept next to the code):
 *
 *   demand  · rpc list_open_demand_for_workers()            — the existing
 *             gated privileged RPC, LIMIT 100 inside the function, worker
 *             caller only; it takes NO viewport, so its rows are filtered on
 *             `country` here (note `worker_demand_filtered_after_read`; the
 *             bbox RPC is the contract's §9 gap, not this slice).
 *           · customer_requests  select id, role_or_work_type, country,
 *             team_size, location, created_at, the stated time of the need
 *             where status = 'submitted' and country in ($countries)
 *             and kind in the DEMAND allow-list (market-direction.ts; the
 *             narrower non-employer set when the Stage-A gate does not resolve
 *             an employer workspace)
 *             order by created_at desc limit WORLD_ROW_LIMIT + 1
 *             — RLS `profile_id = auth.uid()` → index
 *             customer_requests_profile_idx (profile_id, created_at desc)
 *             bounds the scan to the caller's rows in creation order.
 *   projects· projects select id, title, country, city, status,
 *             organization_id, start_date, end_date
 *             where country in ($countries)
 *             order by created_at desc limit WORLD_ROW_LIMIT + 1
 *             — RLS owns_company / active relationship / admin; tenant-bounded.
 *   supply  · getOwnMarketSignals() — the six existing own-row reads, then
 *             buildPersonPresenceLayer (§20: n<3 dropped, n<5 withheld).
 *
 *   work    · the viewer's OWN history (`readOwnExperienceRelationships`) and
 *             own assignments (`listWorkerProjectsResult`), the same reads the
 *             profile and the project list use; a project's place and dates
 *             come from the bounded projects leg above, and for an assignment
 *             whose project has no known place from the assignment read's own
 *             project row — one phase rule for placed and unplaced alike.
 *
 * TIME. Each row carries the dates it states; `world-time.ts` decides past, now
 * or planned against the viewer's own day. The filter runs on the bounded rows,
 * so what has no dates is counted instead of vanishing in a predicate. Only a
 * live project is work in progress (`projectPeriod`); an assignment's instants
 * are read as days in the viewer's zone, the basis "today" is in.
 *
 * WHY NOT `loadCanonicalDemand()` ITSELF. Its zero-argument signature is pinned
 * by `lib/guards/canonical-demand-truth.test.ts` and the worker RPC takes no
 * parameters, so a viewport cannot be threaded through it without weakening a
 * guard. This read runs the SAME two legs under the SAME authorization and
 * pushes every row through the SAME pure model (`toCanonicalDemand` →
 * `dedupeCanonicalDemand` → `placeableDemand`); only the predicate differs.
 * One demand truth, two predicates — never two normalisations.
 *
 * HONEST BY CONSTRUCTION. A failed leg is `error`, never an empty map. A row
 * whose place is unknown is folded onto its country centroid as DERIVED, one
 * whose country is unknown is COUNTED as unplaced. A people bucket under five
 * is COUNTED as withheld. A leg that hit its limit says `truncated`, and the
 * client prints "counts are a lower bound". Nothing is defaulted into a number.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

interface LayerRead {
  readonly objects: WorldObject[];
  /** The periods of the rows without a known place, so they count in their time. */
  readonly unplaced: WorldPeriod[];
  readonly withheld: number;
  readonly truncated: boolean;
  readonly notes: WorldNote[];
  readonly error: string | null;
}

function emptyRead(): { objects: WorldObject[]; unplaced: WorldPeriod[]; withheld: number; truncated: boolean; notes: WorldNote[]; error: string | null } {
  return { objects: [], unplaced: [], withheld: 0, truncated: false, notes: [], error: null };
}

/** Every point the controlled geography can place — cities + centroids. */
function placeablePoints(): PlaceablePoint[] {
  const out: PlaceablePoint[] = listKnownCities().map((c) => ({
    country: c.country,
    lat: c.coord.lat,
    lng: c.coord.lng,
  }));
  for (const [country, c] of Object.entries(COUNTRY_CENTROID)) {
    out.push({ country, lat: c.lat, lng: c.lng });
  }
  return out;
}

export async function loadWorldView(request: WorldRequest): Promise<WorldViewResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { kind: "not_authenticated" };

  const countries = countriesForBounds(request.bounds, placeablePoints());
  const { todayIso: today, timeZone } = await viewerWorkToday();

  // Nothing placeable lies in this viewport (open sea, poles): no query at
  // all — the honest answer costs the database nothing.
  if (countries.length === 0) {
    return {
      kind: "ok",
      view: buildWorldLayerView({ ...request, today, countries, objects: [] }),
    };
  }

  const read = await readLayer(supabase, user.id, request.layer, countries, timeZone);
  return {
    kind: "ok",
    view: buildWorldLayerView({
      layer: request.layer,
      bounds: request.bounds,
      zoom: request.zoom,
      time: request.time,
      today,
      countries,
      objects: read.objects,
      unplaced: read.unplaced,
      withheld: read.withheld,
      truncated: read.truncated,
      notes: read.notes,
      error: read.error,
    }),
  };
}

async function readLayer(
  supabase: SupabaseClient,
  userId: string,
  layer: WorldLayer,
  countries: readonly string[],
  timeZone: string | null,
): Promise<LayerRead> {
  switch (layer) {
    case "demand":
      return readDemand(supabase, countries);
    case "projects":
      return readProjects(supabase, countries);
    case "supply":
      return readSupply();
    case "work":
      return readWork(supabase, userId, countries, timeZone);
  }
}

// ── demand ──────────────────────────────────────────────────────────────────

interface WorkerDemandRow {
  readonly id: string | null;
  readonly role_text: string | null;
  readonly country: string | null;
  readonly team_size: number | null;
  readonly location_label: string | null;
  readonly created_at: string | null;
  /** The RPC's own whitelisted projection of the need. */
  readonly structured?: { readonly time?: unknown } | null;
}

interface OwnRequestRow {
  readonly id: string | null;
  readonly role_or_work_type: string | null;
  readonly country: string | null;
  readonly team_size: number | null;
  readonly location: string | null;
  readonly created_at: string | null;
  /** The market DIRECTION of the row. Selected because the map cannot tell an
   *  offer from a need without it — the four columns it draws are identical
   *  for both (`@/lib/demand/market-direction`). */
  readonly kind: string | null;
  readonly organization_id: string | null;
  readonly stated_time: unknown;
}

async function readDemand(
  supabase: SupabaseClient,
  countries: readonly string[],
): Promise<LayerRead> {
  const out = emptyRead();
  const wanted = new Set(countries);
  const rows: CanonicalDemand[] = [];
  // The same need may answer through both legs; a stated date from either is kept.
  const periods = new Map<string, WorldPeriod>();
  const keepPeriod = (key: string, time: unknown) => {
    const p = demandPeriod(time);
    if (p.start || p.end) periods.set(key, p);
  };

  // Leg 1 — worker-visible demand through the EXISTING gated RPC. Absent RPC
  // or non-worker caller → no rows (known states, not errors). It has no
  // viewport parameter, so its ≤100 rows are filtered on country here.
  // The SAME request-scoped read the canonical demand read uses.
  const workerDemand = await readOpenDemandForWorkersOnce(supabase);
  if (!workerDemand.error) {
    out.notes.push("worker_demand_filtered_after_read");
    for (const row of (workerDemand.data ?? []) as WorkerDemandRow[]) {
      const code = row.country?.trim().toUpperCase() ?? "";
      if (!wanted.has(code)) continue;
      const mapped = toCanonicalDemand({
        id: row.id,
        source: "customer_request",
        actionable: true,
        country: row.country,
        cityLabel: row.location_label,
        quantity: row.team_size,
        roleText: row.role_text,
        createdAt: row.created_at,
      });
      if (!mapped) continue;
      rows.push(mapped);
      keepPeriod(mapped.key, row.structured?.time);
    }
  }

  // Leg 2 — the caller's OWN submitted requests, bounded by the viewport's
  // countries and by WORLD_ROW_LIMIT. Same Stage-A workspace gate as the
  // canonical read: no employer workspace → only the non-employer kinds.
  //
  // DIRECTION (SEP-4). The four columns this layer draws — role, country,
  // team size, city — are IDENTICAL for "we need 8 electricians" and "we have
  // 20 welders looking for work". Until 2026-09-07 the employer path applied
  // no `kind` filter at all and mapped every own row with `actionable: true`,
  // so an agency's own supply offer was drawn on the shared market map as a
  // need somebody could act on.
  //
  // The Stage-A gate is UNCHANGED — a caller without an employer workspace
  // still sees the narrower set — but neither path writes its own list of
  // kinds any more. Both filters are derived from the one set in
  // `market-direction.ts`, so a kind added there reaches this layer instead of
  // silently disagreeing with it.
  const employer = await requireEmployerCompany();
  const own = await supabase
    .from("customer_requests")
    .select("id, role_or_work_type, country, team_size, location, created_at, kind, organization_id, stated_time:payload->structured_v2->time")
    .eq("status", "submitted")
    .in("country", [...countries])
    .or(employer.ok ? DEMAND_KIND_OR_FILTER : NON_EMPLOYER_DEMAND_KIND_OR_FILTER)
    .order("created_at", { ascending: false })
    .limit(WORLD_ROW_LIMIT + 1);
  if (own.error) return { ...out, error: "own_demand_read_failed" };

  const ownRows = (own.data ?? []) as unknown as OwnRequestRow[];
  if (ownRows.length > WORLD_ROW_LIMIT) out.truncated = true;
  // The viewer's needs may span organizations: each opens in ITS own.
  const context = employer.ok && ownRows.some((r) => r.organization_id) ? await getWorkspaceContext() : null;
  const needHrefs = new Map<string, string>();
  for (const row of ownRows.slice(0, WORLD_ROW_LIMIT)) {
    // Belt and braces on the direction: the database filtered, and a row that
    // still does not classify as demand is dropped rather than guessed at. An
    // unrecognised kind resolves to "other", never to demand.
    if (!isDemandKind(row.kind)) continue;
    const mapped = toCanonicalDemand({
      id: row.id,
      source: "customer_request",
      actionable: true,
      country: row.country,
      cityLabel: row.location,
      quantity: row.team_size,
      roleText: row.role_or_work_type,
      ownedByViewer: true,
      createdAt: row.created_at,
    });
    if (!mapped) continue;
    rows.push(mapped);
    const workspaces = context?.workspaces ?? [];
    // A workspace list that was not read in full cannot say whose need this is.
    if (context?.membershipsComplete === false && row.organization_id && !rowWorkspaceOf(row.organization_id, workspaces)) {
      return { ...emptyRead(), error: "workspaces_read_incomplete" };
    }
    needHrefs.set(mapped.key, ownNeedHref(mapped.id, row.organization_id, { employer: employer.ok, workspaces }));
    keepPeriod(mapped.key, row.stated_time);
  }

  // Dedup first (one canonical demand = one unit), then place. The weight is
  // demand INTENSITY, not a headcount claim: an unknown team size counts 1 —
  // "at least one need exists here" — the same floor market-result.ts uses,
  // and the list shows the role, never an invented number of people.
  for (const row of placeableDemand(dedupeCanonicalDemand(rows))) {
    const placed = placeWorldRow(row.country, row.cityLabel);
    const period = periods.get(row.key) ?? UNDATED_PERIOD;
    if (!placed) {
      out.unplaced.push(period);
      continue;
    }
    out.objects.push({
      id: row.key,
      layer: "demand",
      label: row.roleText ?? placed.placeLabel,
      placeLabel: placed.placeLabel,
      country: row.country as string,
      lat: placed.lat,
      lng: placed.lng,
      precision: placed.precision,
      provenance: placed.provenance,
      weight: row.quantity ?? 1,
      // The viewer's own need opens where they manage it; any other need came
      // through the worker board, so it opens there.
      href: row.ownedByViewer ? needHrefs.get(row.key) : opportunityBoardHref(row.id),
      period,
    });
  }
  return out;
}

// ── projects ────────────────────────────────────────────────────────────────

interface ProjectRow {
  readonly id: string;
  readonly title: string | null;
  readonly country: string | null;
  readonly city: string | null;
  readonly status: string | null;
  readonly organization_id: string | null;
  readonly start_date: string | null;
  readonly end_date: string | null;
}

async function readProjects(
  supabase: SupabaseClient,
  countries: readonly string[],
): Promise<LayerRead> {
  const out = emptyRead();
  const res = await asAny(supabase)
    .from("projects")
    .select("id, title, country, city, status, organization_id, start_date, end_date")
    .in("country", [...countries])
    .order("created_at", { ascending: false })
    .limit(WORLD_ROW_LIMIT + 1);
  if (res.error) return { ...out, error: "projects_read_failed" };

  const rows = (res.data ?? []) as ProjectRow[];
  if (rows.length > WORLD_ROW_LIMIT) out.truncated = true;
  // The layer spans organizations: each project names ITS organization, never
  // the active one (the project list's rule, `rowWorkspaceOf`).
  const context = rows.some((p) => p.organization_id) ? await getWorkspaceContext() : null;
  for (const p of rows.slice(0, WORLD_ROW_LIMIT)) {
    const placed = placeWorldRow(p.country, p.city);
    const period = projectPeriod(p.start_date, p.end_date, p.status);
    if (!placed) {
      out.unplaced.push(period);
      continue;
    }
    const workspaceId = rowWorkspaceOf(p.organization_id, context?.workspaces ?? []);
    // A workspace list that could not be read in full cannot say whose project
    // this is: no link is made from it, the layer asks to be read again.
    if (p.organization_id && !workspaceId && context?.membershipsComplete === false) {
      return { ...emptyRead(), error: "workspaces_read_incomplete" };
    }
    out.objects.push({
      id: `project:${p.id}`,
      layer: "projects",
      label: p.title?.trim() || placed.placeLabel,
      placeLabel: placed.placeLabel,
      country: (p.country as string).trim().toUpperCase(),
      lat: placed.lat,
      lng: placed.lng,
      precision: placed.precision,
      provenance: placed.provenance,
      weight: 1,
      workspaceId,
      period,
    });
  }
  return out;
}

// ── work (the viewer's own work places, never anyone else's) ────────────────

async function readWork(
  supabase: SupabaseClient,
  userId: string,
  countries: readonly string[],
  timeZone: string | null,
): Promise<LayerRead> {
  const [history, assigned, projects] = await Promise.all([
    readOwnExperienceRelationships(supabase, userId),
    listWorkerProjectsResult(),
    readProjects(supabase, countries),
  ]);
  if (history === null || assigned.status !== "ok") return { ...emptyRead(), error: "own_work_read_failed" };
  if (projects.error) return { ...emptyRead(), error: projects.error };

  const out = emptyRead();
  out.truncated = projects.truncated;
  for (const r of history) {
    // A governing membership, or a manager grant with no dates, is access to a
    // workspace and not a place the person worked (`isCurrentWork`'s rule).
    if (r.source === "membership" || (r.relationship === "manager" && !r.startedAt)) continue;
    const period = worldPeriod(r.startedAt, r.endedAt, !r.current && !r.endedAt);
    const placed = placeWorldRow(r.countryCode, null);
    // No country on the record: counted, never placed at the employer's address.
    if (!placed) {
      out.unplaced.push(period);
      continue;
    }
    out.objects.push({
      id: `work:${r.engagementContextId}`,
      layer: "work",
      label: [r.title, r.organizationName].filter(Boolean).join(" · ") || placed.placeLabel,
      placeLabel: placed.placeLabel,
      country: placed.placeLabel,
      lat: placed.lat,
      lng: placed.lng,
      precision: placed.precision,
      provenance: placed.provenance,
      weight: 1,
      // The person's own work history, where this record stands.
      href: "/cv?tab=experience#cv-work-history",
      period,
    });
  }

  const byId = new Map(projects.objects.map((o) => [o.id, o] as const));
  for (const a of assigned.rows) {
    const assignment = { assignedAt: a.assignedAt || null, endedAt: a.endedAt ?? null, ended: a.assignmentStatus === "ended" };
    const project = byId.get(`project:${a.projectId}`);
    if (project) {
      out.objects.push({ ...project, layer: "work", period: assignmentPeriod(project.period ?? UNDATED_PERIOD, assignment, timeZone) });
    } else if (!placeWorldRow(a.country, a.city)) {
      // No known place: the project's own dates and status still decide the
      // time, exactly as for a placed one. Includes a project the person may no
      // longer open: nothing of it is told, so it is not claimed as running.
      out.unplaced.push(assignmentPeriod(projectPeriod(a.startDate, a.endDate, a.status), assignment, timeZone));
    }
  }
  return out;
}

// ── supply (people, aggregate-only) ─────────────────────────────────────────

async function readSupply(): Promise<LayerRead> {
  const out = emptyRead();
  out.notes.push("aggregate_only");
  const signals = await getOwnMarketSignals();
  if (signals === null) return { ...out, error: "signals_read_failed" };

  for (const bucket of buildPersonPresenceLayer(signals)) {
    // A small-sample bucket carries no count by design (§20). Drawing it
    // would need a number we deliberately do not have — counted as withheld.
    if (bucket.band.kind !== "exact") {
      out.withheld += 1;
      continue;
    }
    const placed = placeWorldRow(bucket.country, bucket.city ?? bucket.region);
    if (!placed) {
      out.unplaced.push(UNDATED_PERIOD);
      continue;
    }
    out.objects.push({
      id: `people:${bucket.areaKey}`,
      layer: "supply",
      label: placed.placeLabel,
      placeLabel: placed.placeLabel,
      country: bucket.country,
      lat: placed.lat,
      lng: placed.lng,
      precision: placed.precision,
      // An aggregate is always derived — a bucket is a count, not a record.
      provenance: "derived",
      weight: bucket.band.count,
    });
  }
  return out;
}
