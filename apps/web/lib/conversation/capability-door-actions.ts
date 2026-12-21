"use server";

import "server-only";

import { getWorkspaceContext, withSessionWorkspacePointer } from "@/lib/company/active-organization";
import { PERSONAL_WORKSPACE_ID } from "@/lib/company/organization-switch";
import type { CapabilityCaller, CapabilityKind } from "@/lib/capabilities/contract";
import { loadLatestOwnEntryForCorrection } from "@/lib/conversation/correct-work";
import { dispatchWorkerAction, prepareConfirmationAction } from "@/lib/conversation/dispatch";
import { isStaleWorkspaceContext } from "@/lib/conversation/dispatch-core";
import type { ExecResult } from "@/lib/conversation/executor-contract";
import { readLeaveChangeDays } from "@/lib/conversation/leave-statement";
import { canCloseFrom, canReopenFrom } from "@/lib/demand/demand-lifecycle-model";
import { toActiveLocale } from "@/lib/i18n/config";
import { canTransition, isProjectStatus, nextStatuses, type ProjectStatus } from "@/lib/projects/project-lifecycle-model";
import { createClient } from "@/lib/supabase/server";
import { FUNNEL_EVENTS } from "@/lib/telemetry/funnel-events";
import { emitServerFunnelEvent } from "@/lib/telemetry/server-funnel";

import {
  doorRefusalOf,
  doorRow,
  isCancellableAbsence,
  narrowByName,
  readDoorFacts,
  sentenceNamesAnObject,
  type DoorConfirmRequest,
  type DoorConfirmResult,
  type DoorId,
  type DoorPrepareRequest,
  type DoorPrepareResult,
  type DoorRefusal,
  type DoorRow,
  type DoorView,
} from "./capability-doors";

/**
 * THE SERVER HALF OF THE CHAT'S CAPABILITY DOORS (owner order 2026-12-19).
 *
 * Two actions and nothing else: `prepare` finds the ONE object a sentence
 * means and asks the action's own prepare step for the card; `confirm` runs
 * the action after the person pressed the card's button. Every step is an
 * existing one — the capability layer's draft → confirm pairs and reads, or
 * the ONE conversation dispatcher — called AS THE PERSON, in the workspace
 * the chat displayed:
 *
 *   · the row comes from the reviewed allowlist (`CAPABILITY_DOORS`), and
 *     every capability it names must exist, be exposed and be a read, a draft
 *     or a confirm — never an execute;
 *   · the displayed workspace must still be the active one (`stale_context`
 *     before anything is read), and the door's space must be this space;
 *   · the token is minted by the action's own prepare step and spent by its
 *     own confirm; this module never mints, never verifies and never writes.
 *
 * Beside what a row names it reads one thing, only to word a refusal
 * honestly: the ONE employer resolver, as the person, when an employer
 * context did not resolve (`refusalOf`).
 */

type Ok<T> = { readonly ok: true } & T;
type Refused = { readonly ok: false; readonly refusal: DoorRefusal };

