import { text } from "node:stream/consumers";
import { createElement } from "react";
import { prerenderToNodeStream } from "react-dom/static";
import { beforeEach, describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => ({
  listModerationQueue: vi.fn(),
  listDisputeQueue: vi.fn(),
  listResponseQueue: vi.fn(),
}));
vi.mock("@/lib/trust/experience-records", () => read);
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("@/components/navigation/card-rail", () => ({
  CardRail: ({ cards, layout }: { cards: { id: string; href: string; label: string }[]; layout?: string }) =>
    createElement("div", { "data-layout": layout },
      cards.map((c) => createElement("a", { key: c.id, href: c.href }, c.label))),
}));
vi.mock("@/components/app/experience-moderation-item", () => ({ ExperienceModerationItem: () => null }));
vi.mock("@/components/app/experience-response-moderation-item", () => ({ ExperienceResponseModerationItem: () => null }));
vi.mock("@/components/app/experience-dispute-item", () => ({
  ExperienceDisputeItem: ({ body }: { body: string }) => createElement("article", null, body),
}));

import { ExperienceModerationPanel, ExperienceQueueLinks, selectedExperienceQueue } from "@/app/[locale]/dashboard/admin/experience-moderation-panel";

async function html(element: React.ReactElement) {
  const { prelude } = await prerenderToNodeStream(element);
  return text(prelude);
}

const FIRST = "48c0085f-e009-4ed4-a449-000000000001";
const OTHER = "48c0085f-e009-4ed4-a449-000000000002";
const view = selectedExperienceQueue("experience-disputes")!;

beforeEach(() => {
  vi.resetAllMocks();
  read.listDisputeQueue.mockResolvedValue({
    state: "list",
    aboutMe: [{ id: FIRST, body: "First case" }, { id: OTHER, body: "Other case" }],
  });
});

describe("the existing operator console addresses individual moderation functions", () => {
  it("offers the three queues without reading a case", async () => {
    const home = await html(createElement(ExperienceQueueLinks, {}));
    expect(home).toContain('data-layout="grid"');
    for (const id of ["experience-disputes", "experience-responses", "experience-records"]) {
      expect(home).toContain(`href="/dashboard/admin?view=${id}"`);
    }
    for (const reader of Object.values(read)) expect(reader).not.toHaveBeenCalled();
    expect(selectedExperienceQueue(["experience-disputes", "experience-responses"])).toBeUndefined();
    expect(selectedExperienceQueue("unknown")).toBeUndefined();
  });

  it("reads only the selected queue and gives each item an address", async () => {
    const list = await html(createElement(ExperienceModerationPanel, { view }));
    expect(list).toContain(`href="/dashboard/admin?view=experience-disputes&amp;item=${FIRST}"`);
    expect(list).toContain(`href="/dashboard/admin?view=experience-disputes&amp;item=${OTHER}"`);
    expect(list).not.toContain("<article>");
    expect(read.listDisputeQueue).toHaveBeenCalledOnce();
    expect(read.listModerationQueue).not.toHaveBeenCalled();
    expect(read.listResponseQueue).not.toHaveBeenCalled();
  });

  it("a direct item renders only its form and links back to the queue", async () => {
    const item = await html(createElement(ExperienceModerationPanel, { view, item: FIRST }));
    expect(item).toContain("<article>First case</article>");
    expect(item).not.toContain("Other case");
    expect(item).not.toContain(OTHER);
    expect(item).toContain('href="/dashboard/admin?view=experience-disputes"');
  });

  it.each([["missing"], [""], [[FIRST, OTHER]]])("an absent or ambiguous item never exposes another case", async (item) => {
    const page = await html(createElement(ExperienceModerationPanel, { view, item }));
    expect(page).toContain("experience-queue-item-not-listed");
    expect(page).not.toContain("First case");
    expect(page).not.toContain("Other case");
  });

  it("an unavailable queue reports its own failure and makes no empty or missing-item claim", async () => {
    read.listDisputeQueue.mockResolvedValue({ state: "error" });
    const failed = await html(createElement(ExperienceModerationPanel, { view, item: FIRST }));
    expect(failed).toContain("experience-dispute-queue-unavailable");
    expect(failed).not.toContain("experience-queue-item-not-listed");
    expect(failed).not.toContain("moderation.disputeQueueEmpty");
    expect(read.listModerationQueue).not.toHaveBeenCalled();
    expect(read.listResponseQueue).not.toHaveBeenCalled();
  });
});
