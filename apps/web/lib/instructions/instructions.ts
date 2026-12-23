import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { readCounterpartIdentities } from "@/lib/communication/contact-permission";
import { CONVERSATION_ID_BATCH, readActiveConversationParticipants } from "@/lib/communication/unread";
import { readActiveAssignmentRowsForProjects } from "@/lib/projects/operations";
import { resolveCompanyIdForOrganization } from "@/lib/company/resolve-organization-id";

/**
 * Work-instructions read service (slice work-instructions-v1).
 *
 * Instructions are `conversation_messages` flagged `is_instruction`, so every
 * read goes through the EXISTING participant-scoped RLS (0021): a worker sees an
 * instruction ONLY in a conversation they participate in; a manager sees only
 * their own threads. No cross-thread / cross-company leakage; no service_role.
 *
 * Honest by construction: there is no translation service yet, so v1 returns the
 * ORIGINAL text + an honest `translationStatus` ('unavailable'); the original is
 * never replaced.
 */

const RPC_NOT_FOUND = "42883";
const UNDEFINED_COLUMN = "42703";
const RELATION_NOT_FOUND = "42P01";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(c: SupabaseClient): any {
  return c;
}

export type InstructionRead =
  | { kind: "ok"; instructions: WorkerInstruction[] }
  | { kind: "needs-migration" };

export interface WorkerInstruction {
  id: string;
  conversationId: string;
  /** The ORIGINAL instruction text — always the source of truth. */
  originalText: string;
  originalLanguage: string | null;
  /** Derived translation; null in v1 (no translation service yet). */
  translatedText: string | null;
  translationStatus: "unavailable" | "pending" | "available";
  createdAt: string;
  authorName: string | null;
  /** The project the instruction is scoped to (20260609140000); null = roster-level. */
  projectId: string | null;
}

function migMissing(code?: string): boolean {
  return (
    code === RPC_NOT_FOUND ||
    code === UNDEFINED_COLUMN ||
    code === RELATION_NOT_FOUND
  );
}

async function readExactInstructionParticipants(
  supabase: SupabaseClient,
  profileId: string,
  instructionId: string,
) {
  const candidate = await asAny(supabase).from("conversation_messages")
    .select("conversation_id")
    .eq("id", instructionId)
    .eq("is_instruction", true)
    .neq("author_id", profileId)
    .limit(1);
  if (candidate.error || !candidate.data?.[0]) return { data: [], error: candidate.error };
  // Administrators can read broader message metadata. Only an active personal
  // participant of this one conversation can read its instruction here.
  return asAny(supabase).from("conversation_participants")
    .select("conversation_id")
    .eq("profile_id", profileId)
    .eq("conversation_id", candidate.data[0].conversation_id)
    .is("revoked_at", null)
    .limit(1);
}

