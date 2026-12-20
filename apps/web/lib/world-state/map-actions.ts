"use server";

import "server-only";

import { getLocale, getTranslations } from "next-intl/server";

import { DEMAND_KIND_OR_FILTER } from "@/lib/demand/market-direction";
import { loadWorkerOpportunityBoard } from "@/lib/marketplace/worker-opportunities";
import { MANAGED_PROJECTS_BUCKET_LIMIT, listManagedProjectsResult } from "@/lib/projects/projects";
import { resolveLocation } from "@/lib/location/city-coordinates";
import type { WorldLayer } from "@/lib/market-map/world-model";
import { demandPeriod, projectPeriod, type WorldPeriod } from "@/lib/market-map/world-time";
import { buildWorkTypeLabelMap } from "@/lib/taxonomy/work-categories";
import { createClient } from "@/lib/supabase/server";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import {
  buildWorkspaceMapView,
  parseWorkspaceMapFocus,
  readInFull,
  type WorkspaceMapHome,
  type WorkspaceMapRow,
  type WorkspaceMapView,
} from "./workspace-map-model";

/**
 * WORKSPACE MAP — the server read (W6).
 *
 * Feeds the map that lives INSIDE the one workspace. Everything comes from
 * the canonical, RLS-scoped use cases that already exist:
 *
 *   - the worker's visible opportunities → `loadWorkerOpportunityBoard`
 *     (the gated board RPC — the SAME rows the chat and the panel show);
 *   - the person's projects             → `listManagedProjectsResult`.
 *
 * Coordinates come from the deterministic city resolver (`resolveLocation`)
 * over each row's REAL country + coarse place label — city precision when the
 * city is known, country centroid (marked approximate) when only the country
 * is. No row is geocoded externally, no worker's private location is read,
 * and a row that cannot be placed is COUNTED as unmapped rather than dropped
 * silently or pinned somewhere invented (§20 privacy + §7 honesty).
 *
 * THE CONVERSATION'S FOCUS (owner order 2026-12-19). `input` is what the
 * conversation asked the map to show (World State `mapState.focus`). It comes
 * from the browser, so it is validated here (`parseWorkspaceMapFocus`), and it
 * only NARROWS the rows the reads above returned: it never reaches a query
 * predicate that could widen one, and the organization scope stays the
 * server's own. Only a time needs a date the reads do not carry: a need's
 * stated dates ride on its board card already, and a project's are read for
 * exactly the projects the list returned, under the same RLS.
 *
 * HELD IN FULL, OR NOT ANSWERED HERE (UNKNOWN ≠ 0). A narrowed count is only
 * as true as the rows under it, so `layers` names a layer only when these
 * reads hold every row the World map page would draw for it:
 *   - projects: both buckets of the project list read, and neither at its
 *     ceiling (`MANAGED_PROJECTS_BUCKET_LIMIT`) — a full bucket may hold more;
 *   - demand: the board answered, and no submitted need is readable to the
 *     viewer outside it (their own, or one shared with them) — the World
 *     map's demand layer reads those too, and this map does not draw them.
 * A layer read in part is still drawn in the map's own view, as before; a
 * focus on it is not applied, and the conversation opens the World map page,
 * which reads per country and says when a count is a lower bound.
 */
