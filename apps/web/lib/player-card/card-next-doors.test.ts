import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * FN-11.3 — the person's own card leads on: its NEXT lens opens the
 * opportunities, the profile's direction block and the map. The direction
 * door stands only where the mount says the block exists (a worker row); the
 * public sample card links nowhere. Rendered for real, as the sample-card
 * guard does. Sample persona only.
 */
vi.mock("@/lib/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: Record<string, unknown>) =>
    createElement("a", { href: String(href), ...rest }, children as ReactNode),
}));

vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async (ns: string) =>
    Object.assign((k: string) => `${ns}.${k}`, {
      has: () => false,
      raw: (k: string) => `${ns}.${k}`,
      rich: (k: string) => `${ns}.${k}`,
    }),
}));

vi.mock("@/components/decor/constellation-bg", () => ({ ConstellationBg: () => null }));

const { WorkerPlayerCard } = await import("@/components/app/worker-player-card");
const { buildSampleWorkerPlayerCard } = await import("@/lib/player-card/sample-card");
const { buildPlayerCardLabels } = await import("@/lib/player-card/labels");

const card = buildSampleWorkerPlayerCard({
  sampleName: "Darbuotojas Nr. 1",
  sampleOrganization: "Įmonė Nr. 1",
  now: new Date("2026-12-19T00:00:00Z"),
});
const render = async (props: { directionDoor?: boolean; sample?: boolean; initialMode: "next" | "work" }) =>
  renderToStaticMarkup(
    createElement(WorkerPlayerCard, { card, labels: await buildPlayerCardLabels(card), thermometer: null, avatarUrl: null, ...props }),
  );
const hrefOf = (html: string, testid: string) =>
  html.match(new RegExp(`<a[^>]*href="([^"]*)"[^>]*data-testid="${testid}"`))?.[1] ?? null;

describe("the NEXT lens of the person's own card", () => {
  it("opens the opportunities, the direction block and the map", async () => {
    const html = await render({ directionDoor: true, initialMode: "next" });
    expect(hrefOf(html, "player-card-next-opportunities")).toBe("/dashboard/opportunities");
    expect(hrefOf(html, "player-card-next-direction")).toBe("/dashboard/profile?tab=direction");
    expect(hrefOf(html, "player-card-next-map")).toBe("/dashboard/market-map");
    // each destination once, named as the destination names itself
    for (const id of ["player-card-next-opportunities", "player-card-next-direction", "player-card-next-map"]) {
      expect(html.split(`data-testid="${id}"`).length - 1, id).toBe(1);
    }
    expect(html).toContain("quickNav.direction");
    expect(html).toContain("marketMap.pageTitle");
  });

  it("no direction door for an account whose profile has no direction block", async () => {
    for (const props of [{ initialMode: "next" as const }, { directionDoor: false, initialMode: "next" as const }]) {
      const html = await render(props);
      expect(html).not.toContain("player-card-next-direction");
      expect(html).not.toContain("tab=direction");
      expect(hrefOf(html, "player-card-next-map")).toBe("/dashboard/market-map");
    }
  });

  it("the public sample card keeps none of them", async () => {
    const html = await render({ directionDoor: true, sample: true, initialMode: "next" });
    expect(html).not.toContain("player-card-next-");
    expect(html).not.toMatch(/href="\/dashboard/);
  });

  it("the doors belong to the NEXT lens only", async () => {
    const html = await render({ directionDoor: true, initialMode: "work" });
    expect(html).not.toContain("player-card-next-direction");
    expect(html).not.toContain("player-card-next-map");
  });
});
