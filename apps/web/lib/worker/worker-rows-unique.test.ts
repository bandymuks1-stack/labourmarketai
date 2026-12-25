import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The profile's own add forms against the unique index: two saves at once are one row
 * and both show it. An edit into another row's words does not say saved.
 */
const eduRow = {
  id: "e1",
  institution_name: "Vilniaus kolegija",
  program_or_field: null,
  education_type_slug: "college",
  start_year: null,
  end_year: null,
  is_current: false,
  note: null,
};
const achRow = {
  id: "a1",
  title: "Saugos kursai",
  description: null,
  achieved_at: null,
  achievement_type_slug: "achievement",
  confirmed_by_manager: false,
};

const updateEducation = vi.fn<(patch: Record<string, unknown>) => Record<string, unknown> | null>();
let reads: Record<string, unknown>[][] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: () => ({
      select: () => ({ eq: async () => ({ data: reads.shift() ?? [], error: null }) }),
      insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { code: "23505", message: "unique" } }) }) }),
      update: (patch: Record<string, unknown>) => {
        const data = updateEducation(patch);
        const error = data ? null : { code: "23505", message: "unique" };
        return { eq: () => ({ eq: () => ({ select: () => ({ maybeSingle: async () => ({ data, error }) }) }) }) };
      },
    }),
  }),
}));

import { saveWorkerAchievementAction } from "./worker-achievements-actions";
import { saveWorkerEducationAction } from "./worker-education-actions";

const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};
const school = { institution_name: "Vilniaus kolegija", education_type_slug: "college" };
const award = { title: "Saugos kursai" };

beforeEach(() => {
  reads = [];
  updateEducation.mockReset();
});

describe("the second of two saves at once", () => {
  it("answers with the education row the first one stored", async () => {
    reads = [[], [eduRow]];
    const res = await saveWorkerEducationAction(null, form(school));
    expect(res).toMatchObject({ ok: true, id: "e1" });
  });

  it("answers with the achievement the first one stored", async () => {
    reads = [[], [achRow]];
    const res = await saveWorkerAchievementAction(null, form(award));
    expect(res).toMatchObject({ ok: true, id: "a1" });
  });
});

describe("an edit into another row's words", () => {
  it("education: not saved", async () => {
    expect(await saveWorkerEducationAction(null, form({ ...school, id: "e2" }))).toEqual({ ok: false, code: "invalid" });
  });

  it("achievement: not saved", async () => {
    expect(await saveWorkerAchievementAction(null, form({ ...award, id: "a2" }))).toEqual({ ok: false, code: "invalid" });
  });
});

describe("editing education from the profile", () => {
  const saved = { ...eduRow, note: "Completed a placement", start_year: 2015, end_year: 2019 };
  const edit = { ...school, id: saved.id, end_year: "2019" };

  it("keeps the existing event on an invalid year and preserves its note when corrected", async () => {
    updateEducation.mockImplementation((patch) => ({ ...saved, ...patch }));
    const invalid = await saveWorkerEducationAction(null, form({ ...edit, start_year: "2e" }));
    expect(invalid).toEqual({ ok: false, code: "invalid" });
    expect(updateEducation).not.toHaveBeenCalled();

    const result = await saveWorkerEducationAction(null, form({ ...edit, start_year: "2016" }));
    expect(result).toMatchObject({
      ok: true, entry: { id: saved.id, startYear: 2016, endYear: 2019, note: saved.note },
    });
    expect(updateEducation).toHaveBeenCalledTimes(1);
    expect(updateEducation.mock.calls[0]?.[0]).not.toHaveProperty("note");
  });

  it("can still clear a note when the caller explicitly includes it", async () => {
    updateEducation.mockImplementation((patch) => ({ ...saved, ...patch }));
    const result = await saveWorkerEducationAction(null, form({ ...edit, start_year: "2016", note: "" }));
    expect(result).toMatchObject({ ok: true, entry: { id: saved.id, note: null } });
  });
});
