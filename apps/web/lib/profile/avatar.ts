import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Read the signed-in user's OWN avatar for display (server-only). The bucket is
 * private, so we mint a short-lived signed URL. Degrades honestly to null when
 * the migration isn't applied yet or no avatar is set — the UI then renders the
 * initials monogram, never a fake/placeholder face.
 */
export const AVATAR_BUCKET = "profile-avatars";

export async function getOwnAvatar(): Promise<{
  path: string | null;
  signedUrl: string | null;
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { path: null, signedUrl: null };

  let path: string | null = null;
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("avatar_url")
      .eq("id", user.id)
      .single();
    if (error) return { path: null, signedUrl: null }; // column not provisioned
    path = data?.avatar_url ?? null;
  } catch {
    return { path: null, signedUrl: null };
  }
  if (!path) return { path: null, signedUrl: null };

  const { data: signed } = await supabase.storage
    .from(AVATAR_BUCKET)
    .createSignedUrl(path, 60 * 60);
  return { path, signedUrl: signed?.signedUrl ?? null };
}
/** The one RPC this module calls outside the generated types (D1, 2026-09-30). */
type AvatarPathRpc = {
  rpc: (
    fn: "worker_avatar_path_v1",
    args: { p_worker_id: string },
  ) => PromiseLike<{ data: unknown; error: unknown }>;
};

/**
 * A worker's own photo, for someone who has a REAL work relationship with
 * that worker (owner decision D1, 2026-09-30).
 *
 * WHO decides is the database, under the VIEWER's own session:
 * `worker_avatar_path_v1` returns the photo's storage path only to the worker
 * or to a caller with an ACTIVE relationship — their company's roster, their
 * agency's roster, an active engagement in an organization they manage, or an
 * active assignment on a project they can manage. A profile that is merely
 * discoverable, or a manager role alone, gets no path. The path must lie in
 * the worker's own folder.
 *
 * Only after that answer does the server sign that ONE path for one hour. The
 * bucket stays private; no table, storage or RLS policy changes; nothing is
 * public. Any failure is `null` — the caller then shows the initials
 * monogram, never a stand-in face.
 */
export async function getAvatarForVisibleWorker(workerId: string): Promise<string | null> {
  try {
    const supabase = await createClient();
    const { data: path, error } = await (supabase as unknown as AvatarPathRpc).rpc(
      "worker_avatar_path_v1",
      { p_worker_id: workerId },
    );
    if (error || typeof path !== "string" || path.length === 0) return null;
    // The storage object stays private; the service key signs the one path
    // the database has just authorized for this viewer.
    const { data: signed } = await createAdminClient()
      .storage.from(AVATAR_BUCKET)
      .createSignedUrl(path, 60 * 60);
    return signed?.signedUrl ?? null;
  } catch {
    return null;
  }
}

/**
 * Sign ONE avatar path for one hour. The caller must already hold the
 * DATABASE's answer for that path (worker_avatar_path_v1, or
 * applicant_identity_v1 for an applicant to the caller's own need);
 * this never decides who may see a photo.
 */
export async function signAvatarPath(path: string): Promise<string | null> {
  try {
    const { data: signed } = await createAdminClient()
      .storage.from(AVATAR_BUCKET)
      .createSignedUrl(path, 60 * 60);
    return signed?.signedUrl ?? null;
  } catch {
    return null;
  }
}

/** The batch door (RED draft 20261202200000), outside the generated types. */
type AvatarPathsRpc = {
  rpc: (
    fn: "worker_avatar_paths_v1",
    args: { p_worker_ids: string[] },
  ) => PromiseLike<{ data: unknown; error: { code?: string | null } | null }>;
};

const MISSING_FUNCTION_CODES = new Set(["42883", "PGRST202"]);
const AVATAR_BATCH_MAX = 200;

/**
 * The photos of a ROSTER in one database call and one signing call, with the
 * SAME authority per worker as `getAvatarForVisibleWorker`: the database's
 * `worker_avatar_paths_v1` returns, for each id, exactly what
 * `worker_avatar_path_v1` answers this viewer (it calls that function and
 * decides nothing itself), leaving out the ids with no photo for them.
 *
 * Until the batch door is applied (or past its bound) this falls back to the
 * single call per worker, so the roster never loses a photo it may show.
 * Any failure for a worker is `null` → the initials monogram.
 */
export async function getAvatarsForVisibleWorkers(
  workerIds: readonly string[],
): Promise<Map<string, string | null>> {
  const ids = [...new Set(workerIds)];
  const out = new Map<string, string | null>(ids.map((id) => [id, null]));
  if (ids.length === 0) return out;
  if (ids.length > AVATAR_BATCH_MAX) return singleCalls(ids);
  try {
    const supabase = await createClient();
    const { data, error } = await (supabase as unknown as AvatarPathsRpc).rpc(
      "worker_avatar_paths_v1",
      { p_worker_ids: ids },
    );
    if (error) {
      return MISSING_FUNCTION_CODES.has(String(error.code ?? "")) ? singleCalls(ids) : out;
    }
    const rows = (Array.isArray(data) ? data : []) as { worker_id?: unknown; avatar_path?: unknown }[];
    const pathByWorker = new Map<string, string>();
    for (const r of rows) {
      if (typeof r.worker_id === "string" && typeof r.avatar_path === "string" && r.avatar_path.length > 0 && out.has(r.worker_id)) {
        pathByWorker.set(r.worker_id, r.avatar_path);
      }
    }
    if (pathByWorker.size === 0) return out;
    const paths = [...new Set(pathByWorker.values())];
    const { data: signed } = await createAdminClient()
      .storage.from(AVATAR_BUCKET)
      .createSignedUrls(paths, 60 * 60);
    const urlByPath = new Map<string, string>();
    for (const s of signed ?? []) {
      if (s.path && s.signedUrl && !s.error) urlByPath.set(s.path, s.signedUrl);
    }
    for (const [workerId, path] of pathByWorker) out.set(workerId, urlByPath.get(path) ?? null);
    return out;
  } catch {
    return out;
  }

  async function singleCalls(list: readonly string[]): Promise<Map<string, string | null>> {
    const pairs = await Promise.all(list.map(async (id) => [id, await getAvatarForVisibleWorker(id)] as const));
    return new Map(pairs);
  }
}
