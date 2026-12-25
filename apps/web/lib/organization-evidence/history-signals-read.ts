import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  deriveEvidenceStanding,
  type RecordLifecycleEvent,
  type ReportedEvidenceState,
} from "./evidence-state";
import { readAllPages } from "./evidence-pagination";
import { storedSignalStillSupported } from "./competency-signals";
import { readRecordTextsForRecheck } from "./competency-signals-read";

/**
 * HISTORY SIGNALS FOR MATCHING - what an organization's imported history
 * says, per worker and per canonical skill, as a labelled SIGNAL.
 *
 * `organization_evidence_competency_signals` reached the person's own profile
 * and nothing that ranks or filters people. This is the ONE batched reader the
 * matching layer composes (owner decision 2026-10-07 B: the signals now enter
 * skill fit as their own evidence class, ORGANIZATION_REPORTED) (match-subject.ts), under the CALLER's RLS session -
 * never a service role. Whatever the database lets the caller see is what
 * comes back: a worker's own session sees their own history, an employer's
 * session sees the history their own organization supplied, and nothing else.
 *
 * WHAT THE SIGNAL IS AND IS NOT
 *  - "history mentions skill X in N records", provenance `organization_provided`.
 *    It is evidence that work was DESCRIBED that way (SEP-3: evidence is not
 *    verification), by an organization, not by the worker. It is never a
 *    verified skill and it never writes `worker_skills`.
 *  - `readSignalsForWorkers`: ONLY workers linked to a roster row
 *    (`link_state = 'linked'`). A name is never an identity.
 *    `readSignalsForRosterPeople`: a roster row's own signals for the
 *    supplying organization's INTERNAL computation (decision 0020) - no
 *    account is needed, and the result is never a disclosure to anyone else.
 *  - ONLY live records: a withdrawn import counts nowhere.
 *  - A worker with no history is ABSENT from the map. Absent means "nothing
 *    known", never zero (SEP-7) - consumers must not score the difference.
 *  - A read that fails, or a table that is not installed, is `unavailable`,
 *    never an empty map: "we could not look" is not "there is nothing".
 *
 * Bounded: chunked reads (workers -> roster rows -> live records -> signals).
 */

const MISSING_OBJECT_CODES = new Set(["42P01", "42883", "PGRST202", "PGRST205"]);
const WORKER_CHUNK = 100;
const PERSON_CHUNK = 50;
const RECORD_CHUNK = 100;
/** Record chunks whose signals are read side by side. Bounded, so a large
 *  history never fans out into dozens of simultaneous reads. */
const SIGNAL_CHUNK_WINDOW = 4;
/** The ceiling of one chunk's PAGED records read (pages of 1000). */
const RECORD_READ_LIMIT = 20000;
/** The signals writer caps at 4 per record, so one chunk of 100 records can
 *  never exceed 400 rows: this limit cannot silently truncate. */
const SIGNAL_READ_LIMIT = 500;

export type HistorySignalProvenance = "organization_provided";

export interface WorkerHistorySkillSignal {
  /** Canonical skill slug. */
  readonly slug: string;
  /** Distinct live records of the worker's history that name the skill. */
  readonly records: number;
  readonly provenance: HistorySignalProvenance;
}

export type HistorySignalsRead =
  | {
      readonly kind: "ok";
      /** worker id -> signals, most-evidenced first. Workers with no history
       *  are absent: unknown, not zero. */
      readonly byWorker: ReadonlyMap<string, readonly WorkerHistorySkillSignal[]>;
    }
  | { readonly kind: "unavailable"; readonly reason: "not_installed" | "read_failed" };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function db(c: SupabaseClient): any {
  return c;
}

const UNAVAILABLE_FAILED = { kind: "unavailable", reason: "read_failed" } as const;
const UNAVAILABLE_MISSING = { kind: "unavailable", reason: "not_installed" } as const;

