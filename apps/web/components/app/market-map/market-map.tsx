"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type * as LeafletTypes from "leaflet";

import {
  EUROPE_CENTER,
  EUROPE_ZOOM,
  MODE_HEIGHT,
  anchorFit,
  anchorsForLayer,
  type MarketAnchor,
  type MarketMapLayer,
  type MarketMapMode,
  type MarketMapView,
  type MarketRegion,
} from "./market-map-model";
import type { CrewAtPlace } from "@/lib/projects/project-crew-model";
import { crewPinHtml } from "./crew-pin";
import { mountLeafletMap } from "./leaflet-engine";
import {
  drawOwnLocation,
  drawPreviewPoint,
  type OwnLocationOverlay,
} from "./own-location-layer";

/** How far (px) the asked place may sit from the centre and still be the view. */
const FOCUS_HELD_WITHIN_PX = 12;

/** A circle's radius: area encodes the aggregate; a place with no quantity is fixed. */
const anchorRadius = (weight: number | undefined): number =>
  typeof weight === "number" ? 4 + Math.sqrt(Math.max(weight, 1)) * 1.7 : 7;

/**
 * THE CANONICAL MARKET MAP.
 *
 * The market-data presentation of the ONE map module. Every geographic
 * surface boots through `./leaflet-engine.ts` (W3 row 28 finished the
 * long-promised collapse): this component draws market anchors;
 * `./location-map.tsx` (ex `market-map-live.tsx`) draws the own-location
 * picker; `world-state/workspace-map.tsx` draws the workspace clusters — one
 * engine, one tile source, three presentations. (`live-map.tsx` and the
 * non-geographic `labour-market-world-map.tsx` radial diagram died earlier.)
 *
 * REAL ENGINE, REAL COORDINATES. Leaflet + OpenStreetMap tiles, WGS84
 * throughout. No SVG illustration standing in for a map, no scattered dots, no
 * invented coordinates.
 *
 * DARK MODE WITHOUT A SECOND TILE PROVIDER. OSM's standard raster tiles are
 * light-only. Rather than add a paid/dark tile vendor, the tile pane alone is
 * inverted via CSS; markers and overlays sit in different panes, so they keep
 * their true colours. That keeps one tile source and one component.
 *
 * PRIVACY. `people` anchors are area aggregates (city/region centroids with a
 * count). A person's own location is never plotted — `spatial-entities.ts` keeps the
 * person type structurally coordinate-free and a guard asserts it stays that way.
 * `crews` puts the people of a project at the PROJECT'S place, nowhere else.
 */