interface DoorContext {
  readonly row: DoorRow;
  readonly caller: CapabilityCaller;
  readonly locale: string;
  readonly expectedWorkspaceId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** At most this many objects are offered as chips; more are asked by name. */
const MAX_CHOICES = 8;
/** Pages of `projects.list` (100 each) read to find the project named. */
const MAX_PROJECT_PAGES = 5;

const refuse = (refusal: DoorRefusal): Refused => ({ ok: false, refusal });

/**
 * A refusal code said as the door's answer. `no_company_context` names both a
 * right the person does not hold in this organization and an employer read
 * that failed (`demandContextRefusal`); the ONE employer resolver — a read,
 * as the person — says which, so a missing right is "not allowed" and a
 * failed read is a failure (FAILED ≠ EMPTY), never "switch to the
 * organization you are in".
 */
async function refusalOf(ctx: DoorContext, code: string | null | undefined): Promise<Refused> {
  if (code !== "no_company_context") return refuse({ code: doorRefusalOf(code) });
  try {
    const { requireEmployerCompanyForCaller, isEmployerContextFailure } = await import("@/lib/company/employer-company-context");
    const employer = await requireEmployerCompanyForCaller(ctx.caller);
    // Resolving now after refusing a moment ago: the earlier read did not hold.
    if (employer.ok || isEmployerContextFailure(employer.reason)) return refuse({ code: "failed" });
    return refuse({ code: "not_allowed" });
  } catch {
    return refuse({ code: "failed" });
  }
}

/** The person's day as the chat sent it, held to within a day of the
 *  server's (time zones), else the server's own UTC day. */
function boundedToday(raw: unknown): string {
  const server = new Date().toISOString().slice(0, 10);
  if (typeof raw !== "string" || !ISO_DAY.test(raw)) return server;
  const gap = Math.abs(Date.parse(`${raw}T00:00:00Z`) - Date.parse(`${server}T00:00:00Z`));
  return Number.isFinite(gap) && gap <= 86_400_000 ? raw : server;
}

function minusDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

const excerpt = (text: string) => (text.length > 80 ? `${text.slice(0, 77)}…` : text);

/** Every capability a row names exists, is exposed and is of the slot's kind. */
async function rowIsReviewed(row: DoorRow): Promise<boolean> {
  const { listCapabilities } = await import("@/lib/capabilities/registry");
  const named: Array<readonly [string, CapabilityKind]> =
    row.path.kind === "pair"
      ? [
          [row.path.draft, "draft"],
          [row.path.confirm, "confirm"],
          ...(row.path.read ? ([[row.path.read, "read"]] as const) : []),
        ]
      : [[row.path.read, "read"]];
  const all = listCapabilities();
  return named.every(([id, kind]) => all.some((c) => c.id === id && c.exposed && c.kind === kind));
}

async function openDoor(
  doorId: unknown,
  expectedWorkspaceId: unknown,
  rawLocale: unknown,
): Promise<Ok<{ ctx: DoorContext }> | Refused> {
  const row = doorRow(doorId);
  if (!row) return refuse({ code: "unknown_door" });
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return refuse({ code: "failed" });
  // The workspace the chat displayed is required: a door never acts on a
  // space the person was not looking at (compared, never trusted).
  if (typeof expectedWorkspaceId !== "string" || expectedWorkspaceId.length < 1 || expectedWorkspaceId.length > 64) {
    return refuse({ code: "stale_context" });
  }
  const ws = await getWorkspaceContext();
  if (isStaleWorkspaceContext(expectedWorkspaceId, ws.activeWorkspaceId)) return refuse({ code: "stale_context" });
  const personal = ws.activeWorkspaceId === PERSONAL_WORKSPACE_ID;
  if (row.space === "organization" && personal) return refuse({ code: "needs_organization" });
  if (row.space === "person" && !personal) return refuse({ code: "personal_only" });
  if (!(await rowIsReviewed(row))) return refuse({ code: "failed" });
  const locale = toActiveLocale(typeof rawLocale === "string" ? rawLocale : null);
  const caller = {
    ...(await withSessionWorkspacePointer({ supabase, userId: user.id, locale })),
    transport: "cookie",
    locale,
    actorKind: "human",
  } as CapabilityCaller;
  return { ok: true, ctx: { row, caller, locale, expectedWorkspaceId } };
}

async function run(ctx: DoorContext, id: string, input: Record<string, unknown>): Promise<ExecResult> {
  const { runCapability } = await import("@/lib/capabilities/registry");
  return runCapability(id, ctx.caller, input);
}

const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const asList = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(asRecord) : []);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

type Prepared = DoorPrepareResult;

function card(doorId: DoorId, view: DoorView, input: Record<string, string>, token: string | null): Prepared {
  return { kind: "card", doorId, view, input, token };
}

function choose(doorId: DoorId, options: ReadonlyArray<{ id: string; view: DoorView }>): Prepared {
  if (options.length > MAX_CHOICES) return { kind: "refused", doorId, refusal: { code: "name_it" } };
  return { kind: "choose", doorId, options };
}

const refused = (doorId: DoorId, r: Refused): Prepared => ({ kind: "refused", doorId, refusal: r.refusal });

