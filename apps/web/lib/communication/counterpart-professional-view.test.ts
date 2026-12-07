import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  CONTACT_FIELD_PATTERN,
  CREW_KEYS,
  ORGANIZATION_KEYS,
  PERSON_KEYS,
  counterpartViewCompleteness,
  parseCounterpartProfessionalView,
} from "./counterpart-professional-view-model";

/**
 * Counterpart professional view (owner request 2026-12-03): the recipient of
 * a request reads the initiator's professional record from the thread, and
 * NEVER their contact data. Contact protection is pinned on the server side
 * (the SQL projection) and again in the parser.
 */

const REPO = resolve(__dirname, "../../../..");
const MIGRATION = resolve(
  REPO,
  "supabase/migrations/20261207120000_conversation_counterpart_professional_view_v1.sql",
);
const ROLLBACK = resolve(
  REPO,
  "supabase/rollbacks/20261207120000_conversation_counterpart_professional_view_v1.down.sql",
);
const READER = resolve(__dirname, "counterpart-professional-view.ts");

function sqlBody(): string {
  const raw = readFileSync(MIGRATION, "utf8");
  // Code only: drop line comments (the header names the excluded fields).
  return raw
    .split(/\r?\n/)
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");
}

/** Every `'key', <expression>` pair the projection builds. */
function projectedPairs(sql: string): { key: string; expr: string }[] {
  const out: { key: string; expr: string }[] = [];
  const re = /jsonb_build_object\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql))) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    while (i < sql.length && depth > 0) {
      if (sql[i] === "(") depth++;
      else if (sql[i] === ")") depth--;
      i++;
    }
    const inner = sql.slice(start, i - 1);
    // Split top-level commas.
    const parts: string[] = [];
    let d = 0;
    let cur = "";
    for (const ch of inner) {
      if (ch === "(") d++;
      if (ch === ")") d--;
      if (ch === "," && d === 0) {
        parts.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
    if (cur.trim()) parts.push(cur.trim());
    for (let k = 0; k + 1 < parts.length; k += 2) {
      const key = /^'([a-z_]+)'$/.exec(parts[k]!)?.[1];
      if (key) out.push({ key, expr: parts[k + 1]! });
    }
  }
  return out;
}