/** Instructions addressed to the current worker, within their own threads. */
export async function listWorkerInstructions(
  options: { instructionId?: string; strict?: boolean } = {},
): Promise<InstructionRead> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError && options.strict) throw new Error("instructions_unavailable");
  if (!user) return { kind: "ok", instructions: [] };

  // Broader database visibility is not a personal instruction inbox. Apply
  // the same membership scope as the attention summary BEFORE the row limit,
  // so another conversation cannot displace the caller's own older instruction.
  const parts = options.instructionId
    ? await readExactInstructionParticipants(supabase, user.id, options.instructionId)
    : await readActiveConversationParticipants(supabase, user.id);
  if (parts.error) {
    if (migMissing(parts.error.code)) return { kind: "needs-migration" };
    throw new Error(options.instructionId ? "instructions_unavailable" : "instruction_participants_unavailable");
  }
  const conversationIds = [...new Set(
    ((parts.data ?? []) as { conversation_id: string }[]).map(p => p.conversation_id),
  )];
  if (conversationIds.length === 0) return { kind: "ok", instructions: [] };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = [];
  const limit = options.instructionId ? 1 : 100;
  for (let offset = 0; offset < conversationIds.length; offset += CONVERSATION_ID_BATCH) {
    const batch = conversationIds.slice(offset, offset + CONVERSATION_ID_BATCH);
    const query = asAny(supabase).from("conversation_messages")
      .select("id, conversation_id, project_id, body, original_language, translated_text, translation_status, created_at, author_id, author:profiles!conversation_messages_author_id_fkey(full_name)")
      .eq("is_instruction", true)
      .in("conversation_id", batch)
      .neq("author_id", user.id);
    const scoped = options.instructionId ? query.eq("id", options.instructionId) : query;
    const res = await scoped.order("created_at", { ascending: false }).limit(limit);
    if (res.error) {
      if (migMissing(res.error.code)) return { kind: "needs-migration" };
      if (options.strict) throw new Error("instructions_unavailable");
      return { kind: "ok", instructions: [] };
    }
    rows.push(...(res.data ?? []));
    if (offset > 0) {
      rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || String(a.id).localeCompare(String(b.id)));
      rows.splice(limit);
    }
  }
  const instructions: WorkerInstruction[] = rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    originalText: r.body,
    originalLanguage: r.original_language ?? null,
    translatedText: r.translated_text ?? null,
    translationStatus: (r.translation_status ?? "unavailable") as
      | "unavailable"
      | "pending"
      | "available",
    createdAt: r.created_at,
    projectId: (r.project_id as string | null) ?? null,
    authorName:
      (r.author as { full_name: string | null } | null)?.full_name ?? null,
  }));
  // The embedded `profiles` read is RLS-scoped: a worker may not read their
  // manager's profile row, so the sender came back null and the card said
  // "—" (UX review 2026-10-24, 3.26). An instruction lives in a 2-person
  // direct thread whose OTHER participant is its author (only messages not
  // written by the viewer are read), so the permission-gated counterpart
  // reader names the sender — the same name the Messages thread shows.
  const unnamed = instructions.filter((i) => !i.authorName).map((i) => i.conversationId);
  if (unnamed.length > 0) {
    const names = await readCounterpartIdentities(unnamed).catch(
      () => new Map<string, string>() as ReadonlyMap<string, string>,
    );
    for (const i of instructions) {
      if (!i.authorName) i.authorName = names.get(i.conversationId) ?? null;
    }
  }
  return { kind: "ok", instructions };
}

/**
 * Instructions that need the user's attention NOW — instructions addressed to
 * them that they have not opened yet (created after their last_read_at for that
 * conversation). Real data only: an empty result means there is genuinely
 * nothing to attend to (the caller shows an honest empty state, never a fake
 * count or fake urgency). Drives the "Reikia jūsų dėmesio" block inside
 * "Kas dabar svarbu / Mano pranešimai".
 */
export async function listAttentionInstructions(): Promise<WorkerInstruction[]> {
  const read = await listWorkerInstructions({ strict: true });
  if (read.kind !== "ok") throw new Error("instructions_unavailable");
  if (read.instructions.length === 0) return [];

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError) throw new Error("instructions_unavailable");
  if (!user) return [];

  const parts = await readActiveConversationParticipants(supabase, user.id);
  if (parts.error) throw new Error("instructions_unavailable");

  const lastRead = new Map<string, string | null>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const p of (parts.data ?? []) as any[])
    lastRead.set(p.conversation_id, p.last_read_at ?? null);

  return read.instructions.filter((ins) => {
    // Only the viewer's OWN threads (2026-10-18): the instruction read also
    // admits is_admin(), and a thread the viewer is not part of used to read
    // as "never opened", so an admin's attention card showed other people's
    // instructions (including a documented test fixture's).
    if (!lastRead.has(ins.conversationId)) return false;
    const lr = lastRead.get(ins.conversationId);
    if (lr == null) return true; // a participant who never opened it → needs attention
    return Date.parse(ins.createdAt) > Date.parse(lr);
  });
}

export interface ManagedWorker {
  profileId: string;
  name: string;
  /** Set when the worker is reachable ONLY through an active assignment on these
   *  projects (a direct hire, a placement): the database admits a project-scoped
   *  instruction there and nothing team-level (send_work_instruction_to_project). */
  projectIds?: string[];
  /** A roster worker's active assignments on the manager's projects: the only
   *  projects a project-scoped instruction to them can name (the database
   *  refuses the rest). Team level stays open. */
  assignedProjectIds?: string[];
}

/** Workers the caller manages (active roster link to a company/agency they own).
 *  Used to populate the manager's "Nurodymas darbuotojui" picker. RLS-scoped. */