function chunks<T>(xs: readonly T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

export async function readSignalsForWorkers(
  supabase: SupabaseClient,
  workerIds: readonly string[],
): Promise<HistorySignalsRead> {
  const ids = [...new Set(workerIds.filter((w) => typeof w === "string" && w !== ""))];
  if (ids.length === 0) return { kind: "ok", byWorker: new Map() };

  // 1) LINKED roster rows only.
  const workerByPerson = new Map<string, string>();
  // The chunks are independent (a 500-worker pool is five of them): asked
  // together, judged in order, and any failed chunk still fails the whole read.
  const linkReads = await Promise.all(
    chunks(ids, WORKER_CHUNK).map((chunk) =>
      db(supabase)
        .from("organization_people")
        .select("id, linked_worker_id")
        .in("linked_worker_id", chunk)
        .eq("link_state", "linked")
        // Same meaning of "linked" as the CV read (worker-evidence-read): only a
        // link the PERSON confirmed makes history theirs.
        .eq("link_method", "worker_confirmed"),
    ),
  );
  for (const res of linkReads) {
    if (res.error) {
      if (MISSING_OBJECT_CODES.has(res.error.code ?? "")) return UNAVAILABLE_MISSING;
      console.error("[history-signals] roster-link read failed:", res.error.code);
      return UNAVAILABLE_FAILED;
    }
    for (const p of (res.data ?? []) as { id: string; linked_worker_id: string | null }[]) {
      if (p.linked_worker_id) workerByPerson.set(p.id, p.linked_worker_id);
    }
  }
  if (workerByPerson.size === 0) return { kind: "ok", byWorker: new Map() };
  const res = await signalsByKey(supabase, workerByPerson);
  return res.kind === "ok" ? { kind: "ok", byWorker: res.byKey } : res;
}

export type RosterPersonSignalsRead =
  | {
      readonly kind: "ok";
      /** roster person id -> signals, most-evidenced first. A person whose
       *  history names no canonical skill is ABSENT: unknown, not zero. */
      readonly byPerson: ReadonlyMap<string, readonly WorkerHistorySkillSignal[]>;
    }
  | { readonly kind: "unavailable"; readonly reason: "not_installed" | "read_failed" };

/**
 * THE HISTORICAL PERSON'S SIGNALS, BEFORE ANY CLAIM (decision 0020, owner
 * 2026-10-07). The same live-record, standing and canonical-skill rules as
 * `readSignalsForWorkers`, keyed on the ROSTER ROW - so an organization-
 * provided history can inform the organization's OWN matching of its roster
 * people without an account link being a prerequisite.
 *
 * Under the caller's RLS: a manager sees the signals of the organization
 * they manage and nothing else. The result is for INTERNAL computation by
 * that organization; it is not a disclosure channel to anyone else, and the
 * cross-organization disclosure boundary is a separate, unresolved decision
 * this function neither widens nor settles.
 */
export async function readSignalsForRosterPeople(
  supabase: SupabaseClient,
  personIds: readonly string[],
): Promise<RosterPersonSignalsRead> {
  const ids = [...new Set(personIds.filter((p) => typeof p === "string" && p !== ""))];
  if (ids.length === 0) return { kind: "ok", byPerson: new Map() };
  const res = await signalsByKey(supabase, new Map(ids.map((id) => [id, id])));
  return res.kind === "ok" ? { kind: "ok", byPerson: res.byKey } : res;
}

/** Live records of the given roster rows -> distinct-record signal counts per
 *  caller-chosen key (a worker id, or the roster row itself). */
async function signalsByKey(
  supabase: SupabaseClient,
  workerByPerson: ReadonlyMap<string, string>,
): Promise<
  | { readonly kind: "ok"; readonly byKey: ReadonlyMap<string, readonly WorkerHistorySkillSignal[]> }
  | { readonly kind: "unavailable"; readonly reason: "not_installed" | "read_failed" }
> {
  // 2) LIVE records of those people (a withdrawn import counts nowhere).
  const workerByRecord = new Map<string, string>();
  for (const chunk of chunks([...workerByPerson.keys()], PERSON_CHUNK)) {
    // PAGED: the server answers at most 1000 rows, and one chunk of people
    // can hold far more — the rows past 1000 never reached matching.
    let failure: { code?: string } | null = null;
    const paged = await readAllPages<Record<string, unknown>>(
      (from, to) =>
        db(supabase)
          .from("organization_evidence_records")
          .select(
            "id, organization_person_id, evidence_state, organization_people(linked_profile_id), organization_evidence_events!organization_evidence_events_record_fk(event_type, actor_role, actor_profile_id, created_at)",
          )
          .in("organization_person_id", chunk)
          .order("id", { ascending: true })
          .range(from, to)
          .then((r: { data: Record<string, unknown>[] | null; error: { code?: string } | null }) => {
            if (r.error) failure = r.error;
            return r;
          }),
      { ceiling: RECORD_READ_LIMIT },
    );
    if (!paged) {
      const code = (failure as { code?: string } | null)?.code ?? "";
      if (MISSING_OBJECT_CODES.has(code)) return UNAVAILABLE_MISSING;
      console.error("[history-signals] records read failed:", code);
      return UNAVAILABLE_FAILED;
    }
    // A chunk stopped at its ceiling would undercount silently: the signal
    // map is UNAVAILABLE (unknown), never a partial "ok".
    if (paged.truncated) {
      console.error("[history-signals] records read reached its ceiling:", RECORD_READ_LIMIT);
      return UNAVAILABLE_FAILED;
    }
    for (const r of paged.rows) {
      const worker = workerByPerson.get(r.organization_person_id as string);
      if (!worker) continue;
      const events = ((r.organization_evidence_events as Record<string, unknown>[] | null) ?? []).map(
        (e): RecordLifecycleEvent => ({
          eventType: e.event_type as RecordLifecycleEvent["eventType"],
          actorRole: (e.actor_role as string | null) ?? null,
          actorProfileId: (e.actor_profile_id as string | null) ?? null,
          createdAt: (e.created_at as string | null) ?? null,
        }),
      );
      const person = r.organization_people as { linked_profile_id?: string | null } | null;
      const standing = deriveEvidenceStanding(
        r.evidence_state as ReportedEvidenceState,
        events,
        person?.linked_profile_id ?? null,
      );
      if (standing.withdrawn) continue;
      workerByRecord.set(r.id as string, worker);
    }
  }
  if (workerByRecord.size === 0) return { kind: "ok", byKey: new Map() };

  // 3) Signals that name a canonical skill, counted as DISTINCT records.
  const recordsBy = new Map<string, Map<string, Set<string>>>(); // worker -> slug -> records
  const readSignalChunk = async (chunk: readonly string[]) => {
    const res = await db(supabase)
      .from("organization_evidence_competency_signals")
      .select("record_id, skill_slug, term")
      .in("record_id", chunk)
      .not("skill_slug", "is", null)
      .limit(SIGNAL_READ_LIMIT);
    const rows = (res.data ?? []) as { record_id: string; skill_slug: string | null; term: string | null }[];
    const textById: ReadonlyMap<string, string> = res.error
      ? new Map()
      : await readRecordTextsForRecheck(supabase, [...new Set(rows.map((r) => r.record_id))]);
    return { error: res.error as { code?: string } | null, rows, textById };
  };
  const signalReads: Awaited<ReturnType<typeof readSignalChunk>>[] = [];
  for (const wave of chunks(chunks([...workerByRecord.keys()], RECORD_CHUNK), SIGNAL_CHUNK_WINDOW)) {
    const reads = await Promise.all(wave.map((chunk) => readSignalChunk(chunk)));
    const failed = reads.find((read) => read.error)?.error;
    if (failed) {
      if (MISSING_OBJECT_CODES.has(failed.code ?? "")) return UNAVAILABLE_MISSING;
      console.error("[history-signals] signals read failed:", failed.code);
      return UNAVAILABLE_FAILED;
    }
    signalReads.push(...reads);
  }
  for (const { rows, textById } of signalReads) {
    for (const s of rows) {
      const slug = (s.skill_slug ?? "").trim();
      const worker = workerByRecord.get(s.record_id);
      if (!slug || !worker) continue;
      // The same re-check as the profile read: a fixed wrong label never
      // feeds matching either.
      if (!storedSignalStillSupported(slug, s.term, textById.get(s.record_id))) continue;
      const bySlug = recordsBy.get(worker) ?? new Map<string, Set<string>>();
      const set = bySlug.get(slug) ?? new Set<string>();
      set.add(s.record_id);
      bySlug.set(slug, set);
      recordsBy.set(worker, bySlug);
    }
  }

  const byWorker = new Map<string, readonly WorkerHistorySkillSignal[]>();
  for (const [worker, bySlug] of recordsBy) {
    byWorker.set(
      worker,
      [...bySlug.entries()]
        .map(([slug, set]) => ({
          slug,
          records: set.size,
          provenance: "organization_provided" as const,
        }))
        .sort((a, b) => b.records - a.records || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0)),
    );
  }
  return { kind: "ok", byKey: byWorker };
}
