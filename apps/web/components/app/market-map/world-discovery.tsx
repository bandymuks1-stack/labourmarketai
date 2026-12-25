"use client";

import { PlacePrecision } from "@/components/app/work-world/primitives";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { CARD_LINK_CLASS } from "@/components/ui/card-link";
import { Select } from "@/components/ui/Select";
import { Link } from "@/lib/i18n/navigation";
import { workspaceHref } from "@/lib/navigation/workspace-href";

import { MarketMap, type MarketMapViewport } from "./market-map";
import type {
  MarketAnchor,
  MarketMapLayer,
  MarketMapMode,
  MarketMapView,
} from "./market-map-model";
import {
  MapLocationControls,
  overlayFor,
  useOwnLocation,
} from "./map-location-controls";
import type { MapIdentity } from "./own-location-layer";
import { ProjectCrewRow } from "./project-crew-row";
import { createUtcFormatter } from "@/lib/time/display";
import { personCalendarDay } from "@/lib/time/person-calendar-day";
import { loadProjectCrewsAction, loadWorldViewAction } from "@/lib/market-map/world-actions";
import { crewAtPlace, type ProjectCrewsRead } from "@/lib/projects/project-crew-model";
import {
  DEFAULT_WORLD_BOUNDS,
  DEFAULT_WORLD_ZOOM,
  WORLD_DATED_LAYERS,
  WORLD_LAYERS,
  WORLD_LAYER_TO_MAP_LAYER,
  WORLD_ROW_LIMIT,
  askedWorldTime,
  crewRequests,
  projectIdOfMember,
  type WorldCluster,
  type WorldLayer,
  type WorldViewResult,
} from "@/lib/market-map/world-model";
import {
  WORLD_TIME_CHOICES,
  WORLD_TIME_PARAM,
  isWorldMonth,
  parseWorldTime,
  type WorldPeriod,
  type WorldTime,
} from "@/lib/market-map/world-time";
import {
  WORLD_CITY_PARAM,
  WORLD_COUNTRY_PARAM,
  WORLD_LAYER_PARAM,
  WORLD_STATIC_LAYERS,
  readWorldAddress,
  withWorldBack,
  worldFocus,
  type WorldPlace,
} from "@/lib/market-map/world-address";

/**
 * WORLD DISCOVERY — the P8 subset on the existing market-map container.
 *
 * One canonical `<MarketMap>` (no new map, no new engine), fed by the
 * viewport-BOUNDED read: every pan/zoom asks the server for the one active
 * layer inside the bounds the person is looking at, and the server answers
 * with ≤ WORLD_OBJECT_CAP clustered places plus the counts of what it did NOT
 * draw. The layer changes by hand (pills) — the sentence path is World State
 * and stays out of this subset.
 *
 * ACCESSIBILITY (design S): the map alternative is a number + the SAME places
 * as a list, always rendered; state is never colour alone (FACT / DERIVED are
 * named in text beside the dashed/solid swatch); pills carry `aria-pressed`;
 * the counts strip is a polite live region.
 *
 * READ-ONLY. This component never writes; the guard
 * `lib/guards/world-discovery-subset.test.ts` pins that.
 */

const FETCH_DEBOUNCE_MS = 250;

type LayerStateKind = "ok" | "empty" | "error" | "unavailable" | "not_authenticated" | "invalid" | "fetch_failed";

/**
 * FROM A PLACE TO ITS OPPORTUNITIES (owner direction 2026-09-13: "iš
 * žemėlapio pereinama į kompaktišką rezultatą/detalę").
 *
 * The map answers "where is there work"; the compact banded list answers
 * "what of it fits me, and why". This prop is the one edge between them: a
 * place's row gets a link into the SAME page's EXISTING country filter
 * (`?country=`), so selecting a place narrows the list the person is
 * already reading. No second board, no second filter vocabulary.
 *
 * `hrefTemplate` carries `{country}`, replaced with the cluster's ISO-2
 * code. It is a template rather than a callback because this is a client
 * component and its server parent cannot hand it a function.
 */
export interface WorldPlaceLink {
  readonly hrefTemplate: string;
  readonly label: string;
}