export async function listManagedWorkers(): Promise<ManagedWorker[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  // LEFT join on `profiles` — same reason as lib/projects/operations.ts: an
  // employer cannot read another person's profile row, so `!inner` emptied the
  // whole picker. The join only supplies an optional display name that already
  // falls back to `display_name` and then to an id prefix.
  const select =
    "worker:workers!inner(profile_id, display_name, profiles(full_name))";

  // Legacy `agency_workers` is not API-exposed (no SELECT grant, Model A
  // retired) — see lib/guards/agency-workers-not-api-exposed.test.ts.
  const cw = await asAny(supabase)
    .from("company_workers")
    .select(select)
    .eq("status", "active");

  const out = new Map<string, ManagedWorker>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const collect = (rows: any[] | null | undefined) => {
    for (const r of rows ?? []) {
      const w = r.worker as {
        profile_id: string | null;
        display_name: string | null;
        profiles: { full_name: string | null } | null;
      } | null;
      if (!w?.profile_id) continue;
      out.set(w.profile_id, {
        profileId: w.profile_id,
        name: w.profiles?.full_name ?? w.display_name ?? w.profile_id.slice(0, 8),
      });
    }
  };
  if (!cw.error) collect(cw.data);
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Workers ACTIVELY assigned to the given projects (the caller's managed
 * projects), through the same batched, RLS-scoped read the company home uses.
 * A direct hire is on a project, not on the roster, so the instructions picker
 * reads both (the project-scoped RPC admits exactly this pair). A failed read
 * reaches the existing page error boundary; it never looks like no workers.
 */
export async function listProjectAssignedWorkers(projectIds: readonly string[]): Promise<ManagedWorker[]> {
  if (projectIds.length === 0) return [];
  const supabase = await createClient();
  const rows = await readActiveAssignmentRowsForProjects(supabase, projectIds);
  const out = new Map<string, ManagedWorker>();
  for (const [projectId, res] of rows) {
    if (res.error) throw new Error("instruction_recipients_unavailable");
    for (const r of (res.data ?? []) as Array<{
      worker?: { profile_id?: string | null; display_name?: string | null; profiles?: { full_name?: string | null } | null } | null;
    }>) {
      const w = r.worker;
      if (!w?.profile_id) continue;
      const prev = out.get(w.profile_id);
      if (prev) {
        if (!prev.projectIds!.includes(projectId)) prev.projectIds!.push(projectId);
        continue;
      }
      out.set(w.profile_id, {
        profileId: w.profile_id,
        name: w.profiles?.full_name ?? w.display_name ?? w.profile_id.slice(0, 8),
        projectIds: [projectId],
      });
    }
  }
  return [...out.values()];
}

/**
 * The composer's team-level roster, bound to the workspace the manager stands
 * in (decision 0024).
 *
 *   - personal workspace (no organization): every roster the caller's RLS
 *     shows, as before;
 *   - an organization the caller governs (owner / admin): THAT organization's
 *     company roster only — never another organization's people;
 *   - an organization the caller does not govern: nobody. A team-level
 *     instruction is owner/admin only in SQL (`owns_company`), so a manager
 *     instructs people on the projects they manage; offering the roster would
 *     offer a send the database always refuses.
 */
export async function listInstructionRoster(scope: {
  readonly organizationId: string | null;
  readonly governsActiveOrganization: boolean;
}): Promise<ManagedWorker[]> {
  if (scope.organizationId === null) return listManagedWorkers();
  if (!scope.governsActiveOrganization) return [];
  const companyId = await resolveCompanyIdForOrganization(await createClient(), scope.organizationId);
  return companyId ? listCompanyRosterWorkers(companyId) : [];
}

/** The picker: the roster (team-level and project-level), then anyone reachable
 *  only through a project assignment (project-level only). One row per person. */
export function mergeInstructionRecipients(roster: ManagedWorker[], assigned: ManagedWorker[]): ManagedWorker[] {
  const byId = new Map(assigned.map((w) => [w.profileId, w.projectIds ?? []]));
  const seen = new Set(roster.map((w) => w.profileId));
  return [
    ...roster.map((w) => ({ ...w, assignedProjectIds: byId.get(w.profileId) ?? [] })),
    ...assigned.filter((w) => !seen.has(w.profileId)),
  ].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Workers on the ACTIVE roster of ONE company (`company_workers` only — never
 * agency rosters). The manager assign form's candidate list: the database
 * admits a manager only for workers on the roster of the company that owns the
 * project (migration 20261002142000). RLS-scoped; empty on any failure.
 */
export async function listCompanyRosterWorkers(companyId: string): Promise<ManagedWorker[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !companyId) return [];
  const res = await asAny(supabase)
    .from("company_workers")
    .select("worker:workers!inner(profile_id, display_name, profiles(full_name))")
    .eq("company_id", companyId)
    .eq("status", "active");
  if (res.error) return [];
  const out = new Map<string, ManagedWorker>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const r of (res.data ?? []) as any[]) {
    const w = r.worker as {
      profile_id: string | null;
      display_name: string | null;
      profiles: { full_name: string | null } | null;
    } | null;
    if (!w?.profile_id) continue;
    out.set(w.profile_id, {
      profileId: w.profile_id,
      name: w.profiles?.full_name ?? w.display_name ?? w.profile_id.slice(0, 8),
    });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The people's ANSWERS to the manager's instructions on ONE project (owner
 * contract §11/§12 — the readiness answer shows what the person said, so the
 * manager can mark the row received without leaving the chat). Three
 * bounded reads under the caller's RLS (`conversation_messages_select` =
 * participant only; the caller reads their own instructions and the direct
 * threads they are in): the caller's instructions on this project (index
 * `project_id`), the threads' other participant, the newest non-instruction
 * message by that person AFTER the latest instruction. Text is the first
 * line, truncated; never the whole thread. Empty on any failure.
 */
