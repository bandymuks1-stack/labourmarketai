import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * THE ROSTER'S PHOTOS IN ONE CALL, WITH THE ONE PHOTO RULE (RED draft
 * 20261202200000, needs-human-gate, NOT applied).
 *
 * `worker_avatar_paths_v1` must decide NOTHING itself: per id it returns the
 * single function `worker_avatar_path_v1`'s own answer under the caller's
 * session, so the photo rule keeps ONE owner. Production read-only check,
 * 2026-12-02: 5 actors x 436 worker ids, 0 mismatches.
 */
const APP = join(__dirname, "..", "..");
const REPO = join(APP, "..", "..");
const read = (rel: string) => readFileSync(join(REPO, rel), "utf8");
const MIG = "supabase/migrations/20261202200000_worker_avatar_paths_v1.sql";
const DOWN = "supabase/rollbacks/20261202200000_worker_avatar_paths_v1.down.sql";
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");

describe("the batch door holds no rule of its own", () => {
  const sql = strip(read(MIG)).toLowerCase().replace(/\s+/g, " ");
  const body = sql.slice(sql.indexOf("as $$"), sql.lastIndexOf("$$"));

  it("is marked RED / not applied and ships a rollback", () => {
    expect(read(MIG)).toMatch(/RED CLASS/);
    expect(read(MIG)).toMatch(/needs-human-gate, NOT applied/);
    expect(existsSync(join(REPO, DOWN))).toBe(true);
    expect(strip(read(DOWN))).toMatch(/drop function if exists public\.worker_avatar_paths_v1\(uuid\[\]\);/);
  });

  it("answers each id with the single function's own answer", () => {
    expect(body).toMatch(/public\.worker_avatar_path_v1\(a\.worker_id\)/);
    expect(body).toMatch(/where answered\.avatar_path is not null/);
  });

  it("copies none of the single function's predicates", () => {
    for (const rule of [
      "owns_company",
      "owns_agency",
      "manages_organization",
      "can_manage_project",
      "auth.uid",
      "avatar_url",
      "public.workers",
      "public.profiles",
    ]) {
      expect(body, `the batch door must not restate "${rule}"`).not.toContain(rule);
    }
  });

  it("gains no privilege, is bounded and is granted to signed-in callers only", () => {
    expect(sql).toMatch(/returns table \(worker_id uuid, avatar_path text\) language sql stable security invoker set search_path = public/);
    expect(sql).not.toMatch(/security definer/);
    expect(body).toMatch(/p_worker_ids\[1:200\]/);
    expect(sql).toMatch(/revoke all on function public\.worker_avatar_paths_v1\(uuid\[\]\) from public;/);
    expect(sql).toMatch(/revoke all on function public\.worker_avatar_paths_v1\(uuid\[\]\) from anon;/);
    expect(sql).toMatch(/grant execute on function public\.worker_avatar_paths_v1\(uuid\[\]\) to authenticated;/);
    expect(sql).not.toMatch(/to anon|to public/);
  });
});

describe("the app asks under the viewer's session and falls back until applied", () => {
  const avatar = read("apps/web/lib/profile/avatar.ts");
  const fn = avatar.slice(avatar.indexOf("export async function getAvatarsForVisibleWorkers"));

  it("the batch read uses the caller's own client; the service key only signs", () => {
    expect(fn).toContain("await createClient()");
    expect(fn.indexOf('"worker_avatar_paths_v1"')).toBeGreaterThan(0);
    expect(fn.indexOf("createAdminClient()")).toBeGreaterThan(fn.indexOf('"worker_avatar_paths_v1"'));
    expect(fn).toContain("createSignedUrls(paths, 60 * 60)");
    expect(fn).not.toMatch(/\.from\("/);
    expect(fn).not.toMatch(/getPublicUrl/);
  });

  it("an unapplied door (or a roster past the bound) falls back to the single call per worker", () => {
    expect(fn).toMatch(/MISSING_FUNCTION_CODES\.has\(String\(error\.code \?\? ""\)\) \? singleCalls\(ids\) : out/);
    expect(fn).toMatch(/if \(ids\.length > AVATAR_BATCH_MAX\) return singleCalls\(ids\);/);
    expect(fn).toMatch(/getAvatarForVisibleWorker\(id\)/);
  });

  it("the people roster uses the batch", () => {
    const page = read("apps/web/app/[locale]/dashboard/company/people/page.tsx");
    expect(page).toContain("getAvatarsForVisibleWorkers(activeWorkerRows.map((w) => w.workerId))");
    expect(page).not.toContain("getAvatarForVisibleWorker(w.workerId)");
  });
});