/** Layers drawn from a prepared view instead of the bounded world read. */
export type StaticLayerKey = "jobs" | "territory";
export interface StaticLayer {
  readonly view: MarketMapView;
  /** One quiet line under the map (e.g. the vacancy count). */
  readonly caption?: string;
}
type LayerKey = WorldLayer | StaticLayerKey;
const STATIC_LAYER_ORDER: readonly StaticLayerKey[] = WORLD_STATIC_LAYERS;
const STATIC_TO_MAP_LAYER: Record<StaticLayerKey, MarketMapLayer> = {
  jobs: "jobs",
  territory: "territory",
};

export function WorldDiscovery({
  initial,
  initialLayer = "demand",
  placeLink,
  mapMode = "dashboard",
  ownLocation,
  staticLayers,
}: {
  /** The first view, rendered on the server for the default viewport. */
  initial: WorldViewResult;
  initialLayer?: WorldLayer;
  placeLink?: WorldPlaceLink;
  /**
   * The canonical container height (`MODE_HEIGHT`). The market map page is
   * the map's own screen and keeps `dashboard` (60vh). On PASAULIS the map
   * is the BASE of a page whose next section is the banded list, so it uses
   * `result` (32vh): on a 390 px phone the map and the first rows of the
   * list share one screen, which is the point of putting them together.
   * Not a new size — one of the four the model already defines.
   */
  mapMode?: MarketMapMode;
  /**
   * Location + radius as controls OF this map. When present the viewer's own
   * saved location and search radius are drawn on the map and the compact
   * control bar is shown (use my location / radius / change). Omit to render
   * the world without any own-location chrome.
   */
  ownLocation?: { identity?: MapIdentity; suppressOwnMarker?: boolean };
  /**
   * Further layers of the SAME map whose data is already read on the server
   * and is not viewport-bounded (public vacancy volume, the owner company's
   * territory). A layer is offered only when its entry exists — never a
   * placeholder for data that is not there.
   */
  staticLayers?: Partial<Record<StaticLayerKey, StaticLayer>>;
}) {
  const t = useTranslations("marketMap.world");
  const locale = useLocale();
  const [layerKey, setLayerKey] = useState<LayerKey>(initialLayer);
  const [time, setTime] = useState<WorldTime>("any");
  // A place asked for by name in the address; the map looks there once.
  const [place, setPlace] = useState<WorldPlace | null>(null);
  const focus = useMemo(() => (place ? worldFocus(place) : null), [place]);
  const own = useOwnLocation();
  const isStatic = (STATIC_LAYER_ORDER as readonly string[]).includes(layerKey);
  const staticLayer = isStatic ? staticLayers?.[layerKey as StaticLayerKey] : undefined;
  // The bounded read only ever runs for a world layer.
  const layer: WorldLayer = isStatic ? initialLayer : (layerKey as WorldLayer);
  const dated = !isStatic && WORLD_DATED_LAYERS.includes(layer);
  const askedTime = askedWorldTime(layer, time);
  const availableStatic = STATIC_LAYER_ORDER.filter((k) => staticLayers?.[k]);
  const [result, setResult] = useState<WorldViewResult>(initial);
  const [fetchFailed, setFetchFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const viewportRef = useRef<MarketMapViewport | null>(null);
  const seqRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const regionNames = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: "region" });
    } catch {
      return null;
    }
  }, [locale]);
  const countryName = useCallback(
    (code: string) => {
      try {
        return regionNames?.of(code) ?? code;
      } catch {
        return code;
      }
    },
    [regionNames],
  );

  const formatDay = useMemo(() => createUtcFormatter(locale), [locale]);
  const formatMonth = useMemo(() => createUtcFormatter(locale, { year: "numeric", month: "long" }), [locale]);

  // ONE in-flight answer wins: a stale response (older sequence) is ignored,
  // so quick pans never paint an earlier viewport over a later one.
  const refresh = useCallback(
    (nextLayer: WorldLayer, nextTime: WorldTime) => {
      // No viewport yet (the map is still starting, or could not): the list
      // still answers, for the same view the server rendered first.
      const viewport = viewportRef.current ?? { bounds: DEFAULT_WORLD_BOUNDS, zoom: DEFAULT_WORLD_ZOOM };
      if (timerRef.current) clearTimeout(timerRef.current);
      // Claimed when asked, not when sent: an answer still on its way for the
      // layer just left is already stale.
      const seq = ++seqRef.current;
      setPending(true);
      timerRef.current = setTimeout(async () => {
        try {
          const r = await loadWorldViewAction({
            bounds: viewport.bounds,
            zoom: viewport.zoom,
            layer: nextLayer,
            time: nextTime,
          });
          if (seq !== seqRef.current) return;
          setResult(r);
          setFetchFailed(false);
        } catch {
          if (seq !== seqRef.current) return;
          setFetchFailed(true);
        } finally {
          if (seq === seqRef.current) setPending(false);
        }
      }, FETCH_DEBOUNCE_MS);
    },
    [],
  );

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const onViewportChange = useCallback(
    (viewport: MarketMapViewport) => {
      viewportRef.current = viewport;
      if (!isStatic) refresh(layer, askedTime);
    },
    [layer, askedTime, isStatic, refresh],
  );

  // THE CHOSEN LAYER, TIME AND PLACE LIVE IN THE ADDRESS, so coming back from
  // an opened project (or reloading) returns to the same view instead of the
  // first one, and a link made elsewhere opens the view it names.
  useEffect(() => {
    // The person's own day: a month the time layer does not offer is no time.
    const asked = readWorldAddress(new URLSearchParams(window.location.search), personCalendarDay());
    const offered = [...WORLD_LAYERS, ...STATIC_LAYER_ORDER.filter((k) => staticLayers?.[k])];
    const next = offered.find((l) => l === asked.layer);
    if (next) setLayerKey(next);
    if (asked.time) setTime(asked.time);
    if (asked.place) setPlace(asked.place);
    // Read once, when the map opens; after that the controls own them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // EVERY way a layer or a time becomes the chosen one — a pill, or the address
  // on the way back — asks for its places. A prepared layer needs no read, so an
  // answer still on its way is dropped.
  useEffect(() => {
    if (!isStatic) {
      // The first layer's places came with the page; once anything was asked
      // for, every choice asks again.
      if (viewportRef.current || seqRef.current > 0 || layer !== initialLayer || askedTime !== "any") refresh(layer, askedTime);
      return;
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    seqRef.current += 1;
    setPending(false);
  }, [layer, askedTime, initialLayer, isStatic, refresh]);

  // THE PLACE IS IN THE ADDRESS ONLY WHILE THE MAP IS ON IT. Once the person
  // pans, zooms or frames their own location, the address (and the way back a
  // project link carries) stops naming a place the map no longer shows.
  const leavePlace = useCallback(() => {
    setPlace(null);
    keepInAddress(WORLD_COUNTRY_PARAM, null);
    keepInAddress(WORLD_CITY_PARAM, null);
  }, []);

  const chooseLayer = (next: LayerKey) => {
    if (next === layerKey) return;
    setLayerKey(next);
    keepInAddress(WORLD_LAYER_PARAM, next);
    setSelectedKey(null);
  };

  const chooseTime = (next: WorldTime) => {
    if (next === time) return;
    setTime(next);
    keepInAddress(WORLD_TIME_PARAM, next === "any" ? null : next);
    setSelectedKey(null);
  };

  const listRef = useRef<HTMLOListElement | null>(null);
  const toggleSelected = useCallback((key: string) => {
    setSelectedKey((k) => (k === key ? null : key));
  }, []);
  // Read through a ref: a changing callback would make the map redraw its markers.
  const selectedKeyRef = useRef(selectedKey);
  selectedKeyRef.current = selectedKey;
  const onSelectAnchor = useCallback(
    (anchor: MarketAnchor) => {
      const letGo = selectedKeyRef.current === anchor.id;
      toggleSelected(anchor.id);
      if (letGo) return;
      // What the marker holds opens in the list, which may be below the fold.
      const row = [...(listRef.current?.children ?? [])].find((el) => el.getAttribute("data-place") === anchor.id);
      row?.scrollIntoView({ block: "nearest" });
    },
    [toggleSelected],
  );

  // Places of ANOTHER layer or time are never shown under this one's name.
  const otherView = result.kind === "ok" && (result.view.layer !== layer || result.view.time !== askedTime);
  // The months stay offered while the next answer is on its way; the chosen one
  // is always among them, also when nothing in view falls in it.
  const knownMonths = dated && result.kind === "ok" && result.view.layer === layer ? result.view.months : [];
  const months = isWorldMonth(time) && !knownMonths.includes(time) ? [time, ...knownMonths].sort().reverse() : knownMonths;
  const periodText = (p: WorldPeriod | undefined): string => {
    const start = formatDay(p?.start);
    const end = formatDay(p?.end);
    if (start && end) return start === end ? start : `${start} – ${end}`;
    // Over, with no recorded end: the gap is shown, never read as still going on.
    if (start) return p?.finished ? `${start} – ?` : t("time.from", { date: start });
    if (end) return t("time.until", { date: end });
    return t("time.undated");
  };
  const view = result.kind === "ok" && !otherView ? result.view : null;
  const worldClusters: readonly WorldCluster[] = view?.clusters ?? [];
  // A prepared layer lists the same places the map draws (design S: the list
  // equivalent), in the one row shape.
  const staticRows: readonly ListRow[] = staticLayer
    ? staticLayer.view.regions.flatMap((r) =>
        r.anchors.map((a) => ({
          key: a.id,
          label: a.label,
          country: a.country,
          precision: a.precision ?? "city",
          provenance: a.precision === "country" ? ("derived" as const) : ("fact" as const),
          count: typeof a.weight === "number" ? a.weight : null,
          members: [] as ListRow["members"],
          moreMembers: 0,
        })),
      )
    : [];
  const rows: readonly ListRow[] = staticLayer
    ? staticRows
    : worldClusters.map((c) => ({
        key: c.key,
        label: c.label,
        country: c.country,
        precision: c.precision,
        provenance: c.provenance,
        count: c.count,
        members: c.members,
        moreMembers: c.moreMembers,
      }));
  // Who is on the projects in view TODAY, so asked only when no other time is
  // chosen. Asked once per set of projects.
  const crewKey =
    layerKey === "projects" && (askedTime === "any" || askedTime === "now")
      ? worldClusters.flatMap((c) => c.members.map((m) => projectIdOfMember(m.id)).filter((id) => id !== null)).sort().join(",")
      : "";
  // The last answer stays for the projects still in view while the next one is
  // on its way; another layer or time never shows it.
  const [crewRead, setCrewRead] = useState<ProjectCrewsRead | null>(null);
  useEffect(() => {
    if (!crewKey) return;
    let current = true;
    const asked = crewRequests(crewKey.split(","));
    void Promise.all(
      asked.map((ids) => loadProjectCrewsAction(ids).catch((): ProjectCrewsRead => ({ crews: [], unread: ids }))),
    ).then((reads) => {
      if (!current) return;
      setCrewRead({ crews: reads.flatMap((r) => r.crews), unread: reads.flatMap((r) => r.unread) });
    });
    return () => {
      current = false;
    };
  }, [crewKey]);
  const crewShown = crewKey ? crewRead : null;
  const crewByProject = useMemo(
    () => new Map((crewShown?.crews ?? []).map((crew) => [crew.projectId, crew])),
    [crewShown],
  );
  const crewUnread = useMemo(() => new Set(crewShown?.unread ?? []), [crewShown]);
  const crewByPlace = useMemo(
    () =>
      new Map(
        (view?.layer === "projects" ? view.clusters : []).map((c) => [
          c.key,
          crewAtPlace(c.members.map((m) => crewByProject.get(projectIdOfMember(m.id) ?? "")), c.moreMembers === 0),
        ]),
      ),
    [view, crewByProject],
  );
  const counts = staticLayer ? null : (view?.counts ?? null);
  const stateKind: LayerStateKind = staticLayer
    ? rows.length > 0
      ? "ok"
      : "empty"
    : fetchFailed
      ? "fetch_failed"
      : result.kind === "ok"
        ? otherView
          ? "ok"
          : result.view.state.kind
        : result.kind;

  const stateText = (() => {
    switch (stateKind) {
      case "ok":
        return null;
      case "empty":
        return dated && askedTime !== "any" ? t("state.emptyTime") : t(`state.empty.${layerKey}`);
      case "error":
        return t("state.error");
      case "unavailable":
        return t("state.noPlaces");
      case "not_authenticated":
        return t("state.signIn");
      case "fetch_failed":
        return t("state.fetchFailed");
      case "invalid":
        return t("state.error");
    }
  })();

  const mapLayer: MarketMapLayer = staticLayer
    ? STATIC_TO_MAP_LAYER[layerKey as StaticLayerKey]
    : WORLD_LAYER_TO_MAP_LAYER[layer];
  const pillKeys: readonly LayerKey[] = [...WORLD_LAYERS, ...availableStatic];
  // A place opens the opportunities list only where the layer IS opportunities.
  const linkApplies = placeLink && (layerKey === "demand" || layerKey === "jobs");
  const caption = staticLayer?.caption ?? null;

  return (
    <section className="flex flex-col gap-3" data-testid="market-map-world" data-world-layer={layerKey}>
      {/* Layers — filters of the SAME map. Only layers whose data exists. */}
      <div
        role="group"
        aria-label={t("layersLabel")}
        className="flex flex-wrap gap-1"
        data-testid="world-layers"
      >
        {pillKeys.map((l) => {
          const active = l === layerKey;
          return (
            <button
              key={l}
              type="button"
              aria-pressed={active}
              data-testid={`world-layer-${l}`}
              onClick={() => chooseLayer(l)}
              className={`min-h-11 rounded-md border px-3 py-1.5 text-sm transition-colors ${
                active
                  ? "border-brand-cyan bg-brand-cyan/15 text-text-primary"
                  : "border-ink-500 bg-ink-800/40 text-text-secondary hover:border-brand-blue"
              }`}
            >
              {t(`layers.${l}`)}
            </button>
          );
        })}
      </div>

      {/* Time — the same map and list, for the chosen time. */}
      {dated ? (
        <div
          role="group"
          aria-label={t("time.label")}
          className="flex flex-wrap items-center gap-1"
          data-testid="world-time"
        >
          {WORLD_TIME_CHOICES.map((c) => {
            const active = c === time;
            return (
              <button
                key={c}
                type="button"
                aria-pressed={active}
                data-testid={`world-time-${c}`}
                onClick={() => chooseTime(c)}
                className={`min-h-11 min-w-11 rounded-md border px-3 py-1.5 text-sm transition-colors motion-reduce:transition-none ${
                  active
                    ? "border-brand-cyan bg-brand-cyan/15 text-text-primary"
                    : "border-ink-500 bg-ink-800/40 text-text-secondary hover:border-brand-blue"
                }`}
              >
                {t(`time.${c}`)}
              </button>
            );
          })}
          {months.length > 0 ? (
            <Select
              aria-label={t("time.month")}
              data-testid="world-time-month"
              value={isWorldMonth(time) ? time : ""}
              onChange={(e) => chooseTime(parseWorldTime(e.target.value) ?? "any")}
              className={`min-h-11 w-auto max-w-full ${isWorldMonth(time) ? "border-brand-cyan" : ""}`}
            >
              <option value="">{t("time.month")}</option>
              {months.map((m) => (
                <option key={m} value={m}>
                  {formatMonth(`${m}-01`) ?? m}
                </option>
              ))}
            </Select>
          ) : null}
        </div>
      ) : null}

      {ownLocation ? <MapLocationControls state={own} /> : null}

      <MarketMap
        view={staticLayer ? staticLayer.view : (view?.view ?? EMPTY_VIEW)}
        mode={mapMode}
        layer={mapLayer}
        autoFly={staticLayer ? true : false}
        focus={focus}
        onFocusLeft={leavePlace}
        onViewportChange={onViewportChange}
        onSelectAnchor={onSelectAnchor}
        crews={crewByPlace}
        own={
          ownLocation
            ? overlayFor(own, {
                identity: ownLocation.identity,
                suppress: ownLocation.suppressOwnMarker,
              })
            : undefined
        }
      />

      {/* What is and is not on screen — only the parts that are non-zero. */}
      <div
        className="flex flex-wrap gap-x-3 gap-y-1 text-xs leading-relaxed text-text-muted"
        data-testid="world-counts"
        aria-live="polite"
      >
        {counts ? (
          <>
            <span data-testid="world-counts-inview">
              {t("counts.inView", {
                places: counts.renderedClusters,
                objects: counts.inViewObjects,
              })}
            </span>
            {counts.overflowClusters > 0 ? (
              <span data-testid="world-counts-overflow" className="text-state-amber">
                {t("counts.overflow", {
                  places: counts.overflowClusters,
                  objects: counts.overflowObjects,
                })}
              </span>
            ) : null}
            {counts.unplaced > 0 ? (
              <span data-testid="world-counts-unplaced">
                {t("counts.unplaced", { count: counts.unplaced })}
              </span>
            ) : null}
            {counts.undated && askedTime !== "any" && askedTime !== "undated" ? (
              <span data-testid="world-counts-undated" className="text-state-amber">
                {t("counts.undated", { count: counts.undated })}
              </span>
            ) : null}
            {counts.unplacedUndated && askedTime !== "any" && askedTime !== "undated" ? (
              <span data-testid="world-counts-unplaced-undated" className="text-state-amber">
                {t("counts.unplacedUndated", { count: counts.unplacedUndated })}
              </span>
            ) : null}
            {counts.withheld > 0 ? (
              <span data-testid="world-counts-withheld">
                {t("counts.withheld", { count: counts.withheld })}
              </span>
            ) : null}
            {counts.truncated ? (
              <span data-testid="world-counts-truncated" className="text-state-amber">
                {t("counts.truncated", { limit: WORLD_ROW_LIMIT })}
              </span>
            ) : null}
          </>
        ) : null}
        {caption ? <span data-testid="world-caption">{caption}</span> : null}
        {!staticLayer && (pending || (otherView && !fetchFailed)) ? <span data-testid="world-loading">{t("loading")}</span> : null}
      </div>

      {stateText ? (
        <p
          className={`rounded-md border p-3 text-sm ${
            stateKind === "error" || stateKind === "fetch_failed"
              ? "border-state-danger/40 bg-state-danger/5 text-state-danger"
              : "border-ink-500 bg-ink-800/40 text-text-secondary"
          }`}
          data-testid="world-layer-state"
          data-world-state={stateKind}
        >
          {stateText}
        </p>
      ) : null}

      {view?.notes.includes("aggregate_only") && layerKey === "supply" ? (
        <p className="text-xs leading-relaxed text-text-muted" data-testid="world-note-aggregate">
          {t("notes.aggregateOnly")}
        </p>
      ) : null}

      {/* The list equivalent — the same places, always present (design S). */}
      {rows.length > 0 ? (
        <div className="flex flex-col gap-1" data-testid="world-list">
          <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">
            {t("list.title", { count: rows.length })}
          </h3>
          <ol ref={listRef} className="flex flex-col divide-y divide-ink-700 rounded-md border border-ink-600 bg-ink-800/30">
            {rows.map((c) => {
              const selected = c.key === selectedKey;
              const membersListed =
                layerKey === "projects" || layerKey === "work" || (dated && askedTime !== "any");
              // What the place holds opens from its name, as from its marker.
              const expandable = c.members.length > 0 && !membersListed;
              const placeName = (
                <>
                  {c.label}
                  {c.country !== c.label ? (
                    <span className="font-normal text-text-secondary"> · {countryName(c.country)}</span>
                  ) : null}
                </>
              );
              return (
                <li
                  key={c.key}
                  data-place={c.key}
                  data-testid="world-list-row"
                  data-provenance={c.provenance}
                  aria-current={selected ? "true" : undefined}
                  className={`relative flex flex-col gap-0.5 px-3 py-2 text-sm ${
                    selected ? "bg-brand-cyan/10" : ""
                  }`}
                >
                  <div className="relative flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-sm">
                    {expandable ? (
                      <button
                        type="button"
                        aria-expanded={selected}
                        onClick={() => toggleSelected(c.key)}
                        data-testid="world-place-open"
                        className={`min-h-11 text-left font-semibold text-text-primary hover:text-brand-blue ${CARD_LINK_CLASS}`}
                      >
                        {placeName}
                      </button>
                    ) : (
                      <span className="font-semibold text-text-primary">{placeName}</span>
                    )}
                    <span className="flex flex-wrap items-center gap-1.5 font-mono text-xs text-text-secondary">
                      {/* WHERE-precision (work-world grammar): a stated city is
                          cyan fact, a country-only position is a dashed
                          approximation — the chip says which, so the row can
                          never read more precisely than the record does. */}
                      <PlacePrecision kind={c.precision} label={t(`precision.${c.precision}`)} />
                      {c.count !== null ? (
                        <span>
                          {t("list.count", { count: c.count })}
                          {selected ? ` · ${t("list.selected")}` : ""}
                        </span>
                      ) : null}
                    </span>
                  </div>
                  {(selected || membersListed) && c.members.length > 0 ? (
                    <ul className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-text-secondary">
                      {c.members.map((m) => {
                        // A project opens from its place; access is decided by the
                        // project page itself, exactly as from the project list.
                        const projectId = projectIdOfMember(m.id);
                        const crew = projectId ? crewByProject.get(projectId) : undefined;
                        return (
                          <li key={m.id}>
                            {projectId ? (
                              <Link
                                href={
                                  workspaceHref(
                                    // The project keeps the view it was opened from, for its way back.
                                    withWorldBack(`/dashboard/projects/${projectId}`, { layer: layerKey, time, place }),
                                    m.workspaceId,
                                  ) as "/dashboard"
                                }
                                data-testid="world-project-link"
                                className="inline-flex min-h-11 items-center font-medium text-brand-blue underline-offset-4 hover:underline"
                              >
                                {m.label}
                              </Link>
                            ) : m.href ? (
                              <Link
                                href={m.href as "/dashboard"}
                                data-testid="world-member-link"
                                className="inline-flex min-h-11 min-w-0 items-center [overflow-wrap:anywhere] font-medium text-brand-blue underline-offset-4 hover:underline"
                              >
                                {m.label}
                              </Link>
                            ) : (
                              m.label
                            )}
                            {dated ? (
                              <span className="text-text-muted" data-testid="world-member-period">
                                {" "}
                                {periodText(m.period)}
                              </span>
                            ) : null}
                            {crew ? <ProjectCrewRow crew={crew} workspaceId={m.workspaceId} /> : null}
                            {projectId && crewUnread.has(projectId) ? (
                              <p className="text-text-muted" data-testid="world-crew-unread">
                                {t("crewUnread")}
                              </p>
                            ) : null}
                          </li>
                        );
                      })}
                      {c.moreMembers > 0 ? <li>{t("list.more", { count: c.moreMembers })}</li> : null}
                    </ul>
                  ) : null}
                  {linkApplies && placeLink ? (
                    <a
                      href={placeLink.hrefTemplate.replace("{country}", c.country)}
                      data-testid="world-place-link"
                      data-country={c.country}
                      // A place with nothing to unfold is one press: the whole row.
                      className={`inline-flex min-h-11 w-fit items-center text-xs font-medium text-brand-blue underline-offset-4 hover:underline ${
                        c.members.length === 0 ? CARD_LINK_CLASS : ""
                      }`}
                    >
                      {placeLink.label} →
                    </a>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
    </section>
  );
}

interface ListRow {
  readonly key: string;
  readonly label: string;
  readonly country: string;
  readonly precision: "city" | "country";
  readonly provenance: "fact" | "derived";
  /** `null` = the place stands for itself, no quantity (UNKNOWN is not zero). */
  readonly count: number | null;
  readonly members: readonly { id: string; label: string; workspaceId?: string | null; href?: string; period?: WorldPeriod }[];
  readonly moreMembers: number;
}

/** Keep one choice in the address; `null` takes it out. */
function keepInAddress(param: string, value: string | null): void {
  const url = new URL(window.location.href);
  const params = new URLSearchParams([...url.searchParams].filter(([k]) => k !== param));
  if (value !== null) params.set(param, value);
  url.search = params.toString();
  // `null` state: Next.js then keeps its own router state and takes the new address.
  window.history.replaceState(null, "", url.toString());
}

/** A view with nothing in it — drawn while a non-ok result is explained in words. */
const EMPTY_VIEW = {
  origin: "live" as const,
  center: [52.2, 6.0] as const,
  zoom: 5,
  regions: [] as const,
};
