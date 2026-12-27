import { createClient } from "@supabase/supabase-js";
import { renderToStaticMarkup } from "react-dom/server";
import { OrganizationHistoryPage } from "@/app/[locale]/dashboard/profile/organization-history-page";
import { describe, expect, it, vi } from "vitest";
import type { DomainCaller } from "@/lib/domain/caller";
import { listMyOrganizationEvidence } from "./import-core";
import { parseSubjectHistoryPosition, subjectHistoryHref, type SubjectHistoryPosition } from "./subject-history-page";

vi.mock("server-only", () => ({}));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/i18n/navigation", () => ({ Link: "a" }));
vi.mock("./roster-link-actions", () => ({ respondToRosterLinkAction: vi.fn() }));
vi.mock("./dispute-actions", () => ({ disputeEvidenceRecordAction: vi.fn(), withdrawEvidenceContestAction: vi.fn() }));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const person = uuid(800);
const user = uuid(900);
const org = uuid(999);
const day = "2024-06-11";

function row(n: number, date: string | null, corrected = false) {
  return {
    id: uuid(n), activity_date: date, organization_person_id: person, organization_id: org,
    original_text: `Recorded work ${n}`, hours: 2, evidence_state: "ORGANIZATION_REPORTED",
    organization_people: { linked_profile_id: user, display_name: "Worker", relationship_kind: "employee" },
    organization_evidence_events: corrected ? [{ event_type: "corrected", actor_profile_id: user, created_at: "2025-01-02T00:00:00Z" }] : [],
  };
}

const link = (id: string, orgId = org, name: string | null = "Organization") => ({
  id, organization_id: orgId, link_state: "linked", link_method: "worker_confirmed",
  organizations: name ? { display_name: name } : null,
});

function fixture(rows: ReturnType<typeof row>[], people = [link(person)], formerOrg?: string) {
  const calls: URLSearchParams[] = [];
  const pagePeople: URLSearchParams[] = [];
  const historicalNames: unknown[] = [];
  let linked = true;
  let failureCode: string | null = null;
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const q = url.searchParams;
    if (url.pathname.endsWith("/organization_people")) {
      expect(q.get("linked_profile_id")).toBe(`eq.${user}`);
      const ids = q.get("id");
      if (ids) {
        pagePeople.push(q);
        expect(q.get("link_state")).toBe("eq.linked");
        expect(q.get("link_method")).toBe("eq.worker_confirmed");
      }
      return Response.json(linked
        ? people.filter(p => !ids || ids === `in.(${p.id})`).slice(0, Number(q.get("limit")))
        : []);
    }
    if (url.pathname.endsWith("/rpc/my_historical_organization_names_v2")) {
      const args = JSON.parse(String(init?.body));
      historicalNames.push(args);
      return Response.json(formerOrg && args.p_org_ids.includes(formerOrg)
        ? [{ organization_id: formerOrg, display_name: "Former organization" }] : []);
    }
    expect(url.pathname).toMatch(/\/organization_evidence_records$/);
    expect(q.get("select")).toContain("organization_people!inner(");
    expect(q.get("organization_people.linked_profile_id")).toBe(`eq.${user}`);
    expect(q.get("organization_people.link_state")).toBe("eq.linked");
    expect(q.get("organization_people.link_method")).toBe("eq.worker_confirmed");
    expect(q.get("order")).toBe("activity_date.desc,id.asc");
    expect(q.get("limit")).toBe("101");
    calls.push(q);
    if (failureCode) return Response.json({ code: failureCode }, { status: failureCode === "42501" ? 403 : 404 });
    const or = q.get("or");
    const id = or?.match(/id\.gt\.([a-f0-9-]{36})/)?.[1];
    const previousDay = or?.match(/activity_date\.lt\.(\d{4}-\d{2}-\d{2})/)?.[1];
    const selected = rows.filter(r => !id
      || (previousDay ? r.activity_date !== null && (r.activity_date < previousDay || (r.activity_date === previousDay && r.id > id))
        : r.activity_date !== null || r.id > id));
    return Response.json(selected.slice(0, 101));
  });
  const caller: DomainCaller = {
    userId: user,
    supabase: createClient("https://example.invalid", "synthetic-only", {
      global: { fetch }, auth: { autoRefreshToken: false, persistSession: false },
      // This fixture exercises PostgREST only. It must never open a realtime connection.
      realtime: { transport: class { constructor() { throw new Error("Unexpected realtime connection"); } } as never },
    }),
  };
  return {
    read: (after: SubjectHistoryPosition | null) => listMyOrganizationEvidence(caller, { page: { after } }),
    caller, calls, pagePeople, historicalNames, revoke: () => { linked = false; }, fail: (code = "42501") => { failureCode = code; },
  };
}

