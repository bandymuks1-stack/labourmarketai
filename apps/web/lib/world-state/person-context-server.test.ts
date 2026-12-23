import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The `person` entity's loader — which standing answers, through which reads.
 *
 * Pinned:
 *   • the viewer's own worker id opens their own card facts and offers the
 *     existing `player-card` chip — the roster is never read for it;
 *   • a roster person opens through the team list's read, and a link that is
 *     not active is stated with the team list's own status word;
 *   • a person not on the roster gets the neutral "opens from the team list"
 *     answer — unless the roster read was at its bound (then: unknown);
 *   • no e-mail and no profile id reach the view;
 *   • an id that cannot name a worker row reads nothing.
 *
 * The copy is the real `messages/lt.json`.
 */

const WEB = process.cwd();
const lt = {
  ...(JSON.parse(readFileSync(join(WEB, "messages/lt.json"), "utf8")) as Record<string, unknown>),
  labourMarket: JSON.parse(readFileSync(join(WEB, "messages/lt/labour-market.json"), "utf8")),
  professions: JSON.parse(readFileSync(join(WEB, "messages/lt/professions.json"), "utf8")),
};
const lookup = (path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], lt);
const panel = (key: string) => lookup(`workspace.panel.${key}`) as string;

const getUserMock = vi.fn();
const coreMock = vi.fn();
const cardMock = vi.fn();
const ownHistoryMock = vi.fn();
const employerMock = vi.fn();
const rosterMock = vi.fn();
const readinessMock = vi.fn();
const recordedMock = vi.fn();
const relationMock = vi.fn();
const intelMock = vi.fn();

vi.mock("next-intl/server", () => ({
  getLocale: vi.fn(async () => "lt"),
  getTranslations: vi.fn(async (ns?: string) => {
    const full = (key: string) => (ns ? `${ns}.${key}` : key);
    const t = (key: string, values?: Record<string, string | number>) => {
      const raw = lookup(full(key));
      if (typeof raw !== "string") return full(key);
      return raw.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? `{${name}}`));
    };
    (t as unknown as { has: (k: string) => boolean }).has = (key: string) =>
      typeof lookup(full(key)) === "string";
    return t;
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: getUserMock } })),
}));
vi.mock("@/lib/data/worker-core", () => ({ getWorkerCoreRow: () => coreMock() }));
vi.mock("@/lib/player-card/player-card", () => ({ getWorkerPlayerCard: () => cardMock() }));
vi.mock("@/lib/player-card/work-history", () => ({
  getOwnWorkHistory: () => ownHistoryMock(),
  readRecordedWorkFor: (...a: unknown[]) => recordedMock(...a),
}));
vi.mock("@/lib/company/employer-company-context", () => ({
  requireEmployerCompany: () => employerMock(),
}));
vi.mock("@/lib/company/company-workers", () => ({
  COMPANY_ROSTER_READ_LIMIT: 50,
  listActiveCompanyWorkers: (...a: unknown[]) => rosterMock(...a),
}));
vi.mock("@/lib/company/worker-readiness", () => ({
  getWorkerReadiness: (...a: unknown[]) => readinessMock(...a),
}));
vi.mock("@/lib/visibility/worker-identity-visibility", () => ({
  viewerHasWorkerRelation: (...a: unknown[]) => relationMock(...a),
}));
vi.mock("@/lib/journal/work-intelligence-read", () => ({
  loadWorkIntelligence: (...a: unknown[]) => intelMock(...a),
}));
vi.mock("@/lib/journal/professional-experience-read", () => ({
  readVisibleExperienceRelationships: vi.fn(async () => null),
}));
vi.mock("@/lib/journal/experience-figures", () => ({
  experienceFiguresOf: () => ({ organizationHistoryHours: null, professionalExperienceHours: null }),
}));

const { resolvePersonContext } = await import("./person-context-server");

const ME = "11111111-2222-4333-8444-555566667777";
const W = "5a0e9c2b-1d3f-4e6a-8b7c-9d0e1f2a3b4c";

function rosterRow(over: Record<string, unknown> = {}) {
  return {
    companyId: "co1",
    workerId: W,
    profileId: "p-secret",
    status: "active",
    displayName: "Rasa",
    email: "rasa@example.test",
    createdAt: "2026-01-01T00:00:00Z",
    operationsRole: null,
    operationsTitle: null,
    journalReviewEnabled: false,
    engagementContextLinked: false,
    availabilityStatus: null,
    availableFrom: null,
    locationCountry: null,
    currentProjects: [],
    professions: [],
    ...over,
  };
}

beforeEach(() => {
  for (const m of [
    getUserMock,
    coreMock,
    cardMock,
    ownHistoryMock,
    employerMock,
    rosterMock,
    readinessMock,
    recordedMock,
    relationMock,
    intelMock,
  ]) {
    m.mockReset();
  }
  getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
  coreMock.mockResolvedValue({ id: ME });
  employerMock.mockResolvedValue({ ok: true, companyId: "co1", organizationId: "org1" });
  readinessMock.mockResolvedValue(new Map());
  recordedMock.mockResolvedValue({ status: "ok", entries: [] });
  relationMock.mockResolvedValue(true);
});

