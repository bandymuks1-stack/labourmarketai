import "server-only";

import { cache } from "react";

import { readJoinableCohorts, type CohortJoinRead } from "@/lib/education/cohort-join";
import { readMyNotificationEvents, type NotificationEventRow } from "@/lib/notifications/events";
import { listWorkerProjectsResult } from "@/lib/projects/worker-project-access";
import { createClient } from "@/lib/supabase/server";
import {
  deriveTodayGrowth,
  deriveTodayNext,
  deriveTodayOpenItems,
  deriveTodayOpportunity,
  deriveTodayWork,
  unknownTodayDoors,
} from "@/lib/today/today-model";
import {
  loadTodayAttention,
  loadTodayGrowth,
  loadTodayHead,
  loadTodayOpportunities,
  loadTodayWorkIntelligence,
} from "@/lib/today/today-server";

import { deriveBecause, deriveOutside, deriveRunning, deriveWaiting, type HomeProject } from "./home-state";
import { deriveOpportunityFocus, type OpportunityFocus } from "./opportunity-focus";
import { deriveSkillLearning } from "./skill-learning";
import { derivePersonalRecord } from "./personal-record";
import { viewerWorkToday } from "@/lib/time/viewer-day";

/**
 * THE HOME LOADER — the PERSON's four-state home, read through the readers
 * that already answer each question. Nothing here is a new source of truth:
 *
 *   next action / work / growth / doors / opportunities
 *       ← the request-cached ŠIANDIEN readers (`lib/today/today-server.ts`)
 *   assigned projects  ← `listWorkerProjectsResult` (own assignments)
 *   what happened      ← `readMyNotificationEvents` (own notification rows)
 *
 * Authorization is the caller's own session throughout: every read goes
 * through `createClient()` (RLS as the signed-in user). There is NO service
 * role, NO admin client and NO privileged read on this path — another
 * identity's home cannot be read, because no reader here takes an identity
 * argument.
 *
 * Failure semantics (SEP-7): a reader that throws or reports itself
 * unavailable yields `null` — the model renders that as UNKNOWN. An empty
 * real result stays an empty array — the model renders that as EMPTY. The
 * two are never merged here.
 */

/** The notification window the home reads. The activity centre keeps the
 *  complete list; the home only needs the freshest facts. */
export const HOME_EVENTS_WINDOW = 20;

export const loadHomeProjects = cache(async (): Promise<readonly HomeProject[] | null> => {
  try {
    const result = await listWorkerProjectsResult();
    if (result.status !== "ok") return null;
    return result.rows
      .filter((row) => row.assignmentStatus === "active")
      .map((row) => ({ projectId: row.projectId, title: row.title, city: row.city }));
  } catch {
    return null;
  }
});

export const loadHomeEvents = cache(async (): Promise<readonly NotificationEventRow[] | null> => {
  try {
    const supabase = await createClient();
    const feed = await readMyNotificationEvents(supabase, HOME_EVENTS_WINDOW);
    return feed.kind === "ready" ? feed.events : null;
  } catch {
    return null;
  }
});

/**
 * One loader PER REGION, so each region streams on its own and a slow
 * journal never holds the rest of the home back (owner walk 2026-09-28:
 * "login has become slow"). Each is request-cached and composed from the
 * same request-cached ŠIANDIEN readers, so no reader runs twice.
 */
export const loadHomeWaiting = cache(async () => {
  const [head, workIntelligence, attention] = await Promise.all([
    loadTodayHead(),
    loadTodayWorkIntelligence(),
    loadTodayAttention(),
  ]);
  return {
    region: deriveWaiting(deriveTodayNext(head.workCard), deriveTodayOpenItems(workIntelligence, attention)),
    /** Which door counters could not be read — named, never rendered as 0. */
    unknownDoors: unknownTodayDoors(attention),
    /** The invitations wait on a mailbox proof, not a fault (W-1). */
    mailboxProof: attention?.invitationsNeedMailboxProof === true,
  };
});

export const loadHomeRunning = cache(async () => {
  const [workIntelligence, growth, projects] = await Promise.all([
    loadTodayWorkIntelligence(),
    loadTodayGrowth(),
    loadHomeProjects(),
  ]);
  return deriveRunning(deriveTodayWork(workIntelligence), projects, deriveTodayGrowth(growth));
});

/** The person's own record (best month of CONFIRMED hours vs this month) —
 *  from the SAME request-cached journal read the RUNNING region uses: no
 *  extra query. Self-only by construction (the home is the person's own). */
export const loadHomeRecord = cache(async () => {
  const [workIntelligence, today] = await Promise.all([loadTodayWorkIntelligence(), viewerWorkToday()]);
  return derivePersonalRecord(workIntelligence ? workIntelligence.months : null, today.todayIso.slice(0, 7));
});

export const loadHomeBecause = cache(async () => deriveBecause(await loadHomeEvents()));

/** The market region: the band reading AND the same rows in names (the
 *  concrete opportunities, the person's matching skills, the one step that
 *  opens more) — both from the ONE request-cached opportunities read. */
export const loadHomeOutside = cache(async () => {
  // The learning-group read runs beside the opportunities read; it is used
  // only when the home shows a missing skill.
  const [view, groups] = await Promise.all([
    loadTodayOpportunities(),
    readJoinableCohorts().catch(() => null),
  ]);
  return deriveOutside(deriveTodayOpportunity(view), withLearning(deriveOpportunityFocus(view), groups));
});

/** The next missing skill, joined to the learning groups an institution has
 *  opened (J-12 read, the person's own session). A failed read is `unknown`,
 *  never "no groups". */
function withLearning(focus: OpportunityFocus | null, groups: CohortJoinRead | null): OpportunityFocus | null {
  if (!focus?.unlock) return focus;
  return { ...focus, unlock: { ...focus.unlock, learn: deriveSkillLearning(focus.unlock.skillSlug, groups) } };
}