/* ── per door: find the one object, then the action's own prepare ───────── */

async function prepareAbsenceCancel(ctx: DoorContext, req: DoorPrepareRequest, today: string): Promise<Prepared> {
  const doorId = ctx.row.id;
  const read = await run(ctx, "absence.mine.list", {});
  if (!read.ok) return refused(doorId, await refusalOf(ctx, read.code));
  const data = asRecord(read.data);
  if (data.applied === false) return refused(doorId, refuse({ code: "needs_migration" }));
  if (data.readFailed === true) return refused(doorId, refuse({ code: "failed" }));
  let rows = asList(data.absences).filter(
    (a) => isCancellableAbsence(str(a.status)) && (str(a.endDate) ?? "") >= today,
  );
  if (req.objectId) {
    rows = rows.filter((a) => a.id === req.objectId);
    if (rows.length === 0) return refused(doorId, refuse({ code: "not_found" }));
  } else {
    const said = readLeaveChangeDays(req.sentence, today);
    if (said.startDate) {
      const from = said.startDate;
      const to = said.endDate ?? said.startDate;
      rows = rows.filter((a) => (str(a.startDate) ?? "") <= to && (str(a.endDate) ?? "") >= from);
    }
  }
  const view = (a: Record<string, unknown>): DoorView => ({
    door: "absence.cancel",
    absenceType: str(a.absenceType) ?? "other",
    startDate: str(a.startDate) ?? "",
    endDate: str(a.endDate) ?? "",
    status: str(a.status) ?? "",
  });
  if (rows.length === 0) return refused(doorId, refuse({ code: "nothing_eligible" }));
  if (rows.length > 1) return choose(doorId, rows.map((a) => ({ id: String(a.id), view: view(a) })));
  const target = rows[0]!;
  const absenceId = String(target.id);
  const draft = await run(ctx, "absence.cancel_draft", { absenceId });
  if (!draft.ok) return refused(doorId, await refusalOf(ctx, draft.code));
  return card(doorId, view(target), { absenceId }, str(asRecord(draft.data).confirmationToken));
}

async function prepareJournalCorrect(ctx: DoorContext, req: DoorPrepareRequest, today: string): Promise<Prepared> {
  const doorId = ctx.row.id;
  const { day } = readDoorFacts("journal.correct", req.sentence);
  if (!day) return refused(doorId, refuse({ code: "failed" }));
  const entry = await loadLatestOwnEntryForCorrection();
  if (entry.kind === "none" || entry.kind === "no-worker") return refused(doorId, refuse({ code: "no_entry" }));
  if (entry.kind !== "entry") return refused(doorId, refuse({ code: "failed" }));
  // A confirmed entry stays as confirmed (the chat's correction rule).
  if (entry.confirmed) {
    return refused(doorId, refuse({ code: "locked", date: entry.workDate, text: excerpt(entry.text) }));
  }
  const workDate = minusDays(today, day === "yesterday" ? 1 : 2);
  if (workDate === entry.workDate) {
    return refused(doorId, refuse({ code: "nothing_eligible", date: entry.workDate, text: excerpt(entry.text) }));
  }
  const input = { entryId: entry.id, workDate };
  const draft = await run(ctx, "journal.correct_draft", input);
  if (!draft.ok) return refused(doorId, await refusalOf(ctx, draft.code));
  return card(
    doorId,
    { door: "journal.correct", fromDate: entry.workDate, toDate: workDate, text: excerpt(entry.text) },
    input,
    str(asRecord(draft.data).confirmationToken),
  );
}

/**
 * The object(s) a sentence means among the candidates: the one picked from
 * the door's own chips, the one named, else every candidate. `nameMissed`:
 * the sentence names something none of them carries — the person then picks,
 * the door never quietly takes the one candidate left (review 2026-12-20).
 * `null`: the picked one is no longer among them.
 */