export async function loadWorkspaceMap(input: unknown = null): Promise<WorkspaceMapView> {
  const locale = await getLocale();
  const tOpp = await getTranslations("opportunities");
  const workLabels = buildWorkTypeLabelMap(locale);
  const today = input === null ? null : (await viewerWorkToday()).todayIso;
  const focus = parseWorkspaceMapFocus(input, today);
  const wantsDates = focus?.time != null;

  const rows: WorkspaceMapRow[] = [];
  /** The layers held in full — see the header. */
  const layers: WorldLayer[] = [];

  // ── visible opportunities (worker side) ──────────────────────────────────
  try {
    const board = await loadWorkerOpportunityBoard("conversation");
    if (board.kind === "ready" && board.capabilities.boardAvailable) {
      if ((await ownSubmittedNeeds()) === "none") layers.push("demand");
      for (const card of board.opportunities) {
        const need = card.need;
        const resolved = resolveLocation({
          country: need.country,
          region: need.locationLabel ?? null,
        });
        rows.push({
          ref: { type: "job", id: need.id },
          label:
            need.companyName ??
            (need.roleText ? (workLabels[need.roleText] ?? need.roleText) : tOpp("fieldRoleUnknown")),
          country: need.country ? need.country.trim().toUpperCase() : null,
          at: resolved.coord
            ? {
                lat: resolved.coord.lat,
                lng: resolved.coord.lng,
                precision: resolved.precision === "city" ? "city" : "country",
                placeLabel: need.locationLabel ?? need.country ?? "",
              }
            : null,
          ...(wantsDates ? { period: demandPeriod(card.structured?.time) } : {}),
        });
      }
    }
  } catch {
    /* the board being unavailable contributes nothing — never a fake pin */
  }

  // ── the viewer's OWN market anchor (owner audit §9.2) ────────────────────
  // The worker's own stated location (their row, their view — no third
  // party's place is read). It anchors the map to THEIR market: without it a
  // Lithuanian worker whose only located opportunity sat in the Netherlands
  // opened a map of the Netherlands.
  let home = null as WorkspaceMapHome | null;
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      const { data: worker } = await supabase
        .from("workers")
        .select("current_location_country")
        .eq("profile_id", user.id)
        .maybeSingle();
      const country = (worker as { current_location_country?: string | null } | null)
        ?.current_location_country;
      if (country) {
        const resolved = resolveLocation({ country, region: null });
        if (resolved.coord) {
          home = {
            lat: resolved.coord.lat,
            lng: resolved.coord.lng,
            precision: resolved.precision === "city" ? "city" : "country",
            placeLabel: country,
          };
        }
      }
    }
  } catch {
    /* no anchor — the map still fits the real clusters */
  }

  // ── projects (employer side; empty for a pure worker) ───────────────────
  try {
    const read = await listManagedProjectsResult();
    if (read.status === "ok") {
      // A list that answered in full is the layer, even when it holds none:
      // "none of your projects are here" is then a real answer, not a missing
      // one. The list reads working and finished projects in two buckets.
      const finished = read.rows.filter((p) => p.status === "completed").length;
      if (readInFull([read.rows.length - finished, finished], MANAGED_PROJECTS_BUCKET_LIMIT, read.finishedRead)) {
        layers.push("projects");
      }
      const periods =
        wantsDates && read.rows.length > 0
          ? await readProjectPeriods(read.rows.map((p) => p.id))
          : null;
      for (const p of read.rows) {
        const resolved = resolveLocation({ country: p.country, region: p.city ?? null });
        // A project with no place at all is not "unmapped", it is placeless.
        if (!resolved.coord && !p.city) continue;
        rows.push({
          ref: { type: "project", id: p.id },
          label: p.title ?? p.city ?? "",
          country: p.country ? p.country.trim().toUpperCase() : null,
          at: resolved.coord
            ? {
                lat: resolved.coord.lat,
                lng: resolved.coord.lng,
                precision: resolved.precision === "city" ? "city" : "country",
                placeLabel: p.city ?? "",
              }
            : null,
          ...(periods ? { period: periods.get(p.id) } : {}),
        });
      }
    }
  } catch {
    /* nothing */
  }

  return buildWorkspaceMapView({ rows, home, layers, focus, today });
}

/**
 * Are there submitted needs the viewer can read outside the board? The World
 * map's demand layer draws them beside it (`world-read.ts`, its second leg:
 * the same table and status under the same RLS; here the wider set of demand
 * kinds, so a doubt sends the request to that page); this map does not. One
 * row is enough to know, and a read that fails is not "none".
 */
async function ownSubmittedNeeds(): Promise<"none" | "some" | "unknown"> {
  try {
    const supabase = await createClient();
    const res = await supabase
      .from("customer_requests")
      .select("id")
      .eq("status", "submitted")
      .or(DEMAND_KIND_OR_FILTER)
      .limit(1);
    if (res.error) return "unknown";
    return (res.data ?? []).length > 0 ? "some" : "none";
  } catch {
    return "unknown";
  }
}

/** Ids per request: a list of a hundred keeps the request line short. */
const PROJECT_ID_CHUNK = 100;

interface ProjectDatesRow {
  readonly id: string;
  readonly start_date: string | null;
  readonly end_date: string | null;
  readonly status: string | null;
}

/**
 * The dates of the projects the list already returned — the columns the World
 * map's projects layer reads, under the same RLS. Nothing outside `ids` is
 * asked for. A project whose dates cannot be read has none (`undefined`): it
 * is counted as "time unknown", never placed in a time it may not be in.
 */
async function readProjectPeriods(ids: readonly string[]): Promise<Map<string, WorldPeriod>> {
  const out = new Map<string, WorldPeriod>();
  try {
    const supabase = await createClient();
    for (let i = 0; i < ids.length; i += PROJECT_ID_CHUNK) {
      // Same untyped access as the World map's projects leg (`world-read.ts`).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = await (supabase as any)
        .from("projects")
        .select("id, start_date, end_date, status")
        .in("id", ids.slice(i, i + PROJECT_ID_CHUNK));
      if (res.error) return new Map();
      for (const row of (res.data ?? []) as ProjectDatesRow[]) {
        out.set(row.id, projectPeriod(row.start_date, row.end_date, row.status));
      }
    }
  } catch {
    /* no dates: every project is counted as time unknown */
    return new Map();
  }
  return out;
}
