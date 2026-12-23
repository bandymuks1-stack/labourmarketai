import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CARD_LINK_CLASS } from "@/components/ui/card-link";

vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ children, ...rest }: { children: ReactNode }) => createElement("a", rest, children),
}));
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => "en",
}));
vi.mock("@/components/app/market-map/market-map", () => ({ MarketMap: () => null }));
vi.mock("@/components/app/market-map/map-location-controls", () => ({
  MapLocationControls: () => null,
  overlayFor: () => undefined,
  useOwnLocation: () => ({}),
}));
vi.mock("@/lib/market-map/world-actions", () => ({ loadWorldViewAction: vi.fn(), loadProjectCrewsAction: vi.fn() }));

import { WorldDiscovery } from "@/components/app/market-map/world-discovery";
import { ownNeedHref } from "./demand-locations";
import { buildWorldLayerView, DEFAULT_WORLD_BOUNDS, type WorldLayer, type WorldObject } from "./world-model";

/** A place in the list opens what it holds, without going through the marker. */

const object = (over: Partial<WorldObject>): WorldObject => ({
  id: "customer_request:1",
  layer: "demand",
  label: "Tiler",
  placeLabel: "Vilnius",
  country: "LT",
  lat: 54.68,
  lng: 25.28,
  precision: "city",
  provenance: "fact",
  weight: 1,
  ...over,
});
function render(layer: WorldLayer, objects: WorldObject[]): string {
  const view = buildWorldLayerView({ layer, objects, bounds: DEFAULT_WORLD_BOUNDS, zoom: 7, countries: ["LT"] });
  return renderToStaticMarkup(
    createElement(WorldDiscovery, { initial: { kind: "ok", view }, initialLayer: layer } as Parameters<typeof WorldDiscovery>[0]),
  );
}

describe("the map's list of places", () => {
  it("a place whose contents are folded is one button that opens them", () => {
    const button = /<button[^>]*data-testid="world-place-open"[^>]*>/.exec(render("demand", [object({})]))?.[0] ?? "";
    expect(button).toContain('aria-expanded="false"');
    expect(button).toContain(CARD_LINK_CLASS.replaceAll("'", "&#x27;"));
  });

  it("a record with its own page is a link; one without stays text", () => {
    const html = render("work", [
      object({ id: "work:1", layer: "work", label: "Job 1", href: "/cv?tab=experience#cv-work-history" }),
      object({ id: "work:2", layer: "work", label: "Job 2" }),
    ]);
    expect(html).not.toContain("world-place-open");
    expect(html.match(/data-testid="world-member-link"/g)).toHaveLength(1);
    expect(html).toContain('href="/cv?tab=experience#cv-work-history"');
  });
});

describe("a marker pressed on the map", () => {
  it("brings its place into view when selected, and moves nothing when let go", () => {
    const src = readFileSync(join(__dirname, "../../components/app/market-map/world-discovery.tsx"), "utf8");
    const body = src.slice(src.indexOf("const onSelectAnchor"), src.indexOf("[toggleSelected],", src.indexOf("const onSelectAnchor")));
    expect(body).toMatch(/const letGo = selectedKeyRef\.current === anchor\.id;\s*toggleSelected\(anchor\.id\);\s*if \(letGo\) return;[\s\S]*scrollIntoView/);
    expect(body).toContain('scrollIntoView({ block: "nearest" })');
  });
});

describe("own need signals under the map", () => {
  it("a need opens its own request in its own organization", () => {
    const workspaces = [{ id: "org-a", kind: "organization" }, { id: "org-b", kind: "organization" }];
    const href = (org: string | null, employer = true) => ownNeedHref("need-1", org, { employer, workspaces });
    expect(href("org-a")).toBe("/dashboard/company/scouting?request=need-1&org=org-a");
    expect(href("org-b")).toBe("/dashboard/company/scouting?request=need-1&org=org-b");
    // Without an organization it is found in any workspace; with none at all, among the buyer's requests.
    expect(href(null)).toBe("/dashboard/company/scouting?request=need-1");
    expect(href(null, false)).toBe("/dashboard/buyer");
    // A client's need shared with this agency is not one of its workspaces: it stays bare.
    expect(href("org-client")).toBe("/dashboard/company/scouting?request=need-1");
    const src = readFileSync(join(__dirname, "../../components/app/market-map-signal-layer.tsx"), "utf8");
    expect(src).toContain("href={e.needHref as");
    expect(src).toContain("CARD_LINK_CLASS");
  });
});