function meant<T extends { readonly id: string }>(
  req: DoorPrepareRequest,
  items: readonly T[],
  label: (item: T) => string | null,
): { readonly items: readonly T[]; readonly named: boolean; readonly nameMissed: boolean } | null {
  if (req.objectId) {
    const picked = items.filter((i) => i.id === req.objectId);
    return picked.length > 0 ? { items: picked, named: true, nameMissed: false } : null;
  }
  const narrowed = narrowByName(req.sentence, items, label);
  return { ...narrowed, nameMissed: !narrowed.named && sentenceNamesAnObject(req.sentence) };
}

/** A detail beside a choice whose words another choice shares — two "welder
 *  / DE · Offered" chips are told apart by their day. */
function detailIfAlike<T>(items: readonly T[], words: (t: T) => string, detail: (t: T) => string | null): (t: T) => string | undefined {
  const seen = new Map<string, number>();
  for (const item of items) seen.set(words(item), (seen.get(words(item)) ?? 0) + 1);
  return (t) => ((seen.get(words(t)) ?? 0) > 1 ? (detail(t) ?? undefined) : undefined);
}

const dayOf = (v: unknown): string | null => {
  const s = str(v);
  return s && ISO_DAY.test(s.slice(0, 10)) ? s.slice(0, 10) : null;
};

/** The organization's projects, page by page (`projects.list`'s own
 *  paging), so a project named by its words is found past the first page.
 *  `complete: false` — more exist than were read. */
async function readProjects(
  ctx: DoorContext,
): Promise<Ok<{ projects: Array<{ id: string; title: string; status: string }>; complete: boolean }> | Refused> {
  const projects: Array<{ id: string; title: string; status: string }> = [];
  for (let page = 1; page <= MAX_PROJECT_PAGES; page++) {
    const read = await run(ctx, "projects.list", { page });
    if (!read.ok) return refusalOf(ctx, read.code);
    const data = asRecord(read.data);
    for (const p of asList(data.projects)) projects.push({ id: String(p.id), title: str(p.title) ?? "", status: str(p.status) ?? "" });
    if (typeof data.nextPage !== "number") return { ok: true, projects, complete: true };
  }
  return { ok: true, projects, complete: false };
}

async function prepareProjectStatus(ctx: DoorContext, req: DoorPrepareRequest): Promise<Prepared> {
  const doorId = ctx.row.id;
  const read = await readProjects(ctx);
  if (!read.ok) return refused(doorId, read);
  const asked = req.toStatus && isProjectStatus(req.toStatus) ? req.toStatus : (readDoorFacts(doorId, req.sentence).toStatus ?? null);
  const view = (p: { title: string; status: string }, to: ProjectStatus): DoorView => ({
    door: "project.status_set",
    title: p.title,
    from: p.status,
    to,
    endsActiveAssignments: null,
  });

  const m = meant(req, read.projects, (p) => p.title);
  if (!m) return refused(doorId, refuse({ code: "not_found" }));
  let candidates = m.items;
  if (candidates.length > 1 || m.nameMissed) {
    // Not every project was read: a list of chips would leave some out.
    if (!read.complete) return refused(doorId, refuse({ code: m.nameMissed ? "not_named" : "name_it" }));
    // Several projects and none named: only those that can take the change.
    candidates = asked ? candidates.filter((p) => canTransition(p.status, asked)) : candidates.filter((p) => nextStatuses(p.status).length > 0);
    if (candidates.length === 0) return refused(doorId, refuse({ code: m.nameMissed ? "not_named" : "nothing_eligible" }));
    if (m.nameMissed && candidates.length > MAX_CHOICES) return refused(doorId, refuse({ code: "not_named" }));
    if (candidates.length > 1 || m.nameMissed) {
      return choose(
        doorId,
        candidates.map((p) => ({ id: p.id, view: view(p, asked ?? (nextStatuses(p.status)[0] as ProjectStatus)) })),
      );
    }
  }
  const target = candidates[0];
  if (!target) return refused(doorId, refuse({ code: "nothing_eligible" }));
  if (!asked) {
    const options = nextStatuses(target.status).filter((s) => s !== "draft");
    if (options.length === 0) {
      return refused(doorId, refuse({ code: "invalid_transition", title: target.title, from: target.status }));
    }
    return { kind: "ask-status", doorId, objectId: target.id, title: target.title, options };
  }
  if (!canTransition(target.status, asked)) {
    return refused(doorId, refuse({ code: "invalid_transition", title: target.title, from: target.status }));
  }
  const input = { projectId: target.id, toStatus: asked };
  const draft = await run(ctx, "project.status_set_draft", input);
  if (!draft.ok) {
    return draft.code === "invalid_transition"
      ? refused(doorId, refuse({ code: "invalid_transition", title: target.title, from: target.status }))
      : refused(doorId, await refusalOf(ctx, draft.code));
  }
  const data = asRecord(draft.data);
  const preview = asRecord(data.preview);
  const ends = typeof preview.endsActiveAssignments === "number" ? preview.endsActiveAssignments : null;
  return card(
    doorId,
    { door: "project.status_set", title: target.title, from: target.status, to: asked, endsActiveAssignments: ends },
    input,
    str(data.confirmationToken),
  );
}