describe("server side: the SQL projection carries no contact field", () => {
  const sql = sqlBody();
  const pairs = projectedPairs(sql);

  it("projects only allowlisted keys", () => {
    const allowed = new Set<string>([
      "basis",
      "person",
      "organization",
      "crew",
      ...PERSON_KEYS,
      ...ORGANIZATION_KEYS,
      ...CREW_KEYS,
      // nested list items
      "label",
      "is_primary",
      "slug",
      "confirmation",
      "source",
      "lang",
      "level",
      "type",
      "institution",
      "field",
      "start_year",
      "end_year",
      "is_current",
      "title",
      "achieved_at",
      "confirmed",
      "verification",
      "valid_until",
      "relationship",
      "started_at",
      "ended_at",
    ]);
    expect(pairs.length).toBeGreaterThan(30);
    for (const { key } of pairs) expect(allowed.has(key), key).toBe(true);
  });

  it("no projected key or value expression names a contact column", () => {
    for (const { key, expr } of pairs) {
      expect(CONTACT_FIELD_PATTERN.test(key), key).toBe(false);
      // a value may read a column only by an allowlisted, contact-free name
      expect(/email|phone|address|website|vat_number|registration_code|\bbio\b|\.note\b|file_path|contact/i.test(expr), expr).toBe(
        false,
      );
    }
  });

  it("lists only documents the person holds, and 'now' only for an active context", () => {
    expect(sql).toMatch(/x\.worker_id = w\.id\s+and x\.status = 'ready'\s+and x\.verification is distinct from 'rejected'/);
    expect(sql).toMatch(/'is_current', \(h\.status = 'active' and h\.started_at is not null and h\.ended_at is null\)/);
  });

  it("never returns the counterpart's profile id; the worker id only under can_view_worker", () => {
    for (const { key, expr } of pairs) {
      // a profile id may FILTER a list (`where x.profile_id = v_other`), never be a value
      const value = expr.replace(/\bwhere\b[\s\S]*$/i, "");
      expect(/profile_id|v_other|v_caller/.test(value), `${key}: ${expr}`).toBe(false);
    }
    const full = pairs.find((p) => p.key === "full_profile_worker_id");
    expect(full?.expr).toMatch(/case when public\.can_view_worker\(w\.id\) then w\.id end/);
  });

  it("a non-participant, a revoked participant or a group thread gets nothing", () => {
    expect(sql).toMatch(/v_kind is distinct from 'direct'[\s\S]*return null/);
    expect(sql).toMatch(/p\.profile_id = v_caller\s+and p\.revoked_at is null/);
    expect(sql).toMatch(/cardinality\(v_others\) <> 1/);
    expect(sql).toMatch(/if v_basis is null then\s+return null;/);
  });

  it("the counterpart must be the INITIATOR and the caller the recipient of the request", () => {
    // worker interest: in a need the caller (or an organization it manages) owns
    expect(sql).toMatch(/s\.status <> 'withdrawn'\s+and w\.profile_id = v_other\s+and \(cr\.profile_id = v_caller/);
    // service request: counterpart bought, caller provides
    expect(sql).toMatch(/sor\.buyer_id = v_other\s+and sor\.provider_id = v_caller/);
    // booking: caller is the booked worker
    expect(sql).toMatch(/w\.profile_id = v_caller\s+and \(br\.owner_id = v_other/);
    // team offer: made by the counterpart's team to a need the caller manages, named in THIS thread
    expect(sql).toMatch(/m\.conversation_id = p_conversation_id/);
    expect(sql).toMatch(/o\.offered_by = v_other or t\.owner_profile_id = v_other/);
    // scouting: the counterpart shortlisted the caller's worker record for THIS need
    expect(sql).toMatch(
      /from public\.demand_shortlist ds\s+join public\.workers w on w\.id = ds\.worker_id\s+where ds\.request_id = cr\.id\s+and ds\.owner_id = v_other\s+and ds\.status <> 'not_fit'\s+and w\.profile_id = v_caller/,
    );
    expect(sql).not.toMatch(/select 1 from public\.workers w where w\.profile_id = v_caller/);
  });

  it("an ended or refused request opens nothing (live statuses listed, fail closed)", () => {
    // interest: withdrawn closes it (applicant_identity_v1 precedent)
    expect(sql).toMatch(/s\.status <> 'withdrawn'/);
    // service request: declined / withdrawn close it
    expect(sql).toMatch(/sor\.provider_id = v_caller\s+and sor\.status in \('sent', 'accepted'\)/);
    // booking: declined / withdrawn / expired close it
    expect(sql).toMatch(/\(br\.owner_id = v_other or o\.owner_profile_id = v_other\)\s+and br\.status in \('proposed', 'accepted'\);/);
    // team offer: declined / withdrawn close it
    expect(sql).toMatch(/m\.team_offer_id is not null\s+and o\.status in \('offered', 'accepted', 'assigned'\)/);
  });

  it("a skill carries the STANDING confirmation state through the ONE shared rule, never the raw flag", () => {
    const raw = readFileSync(MIGRATION, "utf8");
    // the view reads the helper, not worker_skills.verified
    expect(sql).toContain("'confirmation', st.state");
    expect(sql).toMatch(
      /left join public\.worker_skill_confirmation_states_internal_v1\(array\[w\.id\]\) st\s+on st\.skill_id = ws\.skill_id/,
    );
    expect(sql).not.toMatch(/'verified', ws\.verified/);
    // the helper has no grant at all; the cross-party reader keeps its gate and calls the helper
    expect(raw).toContain(
      "revoke all on function public.worker_skill_confirmation_states_internal_v1(uuid[]) from public, anon, authenticated, service_role;",
    );
    expect(raw).not.toMatch(/grant execute on function public\.worker_skill_confirmation_states_internal_v1/);
    expect(raw).toMatch(/security invoker/);
    expect(sql).toMatch(/where w\.id = any \(p_worker_ids\)\s+and public\.can_view_worker\(w\.id\)\)\) h;/);
    // the rule body is the 20261021095500 body, unchanged from "flagged" on
    const std = readFileSync(resolve(REPO, "supabase/migrations/20261021095500_worker_skill_confirmation_standing_v1.sql"), "utf8");
    const rule = std.slice(std.indexOf("  flagged as ("), std.indexOf("    from flagged f;") + "    from flagged f;".length);
    expect(rule.length).toBeGreaterThan(2000);
    expect(raw).toContain(rule);
    // the rollback restores the original body byte for byte
    const rb = readFileSync(ROLLBACK, "utf8");
    const orig = std.slice(std.indexOf("create or replace function public.worker_skill_confirmations_standing_v1"), std.indexOf("end $$;") + "end $$;".length);
    expect(orig.length).toBeGreaterThan(3000);
    expect(rb).toContain(orig);
    expect(rb).toContain("drop function if exists public.worker_skill_confirmation_states_internal_v1(uuid[]);");
  });

  it("returns no project count (the public profile exposes no project data)", () => {
    expect(sql).not.toMatch(/completed_projects|public\.projects\b/);
  });

  it("never returns a crew member: team level only", () => {
    expect(sql).not.toMatch(/team_memberships|team_members\b|organization_members/);
    expect(sql).toMatch(/'members_shared', false/);
  });

  it("is a revoked-from-anon SECURITY DEFINER read with a rollback", () => {
    const raw = readFileSync(MIGRATION, "utf8");
    expect(raw).toMatch(/security definer/);
    expect(raw).toMatch(/set search_path = public, pg_temp/);
    expect(raw).toMatch(/revoke all on function public\.conversation_counterpart_professional_view_v1\(uuid\) from public, anon;/);
    expect(raw).toMatch(/grant execute on function public\.conversation_counterpart_professional_view_v1\(uuid\) to authenticated;/);
    expect(raw).not.toMatch(/\b(insert into|update public|delete from)\b/i);
    expect(readFileSync(ROLLBACK, "utf8")).toMatch(
      /drop function if exists public\.conversation_counterpart_professional_view_v1\(uuid\);/,
    );
  });

  it("the app reader reads nothing else (no table, no second profile read)", () => {
    const src = readFileSync(READER, "utf8");
    expect(src).not.toMatch(/\.from\(/);
    expect(src.match(/\.rpc\(/g)?.length).toBe(1);
    expect(src).toMatch(/rpc\("conversation_counterpart_professional_view_v1"/);
  });
});

describe("parser: allowlist only, honest emptiness", () => {
  const person = {
    display_name: " Jonas ",
    headline: "Tiler",
    country: "LT",
    availability_status: "available",
    available_from: null,
    full_profile_worker_id: "not-a-uuid",
    professions: [{ label: "Tiler", is_primary: true }],
    skills: [
      { slug: "tiling", confirmation: "standing", source: "journal" },
      { slug: "plastering", confirmation: "self_confirmed", source: "self" },
      { slug: "welding", verified: true, source: "manager_confirmed" },
      { slug: "glazing", confirmation: "certified", source: null },
    ],
    languages: [{ lang: "lt", level: "native" }],
    education: [],
    achievements: [],
    documents: [{ type: "a1", verification: "verified", valid_until: "2027-01-01", file_path: "x/y.pdf" }],
    work_history: [],
    // a future, unexpected column must be dropped
    email: "someone@example.test",
    phone: "+37000000000",
  };

  it("drops every unexpected key, including contact fields", () => {
    const view = parseCounterpartProfessionalView({ basis: "demand_interest", person, organization: null, crew: null });
    expect(view).not.toBeNull();
    const json = JSON.stringify(view);
    expect(json).not.toMatch(/someone@example|\+370|file_path|x\/y\.pdf/);
    expect(view!.person!.displayName).toBe("Jonas");
    expect(view!.person!.fullProfileWorkerId).toBeNull();
  });

  it("only a known confirmation state survives; the raw verified flag never reads as one", () => {
    const view = parseCounterpartProfessionalView({ basis: "demand_interest", person });
    expect(view!.person!.skills.map((s) => [s.slug, s.confirmation])).toEqual([
      ["tiling", "standing"],
      ["plastering", "self_confirmed"],
      ["welding", null],
      ["glazing", null],
    ]);
  });

  it("an unknown basis or an empty answer is nothing, never an invented profile", () => {
    expect(parseCounterpartProfessionalView(null)).toBeNull();
    expect(parseCounterpartProfessionalView({ basis: "other", person })).toBeNull();
    expect(parseCounterpartProfessionalView({ basis: "booking", person: null, organization: null, crew: null })).toBeNull();
  });

  it("crew members are never shared, whatever the answer says", () => {
    const view = parseCounterpartProfessionalView({
      basis: "team_offer",
      organization: { name: "Brigade A", activity_areas: ["subcontractor"] },
      crew: { team_name: "Brigade A", member_count_at_offer: 4, offer_status: "offered", members_shared: true, members: [{ name: "x" }] },
    });
    expect(view!.crew!.membersShared).toBe(false);
    expect(JSON.stringify(view)).not.toMatch(/"members"/);
  });

  it("a thin record says so", () => {
    const thin = parseCounterpartProfessionalView({
      basis: "service_request",
      person: { display_name: "A", professions: [], skills: [] },
    });
    expect(counterpartViewCompleteness(thin!)).toBe("thin");
    const rich = parseCounterpartProfessionalView({ basis: "demand_interest", person });
    expect(counterpartViewCompleteness(rich!)).toBe("enough");
  });

  it("no project count reaches the view, whatever the answer says", () => {
    const view = parseCounterpartProfessionalView({ basis: "booking", organization: { name: "Co", completed_projects: 7 } });
    expect(view!.organization!.name).toBe("Co");
    expect(JSON.stringify(view)).not.toMatch(/completed|project/i);
  });
});
