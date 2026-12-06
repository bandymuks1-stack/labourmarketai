import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { addOwnProfession } from "./actions";

const id = "0746c109-e9cc-483a-ac33-b7f731a1a744";
const selected = "suvirintojas";
const records = vi.hoisted(() => ({
  signedIn: true,
  worker: true,
  occupation: true,
  label: true,
  duplicate: false,
  unavailable: false,
  reads: [] as string[],
  writes: [] as Record<string, unknown>[],
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: records.signedIn ? { id: "owner" } : null } }) },
    from(table: string) {
      const filters: Record<string, unknown> = {};
      return {
        select() { return this; },
        limit() { return this; },
        eq(key: string, value: unknown) { filters[key] = value; return this; },
        insert(row: Record<string, unknown>) {
          expect(table).toBe("worker_professions");
          records.writes.push(row);
          return this;
        },
        async maybeSingle() {
          records.reads.push(table);
          if (table === "workers") {
            expect(filters).toEqual({ profile_id: "owner" });
            return { data: records.worker ? { id: "own-worker" } : null };
          }
          if (table === "esco_occupations") {
            expect(filters).toEqual({ id, is_active: true });
            return { data: records.occupation ? { id } : null };
          }
          if (table === "esco_labels") {
            expect(filters).toEqual({
              concept_type: "occupation", concept_id: id, is_active: true,
              locale: "lt", label: selected,
            });
            if (records.unavailable) return { data: null, error: { code: "42P01" } };
            return { data: records.label ? { concept_id: id } : null };
          }
          expect(table).toBe("worker_professions");
          if (records.duplicate) return { data: null, error: { code: "23505" } };
          return { data: { id: "row", label: records.writes[0].label } };
        },
      };
    },
  }),
}));

function form(pick = true) {
  const fd = new FormData();
  fd.set("worker_id", "someone-else");
  fd.set("label", " Suvirinto ");
  fd.set("locale", "lt");
  if (pick) {
    fd.set("esco_occupation_id", id);
    fd.set("esco_occupation_label", selected);
  }
  return fd;
}

beforeEach(() => {
  records.signedIn = records.worker = records.label = records.occupation = true;
  records.unavailable = records.duplicate = false;
  records.reads.length = records.writes.length = 0;
});

describe("a profile profession is the worker's words with an optional active occupation", () => {
  it("only links an explicit, active occupation and keeps the input and locale on the caller's row", async () => {
    expect(await addOwnProfession(form())).toEqual({ ok: true, row: { id: "row", label: "Suvirinto" } });
    expect(records.reads).toContain("esco_labels");
    expect(records.reads).toContain("esco_occupations");
    expect(records.writes).toEqual([{
      worker_id: "own-worker", label: "Suvirinto", original_language: "lt", esco_occupation_id: id,
    }]);
  });

  it.each(["lt", "ru", "unknown"])("never guesses a link or language when typing freely (%s)", async (locale) => {
    const fd = form(false);
    fd.set("locale", locale);
    fd.set("label", selected);
    expect((await addOwnProfession(fd)).ok).toBe(true);
    expect(records.reads).toEqual(["workers", "worker_professions"]);
    expect(records.writes).toEqual([{
      worker_id: "own-worker", label: selected, original_language: locale === "unknown" ? null : locale,
    }]);
  });

  it.each([
    ["label", "Kepėjas"], ["locale", "ru"], ["locale", "unknown"],
    ["esco_occupation_id", "bad"], ["esco_occupation_label", ""],
  ])("rejects stale or invalid %s (%s) without a partial write", async (key, value) => {
    const fd = form();
    fd.set(key, value);
    expect((await addOwnProfession(fd)).ok).toBe(false);
    expect(records.writes).toEqual([]);
  });

  it.each(["label", "occupation", "unavailable"] as const)("refuses an inactive or unreadable %s", async (key) => {
    records[key] = key === "unavailable";
    expect((await addOwnProfession(form())).ok).toBe(false);
    expect(records.writes).toEqual([]);
  });

  it.each(["signedIn", "worker"] as const)("resolves the caller before reading suggestions or writing (%s)", async (key) => {
    records[key] = false;
    await expect(addOwnProfession(form())).rejects.toThrow();
    expect(records.reads.some((t) => t.startsWith("esco_"))).toBe(false);
    expect(records.writes).toEqual([]);
  });

  it("never overwrites a legacy row or claims an unsaved link on a duplicate", async () => {
    records.duplicate = true;
    expect(await addOwnProfession(form())).toEqual({ ok: false, reason: "failed" });
    expect(await addOwnProfession(form(false))).toEqual({ ok: false, reason: "duplicate" });
  });

  it("reuses the profile field, clears selections on edits and keeps the primary picker separate", () => {
    const profile = readFileSync(join(__dirname, "../../components/app/worker-trade-profile.tsx"), "utf8");
    expect(profile).toContain('conceptType="occupation"');
    expect(profile).toContain("ESCO_ATTRIBUTION");
    expect(profile).toContain("onChange: editOwnDraft");
    expect(profile).toMatch(/function editOwnDraft\(words: string\) \{\s*setChoice\(null\);\s*setOwnDraft\(words\)/);
    expect(profile).toContain("choice?.locale === locale");
    expect(profile).toContain("setPrimaryProfession(next)");
    expect(profile).toContain('data-testid="worker-own-profession-input"');
  });
});