type NeedRow = { id: string; title: string | null; place: string | null; createdAt: string | null };

/** The need list, read for the door's direction: open needs to close,
 *  closed needs to reopen (the lifecycle model's own rules). */
async function eligibleNeeds(ctx: DoorContext): Promise<Ok<{ needs: NeedRow[] }> | Refused> {
  const reopen = ctx.row.id === "demand.reopen";
  const read = await run(ctx, "demand.list", reopen ? { includeClosed: true } : {});
  if (!read.ok) return refusalOf(ctx, read.code);
  const needs = asList(asRecord(read.data).needs)
    .filter((n) => (reopen ? canReopenFrom(str(n.status)) : canCloseFrom(str(n.status))))
    .map((n) => ({
      id: String(n.id),
      title: str(n.title) ?? str(n.role),
      place: str(n.location) ?? str(n.country),
      createdAt: dayOf(n.createdAt),
    }));
  return { ok: true, needs };
}

type OfferRow = { id: string; title: string; status: string; offeredAt: string | null };

/** The organization's own offers that can still be taken back. */
async function eligibleOffers(ctx: DoorContext): Promise<Ok<{ offers: OfferRow[] }> | Refused> {
  const read = await run(ctx, "organization_offers.sent_list", {});
  if (!read.ok) return refusalOf(ctx, read.code);
  const offers = asList(asRecord(read.data).offers)
    .filter((o) => o.status === "offered" || o.status === "accepted")
    .map((o) => ({
      id: String(o.offerId),
      title: [str(o.roleOrWorkType), str(o.country)].filter(Boolean).join(" / "),
      status: String(o.status),
      offeredAt: dayOf(o.offeredAt),
    }));
  return { ok: true, offers };
}

/** The dispatcher's own prepare: its role gate, and its token when the tier
 *  carries one. A reversible action answers `no_confirmation_needed` after
 *  the gate passed — the card still waits for the press. */
async function dispatcherPrepare(ctx: DoorContext, input: Record<string, string>): Promise<Ok<{ token: string | null }> | Refused> {
  if (ctx.row.path.kind !== "dispatch") return refuse({ code: "failed" });
  const pre = await prepareConfirmationAction(ctx.row.path.actionId, input);
  if (pre.ok) return { ok: true, token: pre.token };
  if (pre.code === "no_confirmation_needed" && ctx.row.path.tier === "reversible") return { ok: true, token: null };
  return refusalOf(ctx, pre.code);
}

/** The answer when no single object is meant: the chips, or why there are none. */
function chooseOrRefuse<T extends { readonly id: string }>(
  doorId: DoorId,
  m: { readonly items: readonly T[]; readonly nameMissed: boolean },
  view: (item: T) => DoorView,
): Prepared | null {
  if (m.items.length === 0) return refused(doorId, refuse({ code: m.nameMissed ? "not_named" : "nothing_eligible" }));
  if (m.items.length === 1 && !m.nameMissed) return null;
  if (m.nameMissed && m.items.length > MAX_CHOICES) return refused(doorId, refuse({ code: "not_named" }));
  return choose(doorId, m.items.map((item) => ({ id: item.id, view: view(item) })));
}