export function MarketMap({
  view,
  mode = "result",
  layer = "demand",
  selectedCode = null,
  onSelectRegion,
  onSelectAnchor,
  className = "",
  revealCount,
  onViewportChange,
  autoFly = true,
  own,
  focus = null,
  onFocusLeft,
  crews,
}: {
  view: MarketMapView;
  mode?: MarketMapMode;
  layer?: MarketMapLayer;
  /** ISO-2 of the focused region — the map flies to it when it changes. */
  selectedCode?: string | null;
  onSelectRegion?: (code: string | null) => void;
  /**
   * The clicked ANCHOR, not just its country (Goal 3).
   *
   * `onSelectRegion` answers "which country was touched", which is all the
   * landing hero needs. Continuing into projects needs the PLACE, and the
   * anchor is the only thing that knows its own precision: a city anchor may
   * become a city selection, the dashed country aggregate may not. Handing the
   * whole anchor over keeps that decision with the data instead of
   * reconstructing it from a country code afterwards.
   *
   * Both fire when both are given — the region highlight and the drill-down
   * are different consequences of one click, not two competing ones.
   */
  onSelectAnchor?: (anchor: MarketAnchor) => void;
  className?: string;
  /**
   * How many anchors are currently drawn, counted across the whole view.
   *
   * The market REACTING is the point: signals land one after another rather
   * than the full answer blinking into place, which is what makes the hero read
   * as a system working instead of an image loading. Leave undefined to draw
   * everything at once (the authenticated surfaces do).
   */
  revealCount?: number;
  /**
   * The viewport the person is actually looking at (P8 World). Fires once when
   * the map is ready and after every pan/zoom (`moveend`), so a caller can run
   * a viewport-BOUNDED read instead of drawing the whole market. Kept in a ref
   * inside — passing a new function each render never re-binds the listener.
   */
  onViewportChange?: (viewport: MarketMapViewport) => void;
  /**
   * Whether the map flies to the selected region (and back to Europe when the
   * selection clears) whenever `view.regions` changes. The default keeps the
   * result/landing behaviour; a viewport-following surface passes `false`,
   * because flying home after every bounded refresh would fight the person's
   * own panning.
   */
  autoFly?: boolean;
  /**
   * The viewer's OWN location + search radius, drawn on THIS map (never a
   * second map). Taps report real coordinates through `own.onPick`; the
   * caller decides whether a tap may stage a preview (F12 safe editing).
   */
  own?: OwnLocationOverlay;
  /**
   * A place ASKED FOR BY NAME (the address, the conversation): the map looks
   * there once when it is given or changes. It wins over the first framing of
   * the saved own location, which is only where the person usually is; a
   * location the person sets afterwards is framed as before.
   */
  focus?: { readonly lat: number; readonly lng: number; readonly zoom: number } | null;
  /**
   * The map no longer looks at `focus`: the person panned or zoomed away, or
   * a location they set was framed. Called once per focus, so the caller can
   * stop saying (in the address, in a link back) that the map is on it.
   */
  onFocusLeft?: () => void;
  /**
   * The people at an anchor's place, by anchor id: the crew of the viewer's own
   * projects there, never a person's own location. Drawn over the circle, which
   * stays the control.
   */
  crews?: ReadonlyMap<string, CrewAtPlace>;
}) {
  // Origin labels live in the small `map` namespace — the one root every
  // surface that mounts this component (marketing landing, dashboard,
  // workspace) already ships to the client (client-messages allowlists).
  const tOrigin = useTranslations("map.origin");
  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletTypes.Map | null>(null);
  const layerGroupRef = useRef<LeafletTypes.LayerGroup | null>(null);
  const LRef = useRef<typeof LeafletTypes | null>(null);
  const [ready, setReady] = useState(false);
  const viewportRef = useRef(onViewportChange);
  viewportRef.current = onViewportChange;
  const crewGroupRef = useRef<LeafletTypes.LayerGroup | null>(null);
  const ownGroupRef = useRef<LeafletTypes.LayerGroup | null>(null);
  const previewGroupRef = useRef<LeafletTypes.LayerGroup | null>(null);
  const onPickRef = useRef(own?.onPick);
  onPickRef.current = own?.onPick;
  const focusLat = focus?.lat ?? null;
  const focusLng = focus?.lng ?? null;
  const focusZoom = focus?.zoom ?? null;
  const focusAskedRef = useRef(false);
  focusAskedRef.current = focusLat !== null && focusLng !== null && focusZoom !== null;
  // The focus the map was last pointed at, until the view leaves it.
  const focusHeldRef = useRef<{ lat: number; lng: number; zoom: number } | null>(null);
  const focusLeftRef = useRef(onFocusLeft);
  focusLeftRef.current = onFocusLeft;
  const ownFramedRef = useRef(false);

  // ── mount the map once (via the ONE Leaflet engine, W3 row 28) ────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!hostRef.current || mapRef.current) return;
      const { L, map } = await mountLeafletMap(hostRef.current, {
        mapOptions: {
          center: [...EUROPE_CENTER] as [number, number],
          zoom: EUROPE_ZOOM,
          // The landing map is a demonstration, not a tool: it must never trap
          // the page scroll under the cursor.
          scrollWheelZoom: mode !== "landing",
          zoomControl: mode === "dashboard" || mode === "fullscreen",
          attributionControl: true,
          dragging: mode !== "landing",
          doubleClickZoom: mode !== "landing",
        },
        maxZoom: 12,
        minZoom: 3,
      });
      if (cancelled || mapRef.current) {
        map.remove();
        return;
      }
      LRef.current = L;
      layerGroupRef.current = L.layerGroup().addTo(map);
      crewGroupRef.current = L.layerGroup().addTo(map);
      ownGroupRef.current = L.layerGroup().addTo(map);
      previewGroupRef.current = L.layerGroup().addTo(map);
      map.on("click", (e: LeafletTypes.LeafletMouseEvent) => {
        onPickRef.current?.(e.latlng.lat, e.latlng.lng);
      });
      mapRef.current = map;
      // Report the REAL viewport (container-dependent) once, then on every
      // settled move. Leaflet fires `moveend` after zoom as well.
      const emitViewport = () => {
        const cb = viewportRef.current;
        if (!cb) return;
        const b = map.getBounds();
        cb({
          bounds: {
            south: b.getSouth(),
            west: b.getWest(),
            north: b.getNorth(),
            east: b.getEast(),
          },
          zoom: map.getZoom(),
        });
      };
      map.on("moveend", emitViewport);
      // The view settled somewhere else than the place asked for by name.
      map.on("moveend", () => {
        const held = focusHeldRef.current;
        if (!held) return;
        const size = map.getSize();
        if (size.x === 0 || size.y === 0) return;
        const at = map.latLngToContainerPoint([held.lat, held.lng]);
        const offCentre = Math.hypot(at.x - size.x / 2, at.y - size.y / 2) > FOCUS_HELD_WITHIN_PX;
        if (!offCentre && map.getZoom() === held.zoom) return;
        focusHeldRef.current = null;
        focusLeftRef.current?.();
      });
      emitViewport();
      setReady(true);
    })();

    // The container's height is not fixed everywhere any more: on the landing
    // hero the map stretches to balance the AI column, whose own height
    // changes as the conversation phases animate. Leaflet sizes its tile grid
    // once at mount, so a container that grows afterwards leaves dead grey
    // space until `invalidateSize()` re-measures — the same reason
    // `location-map.tsx` calls it after animating in. rAF coalesces observer
    // bursts to one re-measure per frame.
    let raf = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        mapRef.current?.invalidateSize();
      });
    });
    if (hostRef.current) observer.observe(hostRef.current);

    return () => {
      cancelled = true;
      observer.disconnect();
      cancelAnimationFrame(raf);
      mapRef.current?.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      crewGroupRef.current = null;
      ownGroupRef.current = null;
      previewGroupRef.current = null;
    };
  }, [mode]);

  // ── the viewer's own location + radius (a control OF this map) ────────────
  const hasOwn = Boolean(own);
  const ownSelected = own?.selected ?? null;
  const ownRadius = own?.radiusKm ?? 0;
  const ownIdentity = own?.identity;
  const ownSuppress = own?.suppress ?? false;
  const ownPreview = own?.previewPoint ?? null;
  const ownName = ownIdentity?.name;
  const ownAvatar = ownIdentity?.avatarUrl;
  const ownAvail = ownIdentity?.availabilityLabel;
  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    const group = ownGroupRef.current;
    if (!ready || !L || !map || !group) return;
    if (!hasOwn) {
      group.clearLayers();
      return;
    }
    const drawn = drawOwnLocation(L, group, {
      selected: ownSelected,
      radiusKm: ownRadius,
      identity: ownIdentity,
      suppress: ownSuppress,
    });
    // Frame the saved location only when it (or its radius) changes — never
    // on a data refresh, which would fight the person's own panning. The one
    // restored when the map opens yields to a place asked for by name (`focus`).
    const opening = !ownFramedRef.current;
    ownFramedRef.current = true;
    if (drawn && !(opening && focusAskedRef.current)) map.setView(drawn.point, drawn.zoom);
    // The identity object is rebuilt on every server render; depend on its
    // primitives so a refresh does not re-frame the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, hasOwn, ownSelected, ownRadius, ownName, ownAvatar, ownAvail, ownSuppress]);

  useEffect(() => {
    const L = LRef.current;
    const group = previewGroupRef.current;
    if (!ready || !L || !group) return;
    drawPreviewPoint(L, group, ownPreview, ownRadius);
  }, [ready, ownPreview, ownRadius]);

  // ── look at the place asked for by name ───────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || focusLat === null || focusLng === null || focusZoom === null) {
      focusHeldRef.current = null;
      return;
    }
    focusHeldRef.current = { lat: focusLat, lng: focusLng, zoom: focusZoom };
    map.setView([focusLat, focusLng], focusZoom);
  }, [ready, focusLat, focusLng, focusZoom]);

  // ── draw anchors whenever the data, layer or selection changes ────────────
  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!ready || !L || !map || !group) return;

    group.clearLayers();

    let drawn = 0;
    const limit = revealCount ?? Number.POSITIVE_INFINITY;

    for (const region of view.regions) {
      const anchors = anchorsForLayer(region, layer);
      const dimmed = selectedCode !== null && selectedCode !== region.code;

      for (const a of anchors) {
        if (drawn >= limit) break;
        drawn += 1;
        // Radius encodes the aggregate. sqrt keeps a 20-person anchor from
        // rendering 20x the area of a 1-person anchor — area, not radius, is
        // what the eye reads as quantity.
        //
        // Kept deliberately small: at country zoom the Randstad cities sit
        // within ~50km, so generous radii merge Rotterdam/Den Haag/Amsterdam
        // into one blob and the map stops showing WHERE the demand is.
        // An anchor with NO weight stands for a place, not a quantity (the
        // public coverage map). It draws at a fixed radius and its label
        // carries no number — see the note on `MarketAnchor.weight`.
        const hasWeight = typeof a.weight === "number";
        const radius = anchorRadius(a.weight);
        // An APPROXIMATE country aggregate must not look like a city pin.
        // Dashed and hollow, so precision is legible without reading the
        // tooltip — and it is never colour alone that carries the difference.
        const approx = a.precision === "country";
        const circle = L.circleMarker([a.lat, a.lng], {
          radius: approx ? radius + 3 : radius,
          weight: 2,
          dashArray: approx ? "3 3" : undefined,
          color: dimmed ? "#64748b" : LAYER_STROKE[layer],
          fillColor: dimmed ? "#64748b" : LAYER_FILL[layer],
          fillOpacity: dimmed ? 0.15 : approx ? 0.14 : 0.55,
          opacity: dimmed ? 0.35 : 0.95,
        });
        circle.bindTooltip(
          hasWeight ? `${a.label} · ${a.weight}${approx ? " ~" : ""}` : a.label,
          {
            direction: "top",
            offset: [0, -radius],
          },
        );
        circle.addTo(group);

        if (onSelectRegion || onSelectAnchor) {
          // A marker that acts must look like it acts, and must be reachable
          // without a mouse — Leaflet's circleMarker is an SVG <path> with no
          // affordance of its own. `getElement()` only returns once the layer
          // is on the map, which is why this runs AFTER `addTo`.
          circle.on("click", () => {
            onSelectRegion?.(region.code);
            onSelectAnchor?.(a);
          });
          // Leaflet types `getElement()` as `Element`; a circleMarker's element
          // is always the SVG path it just drew.
          const el = circle.getElement() as SVGElement | null;
          if (el) {
            el.style.cursor = "pointer";
            el.setAttribute("tabindex", "0");
            el.setAttribute("role", "button");
            el.setAttribute("data-anchor-id", a.id);
            el.setAttribute("data-anchor-precision", a.precision ?? "city");
            el.setAttribute(
              "aria-label",
              hasWeight ? `${a.label} · ${a.weight}` : a.label,
            );
            el.addEventListener("keydown", (ev) => {
              const key = (ev as KeyboardEvent).key;
              if (key !== "Enter" && key !== " ") return;
              ev.preventDefault();
              onSelectRegion?.(region.code);
              onSelectAnchor?.(a);
            });
          }
        }
      }
    }
  }, [ready, view, layer, selectedCode, onSelectRegion, onSelectAnchor, revealCount]);

  // ── the people at those places: their own layer, so an answer that arrives
  //    later never redraws a circle someone is standing on with the keyboard ──
  useEffect(() => {
    const L = LRef.current;
    const group = crewGroupRef.current;
    if (!ready || !L || !group) return;
    group.clearLayers();
    if (!crews) return;
    const drawn = view.regions
      .flatMap((region) => anchorsForLayer(region, layer))
      .slice(0, revealCount ?? undefined);
    for (const a of drawn) {
      const crew = crews.get(a.id);
      if (!crew || crew.faces.length === 0) continue;
      L.marker([a.lat, a.lng], {
        icon: L.divIcon({
          html: crewPinHtml(crew),
          className: "lm-map-crew-pin",
          iconSize: [130, 32],
          iconAnchor: [65, 32 + anchorRadius(a.weight) + 6],
        }),
        interactive: false,
        keyboard: false,
      }).addTo(group);
    }
  }, [ready, view, layer, revealCount, crews]);

  // ── frame the market: the anchors drawn, or Europe when there are none ────
  //
  // A FIXED FRAME MADE REAL DEMAND UNREACHABLE. This used to fly to a constant
  // Europe centre/zoom whenever nothing was selected. That constant was chosen
  // for a large map; the dashboard result map is ~319x288, and at that size
  // Lithuania sits outside the viewport while the Netherlands sits inside it.
  // Leaflet draws an out-of-bounds circleMarker as `d="M0 0"` — the anchor is
  // in the DOM, announced, focusable and keyboard-activatable, and has NO
  // geometry, so a pointer can never hit it. A production walk found exactly
  // that: a real LT need whose marker no mouse user could open (evidence:
  // `probe-anchor-geometry-8be8502c.log` — NL drew a 36x36 circle, LT drew
  // nothing at all). Framing what we actually drew is the fix.
  useEffect(() => {
    const map = mapRef.current;
    const L = LRef.current;
    if (!ready || !map || !L || !autoFly) return;

    if (!selectedCode) {
      // A place asked for by name stays the view until the person leaves it;
      // framing the drawn anchors would take the map off it again.
      if (focusHeldRef.current) return;
      // The landing is a FROZEN composition (owner-gated design contract); its
      // framing is deliberate and staged, so it keeps the constant view.
      const fit = mode === "landing" ? null : anchorFit(view, layer, revealCount);
      if (!fit || fit.points.length === 0) {
        // Nothing drawn — there is no market to frame, so the honest default
        // stands rather than a frame invented around no data.
        map.flyTo([...EUROPE_CENTER] as [number, number], EUROPE_ZOOM, {
          duration: 0.9,
        });
        return;
      }
      map.flyToBounds(L.latLngBounds(fit.points as [number, number][]), {
        // Padding keeps an edge anchor off the container border, where half a
        // circle is as unclickable as none of it.
        padding: [32, 32],
        // Never closer than the data's own precision allows — see `anchorFit`.
        maxZoom: fit.maxZoom,
        duration: 0.9,
      });
      return;
    }
    const region = view.regions.find((r) => r.code === selectedCode);
    const first = region?.anchors[0];
    if (!first) return;
    map.flyTo([first.lat, first.lng], 7, { duration: 1.1 });
  }, [ready, selectedCode, view, layer, revealCount, mode, autoFly]);

  return (
    <div
      className={`relative overflow-hidden rounded-card border border-ink-600 ${MODE_HEIGHT[mode]} ${className}`}
      data-testid="market-map"
      data-map-mode={mode}
      data-map-layer={layer}
      data-map-origin={view.origin}
    >
      {/* `isolate z-0` keeps Leaflet's internal z-indexes (panes 400–700,
          controls 1000) PRIVATE to the map host — the same fix .wsmap applies
          in globals.css — so the positioned siblings below (badge, loading
          veil) paint above it in plain DOM order, with no arbitrary z-[n]. */}
      <div ref={hostRef} className="market-map-host isolate z-0 size-full" />
      {/* THE ORIGIN IS PART OF THE MAP, not a caller courtesy. `data-map-origin`
          alone relied on every caller remembering to render a visible label —
          the /dashboard/market-map page never did. The badge lives INSIDE the
          component so no origin can ever render unlabelled: real rows say
          "live", the landing's scripted scenario and local fixtures say
          "preview" (doctrine §18 vocabulary — never "demo"). Pointer events
          off so it steals no map click. */}
      <span
        data-testid="map-origin-badge"
        className={`pointer-events-none absolute right-2 top-2 rounded-sm border px-1.5 py-0.5 font-mono text-meta uppercase tracking-label ${
          view.origin === "live" || view.origin === "coverage"
            ? "border-ink-500 bg-ink-900/80 text-text-secondary"
            : "border-state-amber/40 bg-state-amber/15 text-state-amber"
        }`}
      >
        {/* `coverage` is neither live activity nor a preview of made-up data:
            the countries are real and the map claims nothing about what is
            happening in them. Labelling it "preview" would say the places are
            invented; labelling it "live" would say the market is drawn. */}
        {view.origin === "live"
          ? tOrigin("live")
          : view.origin === "coverage"
            ? tOrigin("coverage")
            : tOrigin("preview")}
      </span>
      {!ready ? (
        <div className="absolute inset-0 grid place-items-center bg-ink-900/60">
          <span className="text-meta text-text-muted">…</span>
        </div>
      ) : null}
    </div>
  );
}

/** What `onViewportChange` reports: the settled map bounds + zoom (WGS84). */
export interface MarketMapViewport {
  readonly bounds: {
    readonly south: number;
    readonly west: number;
    readonly north: number;
    readonly east: number;
  };
  readonly zoom: number;
}

/** Layer colours. Distinct hues so a layer switch is legible at a glance. */
const LAYER_FILL: Record<MarketMapLayer, string> = {
  demand: "#e7e0d1",
  territory: "#94a3b8",
  people: "#22d3ee",
  projects: "#a78bfa",
  jobs: "#34d399",
};
const LAYER_STROKE: Record<MarketMapLayer, string> = {
  demand: "#f5efe0",
  territory: "#cbd5e1",
  people: "#67e8f9",
  projects: "#c4b5fd",
  jobs: "#6ee7b7",
};

export type { MarketRegion };
