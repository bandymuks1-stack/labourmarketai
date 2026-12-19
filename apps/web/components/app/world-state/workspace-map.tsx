"use client";

import { PlacePrecision } from "@/components/app/work-world/primitives";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { X } from "lucide-react";
import type * as LeafletTypes from "leaflet";

import { countryDisplayName } from "@/lib/location/country-model";
import { isWorldMonth } from "@/lib/market-map/world-time";
import { formatUtcDate } from "@/lib/time/display";
import { loadWorkspaceMap } from "@/lib/world-state/map-actions";
import {
  boundsFor,
  workspaceMapFocusKey,
  workspaceMapReadKey,
  type WorkspaceMapCluster,
  type WorkspaceMapView,
} from "@/lib/world-state/workspace-map-model";
import { entityKey, type EntityRef } from "@/lib/world-state/world-state";
import { mountLeafletMap } from "@/components/app/market-map/leaflet-engine";
import { useWorldState } from "./world-state-provider";

/**
 * THE WORKSPACE MAP (W6) — the third part of the one workspace becomes real.
 *
 * The lock's rule, finally implemented instead of waived:
 *   "World Map automatiškai reaguoja į World State. … AI pakeičia World
 *    State. World Map persibraižo."
 *
 * TWO-WAY, THROUGH WORLD STATE ONLY:
 *   - selection → map: when `activeEntity` matches a mapped entity the map
 *     flies to it and its marker turns active;
 *   - map → selection: clicking a marker dispatches `open_object` on the SAME
 *     World State the chat and the Context Panel read — the panel opens the
 *     entity and the conversation is about it. No navigation, no route, no
 *     second state;
 *   - conversation → map (owner order 2026-12-19): a map request the
 *     conversation read ("parodyk projektus Vilniuje") is written into World
 *     State (`update_map`), and this map re-reads its own rows narrowed to
 *     that layer, place and time, in place. It states what it shows and can be
 *     returned to its own view;
 *   - a confirmed write anywhere in the workspace moves World State's
 *     `revision`, and the map reads the world again.
 *
 * It tells World State whether it is on screen and which layers it draws
 * (`map_presence`), so the conversation knows whether to show a request here
 * or open the World map page.
 *
 * PROFESSIONAL BY CONSTRUCTION:
 *   - clustered per city (one counted marker per place — never a pile of
 *     overlapping pins);
 *   - the view FITS the real data (fitBounds), never a world at zoom 1, and a
 *     place the conversation asked for is framed as the World map frames it;
 *   - vector markers in brand colours, a real legend, softened tiles;
 *   - a compact card inside the panel — the map is a working part of the
 *     workspace, not a wall-sized decoration.
 *
 * HONESTY: every marker is a real row from the canonical reads; country-level
 * centroids are labelled approximate; unmapped rows are counted out loud, and
 * so are rows a chosen time cannot be told for.
 */