async function prepareDemand(ctx: DoorContext, req: DoorPrepareRequest): Promise<Prepared> {
  const doorId = ctx.row.id as "demand.close" | "demand.reopen";
  const read = await eligibleNeeds(ctx);
  if (!read.ok) return refused(doorId, read);
  const m = meant(req, read.needs, (n) => n.title);
  if (!m) return refused(doorId, refuse({ code: "not_found" }));
  const detail = detailIfAlike(
    m.items,
    (n) => n.title ?? "",
    (n) => [n.place, n.createdAt].filter(Boolean).join(" · ") || null,
  );
  const view = (n: NeedRow): DoorView => {
    const when = detail(n);
    return when ? { door: doorId, title: n.title ?? "", when } : { door: doorId, title: n.title ?? "" };
  };
  const asked = chooseOrRefuse(doorId, m, view);
  if (asked) return asked;
  const target = m.items[0]!;
  const input = { requestId: target.id };
  const pre = await dispatcherPrepare(ctx, input);
  if (!pre.ok) return refused(doorId, pre);
  return card(doorId, view(target), input, pre.token);
}

async function prepareOfferWithdraw(ctx: DoorContext, req: DoorPrepareRequest): Promise<Prepared> {
  const doorId = ctx.row.id;
  const read = await eligibleOffers(ctx);
  if (!read.ok) return refused(doorId, read);
  const m = meant(req, read.offers, (o) => o.title);
  if (!m) return refused(doorId, refuse({ code: "not_found" }));
  const detail = detailIfAlike(m.items, (o) => `${o.title}|${o.status}`, (o) => o.offeredAt);
  const view = (o: OfferRow): DoorView => {
    const when = detail(o);
    return when
      ? { door: "offer.withdraw", title: o.title, status: o.status, when }
      : { door: "offer.withdraw", title: o.title, status: o.status };
  };
  const asked = chooseOrRefuse(doorId, m, view);
  if (asked) return asked;
  const target = m.items[0]!;
  const input = { offerId: target.id };
  const pre = await dispatcherPrepare(ctx, input);
  if (!pre.ok) return refused(doorId, pre);
  if (!pre.token) return refused(doorId, refuse({ code: "failed" }));
  return card(doorId, view(target), input, pre.token);
}

/**
 * Find the ONE object the sentence means and prepare its card. Nothing is
 * written: the card waits for the person's press.
 */
export async function prepareCapabilityDoorAction(req: DoorPrepareRequest): Promise<DoorPrepareResult> {
  try {
    const opened = await openDoor(req?.doorId, req?.expectedWorkspaceId, req?.locale);
    if (!opened.ok) return { kind: "refused", doorId: doorRow(req?.doorId)?.id ?? null, refusal: opened.refusal };
    const { ctx } = opened;
    const request: DoorPrepareRequest = {
      ...req,
      sentence: typeof req.sentence === "string" ? req.sentence.slice(0, 1000) : "",
      objectId: typeof req.objectId === "string" && UUID.test(req.objectId) ? req.objectId : undefined,
      toStatus: isProjectStatus(req.toStatus) ? req.toStatus : undefined,
    };
    const today = boundedToday(req.todayIso);
    switch (ctx.row.id) {
      case "absence.cancel":
        return await prepareAbsenceCancel(ctx, request, today);
      case "journal.correct":
        return await prepareJournalCorrect(ctx, request, today);
      case "project.status_set":
        return await prepareProjectStatus(ctx, request);
      case "demand.close":
      case "demand.reopen":
        return await prepareDemand(ctx, request);
      case "offer.withdraw":
        return await prepareOfferWithdraw(ctx, request);
    }
  } catch {
    return { kind: "refused", doorId: doorRow(req?.doorId)?.id ?? null, refusal: { code: "failed" } };
  }
}

/* ── confirm ────────────────────────────────────────────────────────────── */