describe("the viewer themself", () => {
  it("opens their own card facts and offers the existing card chip — no roster read", async () => {
    cardMock.mockResolvedValue({
      displayName: "Jonas",
      professions: [],
      availabilityStatus: null,
      availableFrom: null,
      locationCountry: null,
      evidenceEntries: 3,
      skillsDeclared: 2,
      verifiedSkills: [],
    });
    ownHistoryMock.mockResolvedValue({ status: "ok", entries: [] });
    const res = await resolvePersonContext(ME);
    expect(res.kind).toBe("context");
    if (res.kind !== "context") return;
    expect(res.view.ref).toEqual({ type: "person", id: ME });
    expect(res.view.title).toBe("Jonas");
    expect(res.view.actions).toEqual([
      { kind: "chip", chipId: "player-card", label: lookup("conversation.chat.chipMyCard") },
    ]);
    expect(rosterMock).not.toHaveBeenCalled();
  });
  it("a card read the card names as unavailable is unknown, never a real 0", async () => {
    cardMock.mockResolvedValue({
      displayName: "Jonas",
      professions: [],
      availabilityStatus: null,
      availableFrom: null,
      locationCountry: null,
      evidenceEntries: 0,
      skillsDeclared: 4,
      verifiedSkills: [],
      unavailable: ["evidenceEntries", "verifiedSkills"],
    });
    ownHistoryMock.mockResolvedValue({ status: "ok", entries: [] });
    const res = await resolvePersonContext(ME);
    if (res.kind !== "context") throw new Error("expected a view");
    const byLabel = (key: string) =>
      res.view.facts.find((f) => f.label === lookup(`workerReadiness.${key}`));
    expect(byLabel("journalEntries")).toMatchObject({ unknown: true });
    expect(byLabel("confirmedSkills")).toMatchObject({ unknown: true });
    expect(byLabel("declaredSkills")).toEqual({
      label: lookup("workerReadiness.declaredSkills"),
      value: "4",
    });
  });
});

describe("a roster person", () => {
  it("an ended link is stated with the team list's own word", async () => {
    rosterMock.mockResolvedValue({ kind: "ok", rows: [rosterRow({ status: "ended" })] });
    const res = await resolvePersonContext(W);
    expect(res.kind).toBe("context");
    if (res.kind !== "context") return;
    expect(res.view.facts[0]).toEqual({
      label: lookup("roleDashboards.company.workers.columnStatus"),
      value: lookup("roleDashboards.company.workers.statusWordEnded"),
    });
    // The roster's e-mail and profile id never reach the view.
    const json = JSON.stringify(res.view);
    expect(json).not.toContain("rasa@example.test");
    expect(json).not.toContain("p-secret");
    expect(res.view.actions).toEqual([]);
  });

  it("an active link adds no status fact", async () => {
    rosterMock.mockResolvedValue({ kind: "ok", rows: [rosterRow()] });
    const res = await resolvePersonContext(W);
    if (res.kind !== "context") throw new Error("expected a view");
    expect(res.view.facts.some((f) => f.label === lookup("roleDashboards.company.workers.columnStatus"))).toBe(
      false,
    );
  });

  it("without a working relationship the name is the anonymous token", async () => {
    rosterMock.mockResolvedValue({ kind: "ok", rows: [rosterRow()] });
    relationMock.mockResolvedValue(false);
    const res = await resolvePersonContext(W);
    if (res.kind !== "context") throw new Error("expected a view");
    expect(res.view.title).not.toBe("Rasa");
  });
});

describe("a person this viewer does not reach through the roster", () => {
  it("is told where their details open — never a false 'not on your team'", async () => {
    rosterMock.mockResolvedValue({ kind: "ok", rows: [] });
    expect(await resolvePersonContext(W)).toEqual({
      kind: "unavailable",
      reason: panel("unavailablePersonOffRoster"),
    });
  });

  it("at the roster read's bound the answer is unknown, not off-roster", async () => {
    rosterMock.mockResolvedValue({
      kind: "ok",
      rows: Array.from({ length: 50 }, (_, i) =>
        rosterRow({ workerId: `aaaaaaaa-bbbb-4ccc-8ddd-${String(i).padStart(12, "0")}` }),
      ),
    });
    expect(await resolvePersonContext(W)).toEqual({
      kind: "unavailable",
      reason: panel("unavailableGeneric"),
    });
  });

  it("an id that cannot name a worker row reads nothing", async () => {
    expect(await resolvePersonContext("nope")).toEqual({
      kind: "unavailable",
      reason: panel("unavailableGone"),
    });
    expect(coreMock).not.toHaveBeenCalled();
    expect(rosterMock).not.toHaveBeenCalled();
  });
});