export interface InstructionReply {
  readonly workerProfileId: string;
  readonly text: string;
  readonly at: string;
  readonly instructionAt: string;
}

export const PROJECT_INSTRUCTION_REPLIES_LIMIT = 40;

export async function listProjectInstructionReplies(projectId: string): Promise<Map<string, InstructionReply>> {
  const out = new Map<string, InstructionReply>();
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) return out;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return out;
  const ins = await asAny(supabase)
    .from("conversation_messages")
    .select("conversation_id, created_at")
    .eq("project_id", projectId)
    .eq("is_instruction", true)
    .eq("author_id", user.id)
    .order("created_at", { ascending: false })
    .limit(PROJECT_INSTRUCTION_REPLIES_LIMIT);
  if (ins.error || !ins.data || ins.data.length === 0) return out;
  const latestInstruction = new Map<string, string>();
  for (const r of ins.data as { conversation_id: string; created_at: string }[]) {
    if (!latestInstruction.has(r.conversation_id)) latestInstruction.set(r.conversation_id, r.created_at);
  }
  const convIds = [...latestInstruction.keys()];
  const [parts, replies] = await Promise.all([
    asAny(supabase).from("conversation_participants").select("conversation_id, profile_id").in("conversation_id", convIds),
    asAny(supabase)
      .from("conversation_messages")
      .select("conversation_id, author_id, body, created_at")
      .in("conversation_id", convIds)
      .eq("is_instruction", false)
      .neq("author_id", user.id)
      .order("created_at", { ascending: false })
      .limit(PROJECT_INSTRUCTION_REPLIES_LIMIT),
  ]);
  if (parts.error || replies.error) return out;
  const personByConv = new Map<string, string>();
  for (const p of (parts.data ?? []) as { conversation_id: string; profile_id: string }[]) {
    if (p.profile_id !== user.id) personByConv.set(p.conversation_id, p.profile_id);
  }
  for (const m of (replies.data ?? []) as { conversation_id: string; author_id: string; body: string | null; created_at: string }[]) {
    const person = personByConv.get(m.conversation_id);
    const since = latestInstruction.get(m.conversation_id);
    if (!person || !since || m.author_id !== person || out.has(person)) continue;
    if (Date.parse(m.created_at) <= Date.parse(since)) continue;
    const text = (m.body ?? "").split("\n")[0].trim().slice(0, 120);
    out.set(person, { workerProfileId: person, text, at: m.created_at, instructionAt: since });
  }
  return out;
}