/** Only the action's own input fields, each in its own shape. */
function cleanInput(doorId: DoorId, raw: unknown): Record<string, string> | null {
  const r = asRecord(raw);
  const uuid = (k: string) => (typeof r[k] === "string" && UUID.test(r[k] as string) ? (r[k] as string) : null);
  switch (doorId) {
    case "absence.cancel": {
      const absenceId = uuid("absenceId");
      return absenceId ? { absenceId } : null;
    }
    case "journal.correct": {
      const entryId = uuid("entryId");
      const workDate = typeof r.workDate === "string" && ISO_DAY.test(r.workDate) ? r.workDate : null;
      return entryId && workDate ? { entryId, workDate } : null;
    }
    case "project.status_set": {
      const projectId = uuid("projectId");
      return projectId && isProjectStatus(r.toStatus) ? { projectId, toStatus: r.toStatus } : null;
    }
    case "demand.close":
    case "demand.reopen": {
      const requestId = uuid("requestId");
      return requestId ? { requestId } : null;
    }
    case "offer.withdraw": {
      const offerId = uuid("offerId");
      return offerId ? { offerId } : null;
    }
  }
}

/** Still the state the card was prepared in — the dispatcher path has no
 *  token of its own for a reversible action, so it is re-read here. */
async function stillEligible(ctx: DoorContext, input: Record<string, string>): Promise<Ok<object> | Refused> {
  if (ctx.row.id === "offer.withdraw") {
    const read = await eligibleOffers(ctx);
    if (!read.ok) return read;
    return read.offers.some((o) => o.id === input.offerId) ? { ok: true } : refuse({ code: "expired" });
  }
  const read = await eligibleNeeds(ctx);
  if (!read.ok) return read;
  return read.needs.some((n) => n.id === input.requestId) ? { ok: true } : refuse({ code: "expired" });
}

/**
 * Run the action the person confirmed on the card — its own confirm step,
 * with its own token, after the same workspace and space checks.
 */
export async function confirmCapabilityDoorAction(req: DoorConfirmRequest): Promise<DoorConfirmResult> {
  try {
    const opened = await openDoor(req?.doorId, req?.expectedWorkspaceId, req?.locale);
    if (!opened.ok) return { kind: "refused", doorId: doorRow(req?.doorId)?.id ?? null, refusal: opened.refusal };
    const { ctx } = opened;
    const doorId = ctx.row.id;
    const input = cleanInput(doorId, req.input);
    if (!input) return { kind: "refused", doorId, refusal: { code: "failed" } };
    const token = typeof req.token === "string" && req.token.length >= 10 && req.token.length <= 4096 ? req.token : null;
    const path = ctx.row.path;

    if (path.kind === "pair") {
      if (!token) return { kind: "refused", doorId, refusal: { code: "expired" } };
      const metadata = { surface: "conversation", step: doorId };
      emitServerFunnelEvent(FUNNEL_EVENTS.chatActionAttempted, { source: "conversation-capability-door", metadata });
      const res = await run(ctx, path.confirm, { ...input, confirmationToken: token });
      if (!res.ok) return { kind: "refused", doorId, refusal: (await refusalOf(ctx, res.code)).refusal };
      emitServerFunnelEvent(FUNNEL_EVENTS.chatActionPersisted, { source: "conversation-capability-door", metadata });
      return { kind: "done", doorId };
    }

    if (path.tier === "confirm" && !token) return { kind: "refused", doorId, refusal: { code: "expired" } };
    const still = await stillEligible(ctx, input);
    if (!still.ok) return { kind: "refused", doorId, refusal: still.refusal };
    // The ONE dispatcher records the attempt and the result itself.
    const res = await dispatchWorkerAction(path.actionId, input, {
      locale: ctx.locale,
      confirmationToken: path.tier === "confirm" ? (token ?? undefined) : undefined,
      expectedWorkspaceId: ctx.expectedWorkspaceId,
    });
    if (!res.ok) return { kind: "refused", doorId, refusal: (await refusalOf(ctx, res.code)).refusal };
    return { kind: "done", doorId };
  } catch {
    return { kind: "refused", doorId: doorRow(req?.doorId)?.id ?? null, refusal: { code: "failed" } };
  }
}