export function WorkspaceMap({
  className = "",
}: {
  className?: string;
}) {
  const t = useTranslations("workspace.map");
  const tWorld = useTranslations("marketMap.world");
  const tFilter = useTranslations("marketplace");
  const locale = useLocale();
  const { state, dispatch, openEntity } = useWorldState();
  const [view, setView] = useState<WorkspaceMapView | null>(null);
  const [failed, setFailed] = useState(false);
  const [mapReady, setMapReady] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletTypes.Map | null>(null);
  const leafletRef = useRef<typeof LeafletTypes | null>(null);
  const markersRef = useRef<LeafletTypes.LayerGroup | null>(null);
  /** The focus the map was last framed for: a re-read after a confirmed
   *  write keeps the person's own pan and zoom. */
  const framedRef = useRef<string | null>(null);
  /** The selection the map last flew to: a re-read redraws, it does not fly again. */
  const flownRef = useRef<string | null>(null);
  /** Latest state the marker-click handlers should use. */
  const openEntityRef = useRef(openEntity);
  openEntityRef.current = openEntity;

  // ── presence: World State knows a map is on screen ─────────────────────
  useEffect(() => {
    dispatch({ kind: "map_presence", layers: [] });
    return () => dispatch({ kind: "map_presence", layers: null });
  }, [dispatch]);

  // ── data: the map's own view, the conversation's focus, every change ────
  const focus = state.mapState.focus;
  const readKey = workspaceMapReadKey(focus, state.revision);
  useEffect(() => {
    let cancelled = false;
    // No focus: the map's own view. A focus narrows the same reads.
    const read = focus === null ? loadWorkspaceMap() : loadWorkspaceMap(focus);
    read
      .then((v) => {
        if (cancelled) return;
        setFailed(false);
        setView(v);
        dispatch({ kind: "map_presence", layers: v.layers });
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        // Nothing drawn: a request goes to the World map page instead.
        dispatch({ kind: "map_presence", layers: [] });
      });
    return () => {
      cancelled = true;
    };
    // `readKey` is the identity of what must be read; `focus` is part of it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readKey]);

  const drawable =
    view !== null && (view.clusters.length > 0 || view.home !== null || view.frame !== null);

  // ── map init (via the ONE Leaflet engine, W3 row 28) ────────────────────
  useEffect(() => {
    if (!drawable) return;
    let disposed = false;
    (async () => {
      if (!containerRef.current || mapRef.current) return;
      const { L, map } = await mountLeafletMap(containerRef.current, {
        mapOptions: {
          zoomControl: false,
          attributionControl: true,
          scrollWheelZoom: false, // a card inside a panel must not hijack page scroll
          dragging: true,
        },
        maxZoom: 18,
      });
      if (disposed || mapRef.current) {
        map.remove();
        return;
      }
      leafletRef.current = L;
      L.control.zoom({ position: "bottomright" }).addTo(map);
      mapRef.current = map;
      markersRef.current = L.layerGroup().addTo(map);
      framedRef.current = null;
      flownRef.current = null;
      setMapReady(true);
    })();
    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
      markersRef.current = null;
      setMapReady(false);
    };
  }, [drawable]);

  /** (Re)draw the anchor and the cluster markers, highlighting the active entity's place. */
  function drawMarkers(
    current: WorkspaceMapView,
    clusters: readonly WorkspaceMapCluster[],
    active: EntityRef | null,
  ) {
    const L = leafletRef.current;
    const layer = markersRef.current;
    if (!L || !layer) return;
    layer.clearLayers();
    if (current.home) {
      L.marker([current.home.lat, current.home.lng], {
        icon: L.divIcon({
          className: "",
          html: `<div class="wsmap-home" title=""></div>`,
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        }),
        interactive: false,
      })
        .addTo(layer)
        .bindTooltip(
          `${t("homeLabel")}${current.home.precision === "country" ? ` · ${t("approx")}` : ""}`,
          { direction: "top", offset: L.point(0, -8) },
        );
    }
    for (const c of clusters) {
      const isActive =
        active !== null && c.entities.some((e) => entityKey(e.ref) === entityKey(active));
      const count = c.entities.length;
      const marker = L.marker([c.lat, c.lng], {
        icon: L.divIcon({
          className: "",
          html: `<div class="wsmap-pin${isActive ? " wsmap-pin-active" : ""}">${count > 1 ? count : ""}</div>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        }),
        keyboard: true,
        title: c.placeLabel,
      });
      if (count === 1) {
        // ONE entity → clicking IS the selection: open_object on the shared
        // World State. The panel and the conversation follow.
        marker.on("click", () => openEntityRef.current(c.entities[0].ref));
        marker.bindTooltip(
          `${escapeHtml(c.entities[0].label)}${c.precision === "country" ? ` · ${t("approx")}` : ""}`,
          { direction: "top", offset: L.point(0, -10) },
        );
      } else {
        // MANY → a popup listing the real entities; each row opens one.
        const rows = c.entities
          .map(
            (e, i) =>
              `<button type="button" class="wsmap-row" data-i="${i}">${escapeHtml(e.label)}</button>`,
          )
          .join("");
        const popup = L.popup({ closeButton: false, maxWidth: 240 }).setContent(
          `<div class="wsmap-popup"><p class="wsmap-place">${escapeHtml(c.placeLabel)} · ${count}</p>${rows}</div>`,
        );
        marker.bindPopup(popup);
        marker.on("popupopen", (ev) => {
          const el = (ev as unknown as { popup: LeafletTypes.Popup }).popup.getElement();
          el?.querySelectorAll<HTMLButtonElement>(".wsmap-row").forEach((btn) => {
            btn.addEventListener("click", () => {
              const i = Number(btn.dataset.i ?? "-1");
              const entity = c.entities[i];
              if (entity) {
                openEntityRef.current(entity.ref);
                mapRef.current?.closePopup();
              }
            });
          });
        });
      }
      marker.addTo(layer);
    }
  }

  // ── framing: a new focus is framed once; a re-read keeps the viewport ───
  useEffect(() => {
    const map = mapRef.current;
    if (!view || !mapReady || !map) return;
    const key = workspaceMapFocusKey(view.focus);
    if (framedRef.current === key) return;
    framedRef.current = key;
    if (view.frame) {
      // A place asked by name is framed the way the World map frames it.
      map.setView([view.frame.lat, view.frame.lng], view.frame.zoom);
      return;
    }
    // Bounds include the viewer's OWN market anchor (owner audit §9.2):
    // the map opens on THEIR market, not on a lone foreign pin.
    const bounds = boundsFor(view.clusters, view.home);
    if (bounds) map.fitBounds(bounds, { padding: [24, 24], maxZoom: 11 });
  }, [view, mapReady]);

  // ── selection → map (World State drives the redraw) ─────────────────────
  const activeKey = state.activeEntity ? entityKey(state.activeEntity) : null;
  useEffect(() => {
    if (!view || !mapReady || !mapRef.current) return;
    drawMarkers(view, view.clusters, state.activeEntity);
    const fly = activeKey !== flownRef.current;
    flownRef.current = activeKey;
    if (activeKey && fly) {
      const hit = view.clusters.find((c) =>
        c.entities.some((e) => entityKey(e.ref) === activeKey),
      );
      if (hit) {
        mapRef.current.flyTo([hit.lat, hit.lng], Math.max(mapRef.current.getZoom(), 9), {
          duration: 0.6,
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, view, mapReady]);

  /** What the map shows for the conversation, in the World map's own words. */
  const focusWords = view?.focus
    ? [
        view.focus.layer ? tWorld(`layers.${view.focus.layer}`) : null,
        view.focus.place
          ? [cityWords(view.focus.place.city, locale), countryDisplayName(view.focus.place.country, locale)]
              .filter(Boolean)
              .join(", ")
          : null,
        view.focus.time === null
          ? null
          : isWorldMonth(view.focus.time)
            ? (formatUtcDate(`${view.focus.time}-01`, locale, { year: "numeric", month: "long" }) ??
              view.focus.time)
            : tWorld(`time.${view.focus.time}`),
      ]
        .filter(Boolean)
        .join(" · ")
    : null;
  const drawnObjects = view ? view.clusters.reduce((n, c) => n + c.entities.length, 0) : 0;

  // Honest states: reading / nothing mappable / failed — never a blank tile.
  if (failed) return null; // the panel simply has no map section
  if (view && !drawable && view.focus === null) {
    return view.unmapped > 0 ? (
      <p className="text-meta text-text-muted" data-testid="workspace-map-unmapped">
        {t("unmappedOnly", { count: view.unmapped })}
      </p>
    ) : null;
  }

  return (
    <div className={className} data-testid="workspace-map">
      {view === null || drawable ? (
        <div
          ref={containerRef}
          className="wsmap h-44 w-full overflow-hidden rounded-card border border-ink-500 lg:h-52"
          aria-label={t("regionLabel")}
          role="application"
        />
      ) : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        {/* What the conversation asked this map to show, and the way back to
            the map's own view. Never an Apply button: the map already shows
            it. */}
        {view?.focus && focusWords ? (
          <span
            className="inline-flex items-center gap-1 rounded-sm border border-ink-500 pl-1.5 text-meta text-text-secondary"
            data-testid="workspace-map-focus"
          >
            {focusWords}
            <button
              type="button"
              onClick={() => dispatch({ kind: "update_map", focus: null })}
              aria-label={tFilter("filterClear")}
              title={tFilter("filterClear")}
              data-testid="workspace-map-focus-clear"
              className="-my-3 inline-flex size-11 items-center justify-center text-text-muted hover:text-text-primary"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </span>
        ) : null}
        {view?.focus ? (
          <span className="text-meta text-text-muted" data-testid="workspace-map-focus-count">
            {tWorld("counts.inView", { places: view.clusters.length, objects: drawnObjects })}
          </span>
        ) : null}
        {/* The legend states what EVERY mark is — no unexplained dots
            (owner audit §9.1): a pin is real rows grouped per place; the
            ring is the viewer's own market anchor. */}
        <span className="inline-flex items-center gap-1.5 text-meta text-text-muted">
          <span className="wsmap-legend-dot" aria-hidden /> {t("legendEntities")}
        </span>
        {view?.home && (
          <span className="inline-flex items-center gap-1.5 text-meta text-text-muted" data-testid="workspace-map-home-legend">
            <span className="wsmap-legend-home" aria-hidden /> {t("homeLabel")}
            {/* WHERE-precision (work-world grammar), the same chip the market
                map wears: a country-level anchor is a dashed approximation in
                the legend, not only in a hover tooltip. */}
            {view.home.precision === "country" ? (
              <PlacePrecision kind="country" label={t("approx")} />
            ) : null}
          </span>
        )}
        {view && view.unmapped > 0 && (
          <span className="text-meta text-text-muted" data-testid="workspace-map-unmapped">
            {t("unmapped", { count: view.unmapped })}
          </span>
        )}
        {view && view.timeUnknown !== null && view.timeUnknown > 0 ? (
          <span className="text-meta text-text-muted" data-testid="workspace-map-time-unknown">
            {tWorld("counts.undated", { count: view.timeUnknown })}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** The city table keys its cities in lower case ("the hague"); a name is
 *  shown with capitals. */
function cityWords(city: string | null, locale: string): string | null {
  if (!city) return null;
  return city.replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, letter: string) => sep + letter.toLocaleUpperCase(locale));
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
