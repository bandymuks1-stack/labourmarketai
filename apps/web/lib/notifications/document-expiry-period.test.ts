import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { DOCUMENT_EXPIRING_WINDOW_DAYS } from "@/lib/config/documents";
import { dedupePeriodTag, notificationDedupeKey } from "./events";
import {
  EARLIER_KEY_CHANGE_MARGIN_MS,
  earlierKeyCoversCurrentEnd,
  expiryWindowOpens,
  canOpenOrgDocumentInApp,
  memberAccessFromRow,
  memberCanReadOrgDocument,
  orgDocumentRecheckVerdict,
} from "./event-emitters";
import { activeRoleOpensOrgRegister, heldRolesOpenOrgRegister } from "@/lib/company/role-capabilities";

/**
 * A RENEWED DOCUMENT IS REMINDED AGAIN (rows 2.18 / 3.29).
 *
 * A worker's document is renewed IN PLACE (`upsert_worker_document` updates
 * the same row), and so is an organization register entry. The expiry bell
 * was deduped per document, so after the first reminder a renewed document
 * that neared its NEW end date was never announced again. The key now names
 * the validity end; the old per-document key still stops a repeat for the
 * period it already announced.
 */
describe("document expiry dedupe key", () => {
  beforeEach(() => {
    vi.stubEnv("CONVERSATION_TOKEN_SECRET", "a".repeat(64));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("the period tag is keyed: without the server key it cannot be recomputed from the entity id and day", () => {
    const keyed = dedupePeriodTag("d1", "2027-03-31");
    const plain = `p${createHash("sha256").update("d1|2027-03-31").digest("hex").slice(0, 12)}`;
    expect(keyed).not.toBe(plain);
    vi.stubEnv("CONVERSATION_TOKEN_SECRET", "b".repeat(64));
    expect(dedupePeriodTag("d1", "2027-03-31")).not.toBe(keyed);
  });

  it("no usable server key → the reminder is never refused: a salted opaque tag, else the plain key", () => {
    vi.stubEnv("CONVERSATION_TOKEN_SECRET", "");
    const salt = "2026-01-05T10:11:12.345678+00:00";
    const salted = dedupePeriodTag("d1", "2027-03-31", salt);
    expect(salted).toMatch(/^s[0-9a-f]{12}$/);
    // Not the brute-forceable plain hash of (entity, day).
    expect(salted).not.toBe(
      `s${createHash("sha256").update("d1|2027-03-31").digest("hex").slice(0, 12)}`,
    );
    // Stable for the same period; a renewal (new end, same row) is a new tag.
    expect(dedupePeriodTag("d1", "2027-03-31", salt)).toBe(salted);
    expect(dedupePeriodTag("d1", "2028-03-31", salt)).not.toBe(salted);
    // A different row (different created_at) never shares the tag.
    expect(dedupePeriodTag("d1", "2027-03-31", "2026-01-05T10:11:12.345679+00:00")).not.toBe(salted);
    const key = notificationDedupeKey("document_expiring", "d1", "2027-03-31", salt);
    expect(key).toBe(`document_expiring:d1:${salted}`);
    expect(key).not.toContain("2027");
    // Neither key nor salt: the plain per-entity key, never null.
    expect(dedupePeriodTag("d1", "2027-03-31")).toBeNull();
    expect(notificationDedupeKey("document_expiring", "d1", "2027-03-31")).toBe("document_expiring:d1");
  });

  it("with a server key the salt is ignored (the HMAC tag)", () => {
    expect(dedupePeriodTag("d1", "2027-03-31", "x")).toBe(dedupePeriodTag("d1", "2027-03-31"));
    expect(dedupePeriodTag("d1", "2027-03-31")).toMatch(/^p[0-9a-f]{12}$/);
  });

  it("names the validity period", () => {
    expect(notificationDedupeKey("document_expiring", "d1", "2027-03-31")).toBe(
      `document_expiring:d1:${dedupePeriodTag("d1", "2027-03-31")}`,
    );
  });

  it("the key never spells the validity end — only a short opaque tag", () => {
    const key = notificationDedupeKey("document_expiring", "d1", "2027-03-31");
    expect(key).not.toContain("2027");
    expect(key).not.toContain("03-31");
    expect(key).toMatch(/^document_expiring:d1:p[0-9a-f]{12}$/);
  });

  it("a new validity end is a new key; the same end is the same key", () => {
    const a = notificationDedupeKey("document_expiring", "d1", "2027-03-31");
    expect(notificationDedupeKey("document_expiring", "d1", "2028-03-31")).not.toBe(a);
    expect(notificationDedupeKey("document_expiring", "d1", "2027-03-31")).toBe(a);
  });

  it("without a period (or with anything that is not a calendar day) the key is unchanged", () => {
    expect(notificationDedupeKey("document_expiring", "d1")).toBe("document_expiring:d1");
    expect(notificationDedupeKey("document_expiring", "d1", "soon")).toBe("document_expiring:d1");
    expect(notificationDedupeKey("job_alert", "x")).toBe("job_alert:x");
  });

  it("the window opens the configured number of days before the end of the last valid day", () => {
    const opens = expiryWindowOpens("2027-03-31");
    expect(new Date(opens).toISOString()).toBe(
      new Date(Date.parse("2027-03-31T23:59:59Z") - DOCUMENT_EXPIRING_WINDOW_DAYS * 86_400_000).toISOString(),
    );
  });
});

describe("both expiry emitters use the period and respect the earlier key", () => {
  const src = readFileSync(resolve(__dirname, "event-emitters.ts"), "utf8");
  it("worker and organization documents pass their validity end as the period", () => {
    expect(src.match(/dedupePeriod: doc\.until,/g)?.length).toBe(2);
    expect(src.match(/dedupeSalt: doc\.createdAt \?\? undefined,/g)?.length).toBe(2);
    expect(src).toContain('entityType: "worker_document"');
    expect(src).toContain('entityType: "org_document"');
  });
  it("both emitters make ONE earlier-key read for all their expiring documents", () => {
    expect(src.match(/const announced = await announcedUnderEarlierKey\(admin, expiring[,)]/g)?.length).toBe(2);
    // The organization read counts only rows naming its organization.
    expect(src).toMatch(
      /announcedUnderEarlierKey\(admin, expiring, \{\s*requireOrganizationId: organizationId,\s*\}\)/,
    );
    // No per-row lookup left inside the organization loop.
    expect(src).not.toMatch(/await announcedUnderEarlierKey\(admin, recipient/);
  });
  it("the organization emitter reaches only ACTIVE members (a creator who left hears nothing)", () => {
    const org = src.slice(src.indexOf("export function emitOrgDocumentExpiringNotifications"));
    expect(org).toContain("const { roles } = await activeOrganizationMemberRoles(");
    expect(org).toContain("pickOrgDocumentExpiryRecipient(row, roles)");
    const helper = src.slice(src.indexOf("async function activeOrganizationMemberRoles"));
    expect(helper).toContain('.from("company_memberships")');
    expect(helper).toContain('.eq("status", "active")');
    expect(helper).toContain('.in("profile_id", chunk)');
  });
  it("both emitters read the document's updated_at to tell a renewal from the announced period", () => {
    expect(src).toContain('.select("id, status, valid_until, updated_at, created_at")');
    expect(src).toContain('.select("id, expires_on, responsible_profile_id, created_by, updated_at, created_at, classification")');
  });
});

/**
 * The earlier per-document key stored no end date, so an old announcement
 * suppresses the new-key reminder ONLY when it is provably about the current
 * end: the document has not changed since, and the announcement fell in the
 * current end's window. Otherwise the reminder goes out (at most one repeat,
 * never a missed one).
 */
describe("an earlier-key announcement covers the current end only when provable", () => {
  it("SHORT RENEWAL: end 03-31 announced 03-10, renewed to 04-05 (window opens 03-06) — announced again", () => {
    // The announcement (03-10) falls inside the NEW window, which is exactly
    // the case the window-only rule got wrong.
    expect(Date.parse("2027-03-10T08:00:00Z")).toBeGreaterThanOrEqual(expiryWindowOpens("2027-04-05"));
    expect(
      earlierKeyCoversCurrentEnd({
        announcedAt: "2027-03-10T08:00:00Z",
        until: "2027-04-05",
        updatedAt: "2027-03-20T12:00:00Z",
      }),
    ).toBe(false);
  });

  it("unchanged since the announcement, inside its window — already announced, not repeated", () => {
    expect(
      earlierKeyCoversCurrentEnd({
        announcedAt: "2027-03-10T08:00:00Z",
        until: "2027-03-31",
        updatedAt: "2027-01-02T09:00:00Z",
      }),
    ).toBe(true);
  });

  it("long renewal: the announcement predates the new window — announced again", () => {
    expect(
      earlierKeyCoversCurrentEnd({
        announcedAt: "2027-03-10T08:00:00Z",
        until: "2028-03-31",
        updatedAt: "2027-03-20T12:00:00Z",
      }),
    ).toBe(false);
  });

  it("OVERLAPPING WINDOWS: legacy reminder Nov 25 for a Nov 30 end, renewed to Dec 20 — the December reminder is sent", () => {
    // Nov 25 lies inside the Dec 20 window too; the renewal (updated after the
    // reminder) is what proves the reminder was about the old end.
    expect(Date.parse("2026-11-25T09:00:00Z")).toBeGreaterThanOrEqual(expiryWindowOpens("2026-12-20"));
    expect(
      earlierKeyCoversCurrentEnd({
        announcedAt: "2026-11-25T09:00:00Z",
        until: "2026-12-20",
        updatedAt: "2026-11-28T10:00:00Z",
      }),
    ).toBe(false);
  });

  it("an unknown change time is doubt — announced (at most one repeat)", () => {
    expect(
      earlierKeyCoversCurrentEnd({ announcedAt: "2027-03-10T08:00:00Z", until: "2027-03-31", updatedAt: null }),
    ).toBe(false);
    expect(
      earlierKeyCoversCurrentEnd({ announcedAt: "not a time", until: "2027-03-31", updatedAt: "2027-01-02T09:00:00Z" }),
    ).toBe(false);
  });
});

describe("an earlier-key reminder landing close to a change is doubt", () => {
  it("DEPLOY RACE: an old emitter's insert lands just AFTER a renewal — announced again", () => {
    // Renewed 12:00:00; the old code's detached insert (about the OLD end)
    // is stamped 12:00:02, inside the new end's window.
    expect(
      earlierKeyCoversCurrentEnd({
        announcedAt: "2027-03-20T12:00:02Z",
        until: "2027-04-05",
        updatedAt: "2027-03-20T12:00:00Z",
      }),
    ).toBe(false);
  });

  it("a reminder well after the last change still counts", () => {
    const updated = Date.parse("2027-03-10T09:00:00Z");
    expect(
      earlierKeyCoversCurrentEnd({
        announcedAt: new Date(updated + EARLIER_KEY_CHANGE_MARGIN_MS).toISOString(),
        until: "2027-03-31",
        updatedAt: "2027-03-10T09:00:00Z",
      }),
    ).toBe(true);
  });
});

describe("an organization entry's reminder follows the entry's read rule", () => {
  const base = { recipient: "p", responsibleProfileId: null, classification: "standard" } as const;
  it("not an active member — no", () => {
    expect(memberCanReadOrgDocument({ ...base, role: undefined })).toBe(false);
  });
  it("a plain member reads a standard entry", () => {
    expect(memberCanReadOrgDocument({ ...base, role: "member" })).toBe(true);
  });
  it("a creator DEMOTED to member does not hear about a classified entry", () => {
    expect(memberCanReadOrgDocument({ ...base, role: "member", classification: "classified" })).toBe(false);
  });
  it("an owner or admin reads a classified entry", () => {
    expect(memberCanReadOrgDocument({ ...base, role: "admin", classification: "classified" })).toBe(true);
    expect(memberCanReadOrgDocument({ ...base, role: "owner", classification: "classified" })).toBe(true);
  });
  it("the responsible person reads a classified entry", () => {
    expect(
      memberCanReadOrgDocument({ ...base, role: "member", responsibleProfileId: "p", classification: "classified" }),
    ).toBe(true);
  });
  it("an unknown classification is treated as classified", () => {
    expect(memberCanReadOrgDocument({ ...base, role: "member", classification: null })).toBe(false);
  });
  it("the responsible person reads it WITHOUT a membership (manages_org_document_v1)", () => {
    expect(
      memberCanReadOrgDocument({ ...base, role: undefined, responsibleProfileId: "p", classification: "classified" }),
    ).toBe(true);
  });
});

describe("insert-time re-check of an organization reminder", () => {
  const doc = { recipient: "p", until: "2027-03-31" };
  const row = {
    organization_id: "org",
    status: "active",
    expires_on: "2027-03-31",
    responsible_profile_id: null,
    classification: "classified",
  };
  it("a member removed since the snapshot is skipped", () => {
    expect(orgDocumentRecheckVerdict({ organizationId: "org", doc, row, holdsRegisterRole: true, memberRole: undefined })).toBe("ineligible");
  });
  it("an owner still active is eligible", () => {
    expect(orgDocumentRecheckVerdict({ organizationId: "org", doc, row, holdsRegisterRole: true, memberRole: "owner" })).toBe("eligible");
  });
  it("demoted to member on a classified entry is skipped", () => {
    expect(orgDocumentRecheckVerdict({ organizationId: "org", doc, row, holdsRegisterRole: true, memberRole: "member" })).toBe("ineligible");
  });
  it("an entry renewed, archived or gone since the snapshot is skipped", () => {
    expect(orgDocumentRecheckVerdict({ organizationId: "org", doc, row: { ...row, expires_on: "2028-03-31" }, holdsRegisterRole: true, memberRole: "owner" })).toBe("ineligible");
    expect(orgDocumentRecheckVerdict({ organizationId: "org", doc, row: { ...row, status: "archived" }, holdsRegisterRole: true, memberRole: "owner" })).toBe("ineligible");
    expect(orgDocumentRecheckVerdict({ organizationId: "org", doc, row: null, holdsRegisterRole: true, memberRole: "owner" })).toBe("ineligible");
  });
  it("the responsible person WITHOUT a membership reads under RLS but cannot open it in the app: no bell", () => {
    expect(
      orgDocumentRecheckVerdict({ organizationId: "org", doc, row: { ...row, responsible_profile_id: "p" }, holdsRegisterRole: true, memberRole: undefined }),
    ).toBe("ineligible");
  });
  it("the responsible person with a register-opening role is eligible on a classified entry", () => {
    expect(
      orgDocumentRecheckVerdict({ organizationId: "org", doc, row: { ...row, responsible_profile_id: "p" }, holdsRegisterRole: true, memberRole: "manager" }),
    ).toBe("eligible");
  });
  it("a `member` is blocked by the register's role gate even as the responsible person", () => {
    expect(
      orgDocumentRecheckVerdict({ organizationId: "org", doc, row: { ...row, responsible_profile_id: "p", classification: "standard" }, holdsRegisterRole: true, memberRole: "member" }),
    ).toBe("ineligible");
  });
});

describe("canOpenOrgDocumentInApp: membership + register role gate + held role + read access", () => {
  const base = { recipient: "p", holdsRegisterRole: true, responsibleProfileId: null, classification: "standard" } as const;
  it("follows the employer-surface gate the register uses", () => {
    expect(canOpenOrgDocumentInApp({ ...base, role: undefined })).toBe(false);
    expect(canOpenOrgDocumentInApp({ ...base, role: "member" })).toBe(false);
    expect(canOpenOrgDocumentInApp({ ...base, role: "manager" })).toBe(true);
    expect(canOpenOrgDocumentInApp({ ...base, role: "external_manager" })).toBe(true);
    expect(canOpenOrgDocumentInApp({ ...base, role: "not-a-role" })).toBe(false);
  });
  it("does not depend on the workspace in use right now: the membership and role decide (the ?org= link offers the switch)", () => {
    // A manager currently in their personal workspace can open the entry
    // after switching, so the predicate takes no acting role at all.
    const src = readFileSync(resolve(__dirname, "event-emitters.ts"), "utf8");
    const fn = src.slice(
      src.indexOf("export function canOpenOrgDocumentInApp"),
      src.indexOf("export function pickOrgDocumentExpiryRecipient"),
    );
    expect(fn).not.toContain("actingRole");
    expect(fn).not.toContain("activeRoleOpensOrgRegister");
    expect(src).not.toContain('.select("id, active_role")');
  });
  it("the Documents page keeps its own acting-role gate (one function)", () => {
    const page = readFileSync(resolve(__dirname, "..", "..", "app", "[locale]", "dashboard", "documents", "page.tsx"), "utf8");
    expect(page).toContain("activeRoleOpensOrgRegister(activeRole)");
    expect(page).not.toMatch(/new Set<Role>\(\["company", "agency"\]\)/);
    expect(activeRoleOpensOrgRegister("company")).toBe(true);
    expect(activeRoleOpensOrgRegister("agency")).toBe(true);
    expect(activeRoleOpensOrgRegister("worker")).toBe(false);
    expect(activeRoleOpensOrgRegister(null)).toBe(false);
  });
  it("needs a HELD company/agency profile role: a worker-only manager would stay a worker after switching", () => {
    expect(canOpenOrgDocumentInApp({ ...base, role: "manager", holdsRegisterRole: false })).toBe(false);
    expect(canOpenOrgDocumentInApp({ ...base, role: "owner", holdsRegisterRole: false })).toBe(false);
    expect(heldRolesOpenOrgRegister(["worker"])).toBe(false);
    expect(heldRolesOpenOrgRegister(["worker", "company"])).toBe(true);
    expect(heldRolesOpenOrgRegister(["agency"])).toBe(true);
    expect(heldRolesOpenOrgRegister([])).toBe(false);
  });
  it("reads the held roles from the embedded membership row (role only, the service_role grant); missing = none", () => {
    const held = (roles: unknown) => memberAccessFromRow({ profile_id: "p", role: "manager", profiles: roles });
    expect(held({ profile_roles: [{ role: "company" }] })).toEqual({ role: "manager", holdsRegisterRole: true });
    expect(held([{ profile_roles: [{ role: "agency" }] }]).holdsRegisterRole).toBe(true);
    expect(held({ profile_roles: [{ role: "company", is_active: false }] }).holdsRegisterRole).toBe(false);
    expect(held({ profile_roles: [{ role: "worker" }] }).holdsRegisterRole).toBe(false);
    expect(held(null).holdsRegisterRole).toBe(false);
    expect(held(undefined).holdsRegisterRole).toBe(false);
  });
  it("the re-check verdict is ineligible without a held register role", () => {
    const row = { organization_id: "org", status: "active", expires_on: "2027-03-31", responsible_profile_id: null, classification: "standard" };
    expect(
      orgDocumentRecheckVerdict({ organizationId: "org", doc: { recipient: "p", until: "2027-03-31" }, row, memberRole: "owner", holdsRegisterRole: false }),
    ).toBe("ineligible");
  });
  it("still needs read access: a manager cannot open a classified entry unless responsible", () => {
    expect(canOpenOrgDocumentInApp({ ...base, role: "manager", classification: "classified" })).toBe(false);
    expect(
      canOpenOrgDocumentInApp({ ...base, role: "manager", classification: "classified", responsibleProfileId: "p" }),
    ).toBe(true);
    expect(canOpenOrgDocumentInApp({ ...base, role: "admin", classification: "classified" })).toBe(true);
  });
});
