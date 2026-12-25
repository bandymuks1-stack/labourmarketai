import { SAVE_TIMEOUT_MS } from "@/lib/async/with-timeout";

import { skillSetWith } from "./first-value";

/**
 * One chip tap on the home's "start here" block → one skill on the profile,
 * through the profile's OWN skill write (`/api/workers/:id/skills`).
 *
 * That write REPLACES the person's skill set and retires their own
 * unconfirmed skills that are missing from it. The ids the home was rendered
 * with can be stale: a skill added after the render (another tab, the chat,
 * the profile picker) is not among them, and sending only those would quietly
 * remove it. So the set is read FRESH from the same route right before the
 * write (the record's truth: a skill removed elsewhere is not brought back),
 * plus what was added here. If the fresh read fails, nothing is written.
 */
export type SkillAddFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Skill ids from the route's own GET answer; null when it is not readable. */
export function skillIdsFromSkillsAnswer(body: unknown): string[] | null {
  if (!body || typeof body !== "object") return null;
  const { ok, skills } = body as { ok?: unknown; skills?: unknown };
  if (ok !== true || !Array.isArray(skills)) return null;
  return skills
    .map((s) => (s && typeof s === "object" ? (s as { skillId?: unknown }).skillId : null))
    .filter((id): id is string => typeof id === "string" && id !== "");
}

/** The browser's own fetch, called unbound-safe. */
const browserFetch: SkillAddFetch = (input, init) => fetch(input, init);

/**
 * The fresh GET belongs to the WRITE (it is what makes the replace-write
 * safe), not to rendering: the chip shows its own saving / failed state, and
 * a failed read writes nothing.
 */
export async function addSkillThroughProfile(args: {
  /** Injected in tests; the browser's fetch otherwise. */
  readonly fetchFn?: SkillAddFetch;
  readonly workerId: string;
  readonly addedSkillIds: readonly string[];
  readonly skillId: string;
}): Promise<boolean> {
  const url = `/api/workers/${args.workerId}/skills`;
  const fetchFn = args.fetchFn ?? browserFetch;
  try {
    const current = await fetchFn(url, { method: "GET", signal: AbortSignal.timeout(SAVE_TIMEOUT_MS) });
    if (!current.ok) return false;
    const freshIds = skillIdsFromSkillsAnswer(await current.json());
    if (freshIds === null) return false;
    const res = await fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        skillIds: skillSetWith(freshIds, args.addedSkillIds, args.skillId),
      }),
      signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}