describe("the subject's paged organization history", () => {
  it("uses only a strict date plus record ID from public links", () => {
    const id = uuid(7);
    for (const bad of [null, [`period.${id}`], `2024-02-31.${id}`, `period.${id}.more`, `period.${id},extra`]) {
      expect(parseSubjectHistoryPosition(bad)).toBeNull();
    }
    for (const position of [{ activityDate: "2024-02-29", id }, { activityDate: null, id }]) {
      const url = new URL(subjectHistoryHref(position), "https://example.invalid");
      expect(parseSubjectHistoryPosition(url.searchParams.get("historyAfter"))).toEqual(position);
    }
  });

  it("crosses ties, null dates and a fully corrected page; insertion before the cursor never repeats a record", async () => {
    const rows = [
      ...Array.from({ length: 100 }, (_, i) => row(i + 1, null, true)),
      ...Array.from({ length: 101 }, (_, i) => row(i + 101, day)),
      row(202, "2024-05-01"),
    ];
    const db = fixture(rows);
    const first = await db.read(null);
    if (first.kind !== "ok" || !first.nextPage) throw new Error("Missing first page");
    expect(first.records).toEqual([]);
    expect(first.nextPage).toEqual({ activityDate: null, id: uuid(100) });
    rows.unshift(row(0, null));
    const second = await db.read(first.nextPage);
    if (second.kind !== "ok" || !second.nextPage) throw new Error("Missing second page");
    expect(db.calls[1].get("or")).toBe(`(activity_date.not.is.null,and(activity_date.is.null,id.gt.${uuid(100)}))`);
    expect(second.records.map(r => r.id)).toEqual(rows.slice(101, 201).map(r => r.id));
    expect(second.records[0]).toMatchObject({ text: "Recorded work 101", hours: 2, state: "ORGANIZATION_REPORTED", independentlyVerified: false });
    expect(second.nextPage).toEqual({ activityDate: day, id: uuid(200) });
    const last = await db.read(second.nextPage);
    if (last.kind !== "ok") throw new Error("Missing last page");
    expect(db.calls[2].get("or")).toBe(`(activity_date.lt.${day},and(activity_date.eq.${day},id.gt.${uuid(200)}))`);
    expect(last.records.map(r => r.id)).toEqual([uuid(201), uuid(202)]);
    expect(last.nextPage).toBeNull();
    db.revoke();
    const revoked = await db.read(second.nextPage);
    expect(revoked).toMatchObject({ kind: "ok", records: [], nextPage: null });
    expect(db.calls).toHaveLength(3);
  });

  it("shows a former organization's authorized name on records beyond the 200-link roster window", async () => {
    const formerOrg = uuid(4500);
    const outside = uuid(4501);
    const people = [...Array.from({ length: 200 }, (_, i) => link(uuid(3000 + i))), link(outside, formerOrg, null)];
    const db = fixture([{ ...row(405, day), organization_id: formerOrg, organization_person_id: outside }], people, formerOrg);
    const history = await db.read(null);
    if (history.kind !== "ok") throw new Error("Missing first page");
    expect(history.links).toHaveLength(200);
    expect(history.organizationNames[outside]).toBe("Former organization");
    expect(history.pendingOffers).toEqual([]);
    const html = renderToStaticMarkup(await OrganizationHistoryPage({ caller: db.caller, after: { id: uuid(400), activityDate: day } }));
    expect(html).toContain("Recorded work 405");
    expect(html).toContain("Former organization");
    expect(db.pagePeople.map(q => [q.get("id"), q.get("limit")])).toEqual([
      [`in.(${outside})`, "1"], [`in.(${outside})`, "1"],
    ]);
    expect(db.historicalNames).toEqual([{ p_org_ids: [formerOrg] }, { p_org_ids: [formerOrg] }]);
  });

  it("resolves the page's former organization when its roster row was present but outside the first 100 name lookups", async () => {
    const people = Array.from({ length: 101 }, (_, i) => link(uuid(5000 + i), uuid(6000 + i), null));
    const last = people[100];
    const db = fixture([
      { ...row(404, day), organization_id: people[0].organization_id, organization_person_id: people[0].id },
      { ...row(405, day), organization_id: last.organization_id, organization_person_id: last.id },
    ], people, last.organization_id);
    const history = await db.read(null);
    if (history.kind !== "ok") throw new Error("Missing first page");
    expect(history.organizationNames[last.id]).toBe("Former organization");
    expect(history.organizationNames[people[0].id]).toBeUndefined();
    expect(history.links).toHaveLength(101);
    expect(db.pagePeople.map(q => q.get("id"))).toEqual([`in.(${last.id})`]);
    expect(db.historicalNames).toEqual([
      { p_org_ids: people.slice(0, 100).map(p => p.organization_id) },
      { p_org_ids: [last.organization_id] },
    ]);
  });

  it("a corrected continuation page leads on without claiming the history is empty", async () => {
    const db = fixture([
      ...Array.from({ length: 100 }, (_, i) => row(101 + i, day, true)),
      row(201, day),
    ]);
    const html = renderToStaticMarkup(await OrganizationHistoryPage({ caller: db.caller, after: { id: uuid(100), activityDate: day } }));
    expect(html).toContain(subjectHistoryHref({ activityDate: day, id: uuid(200) }));
    expect(html).not.toContain("summaryRecords");
  });

  it("renders the original old report and its existing contest and withdrawal controls after each read", async () => {
    const report = row(105, day);
    const db = fixture([report]);
    const render = async () => renderToStaticMarkup(await OrganizationHistoryPage({
      caller: db.caller, after: { id: uuid(100), activityDate: day },
    }));
    const first = await render();
    expect(first).toContain("Recorded work 105");
    expect(first).toContain('data-testid="evidence-dispute-open"');
    expect(first).toContain('data-independently-verified="false"');
    report.organization_evidence_events.push({ event_type: "disputed", actor_profile_id: user, created_at: "2025-01-03T00:00:00Z" });
    const disputed = await render();
    expect(disputed).toContain('data-testid="evidence-dispute-withdraw"');
    expect(disputed).toContain(`name="record_id" value="${report.id}"`);
    report.organization_evidence_events.push({ event_type: "dispute_withdrawn", actor_profile_id: user, created_at: "2025-01-04T00:00:00Z" });
    const withdrawn = await render();
    expect(withdrawn).toContain("Recorded work 105");
    expect(withdrawn).toContain('data-testid="evidence-dispute-withdrawn-history"');
    expect(withdrawn).toContain('data-testid="evidence-dispute-open"');
    for (const code of ["42501", "42P01"]) {
      db.fail(code);
      const unavailable = await render();
      expect(unavailable).toContain("profileReadUnavailable");
      expect(unavailable).not.toContain("summaryRecords");
    }
  });

  it("an inaccessible page remains an error; an exact full page has no further link", async () => {
    const db = fixture(Array.from({ length: 100 }, (_, i) => row(i, day)));
    expect(await db.read(null)).toMatchObject({ kind: "ok", nextPage: null });
    db.fail();
    expect((await db.read({ activityDate: day, id: uuid(3) })).kind).not.toBe("ok");
  });
});
