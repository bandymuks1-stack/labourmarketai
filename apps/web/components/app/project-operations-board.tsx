"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import type {
  OperationalStatus,
  ProjectOperations,
  ReadinessItem,
  ReadinessStatus,
  WorkerOps,
} from "@/lib/projects/operations-derive";
import { OPERATIONAL_STATUSES, READINESS_STATUSES } from "@/lib/projects/operations-derive";
import {
  seedReadinessItemsAction,
  setOperationalStatusAction,
  upsertReadinessItemAction,
} from "@/lib/projects/operations-actions";
import { PrintButton } from "@/components/app/print-button";
import { Button } from "@/components/ui/Button";
import { ToggleChip } from "@/components/ui/Chip";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { playerInitials } from "@/lib/identity/player-identity";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";

/**
 * Project worker operations board (slices pilot-ops-launch-v1 +
 * pilot-ops-v2-status-docs; TASK 07 polish — arena card skin: initials with
 * the gold trust border ONLY for real manager-confirmed skills, glow/rise
 * tokens). Mobile-first, card-based — a manager operations / player-card
 * workflow, not an admin table.
 *
 * Honest by construction: every number is a real, RLS-scoped count; derived
 * "ready" reflects only the checked fields; the manager-set operational status
 * and the readiness/document checklist are shown verbatim from real rows and are
 * never auto-approved or auto-verified; empty states never imply data that does
 * not exist; candidate-skill clarification stays worker-owned and private.
 */

export interface OperationsBoardLabels {
  // header / summary
  eyebrow: string;
  untitledProject: string;
  statusLabel: string;
  locationLabel: string;
  startLabel: string;
  notSet: string;
  // counters
  countersTitle: string;
  totalAssigned: string;
  /** "Via team" - tag on a person who is on the project only through a team. */
  viaTeam: string;
  ready: string;
  readyBasis: string;
  needsDeclaredSkills: string;
  needsEvidence: string;
  needsFollowUp: string;
  openReviewItems: string;
  instructionsSent: string;
  // actions
  actionsTitle: string;
  assignAction: string;
  instructionsAction: string;
  csvAction: string;
  printAction: string;
  candidatesAction: string;
  // worker cards
  workersTitle: string;
  noWorkers: string;
  readyChip: string;
  notReadyChip: string;
  /** Skills or journal could not be read: readiness is not known (decision 0022). */
  readinessUnknownChip: string;
  readinessUnknownNote: string;
  declaredSkills: string;
  confirmedSkills: string;
  evidence: string;
  reviewItems: string;
  lastActivity: string;
  noActivity: string;
  assignedAt: string;
  missingTitle: string;
  missingName: string;
  missingDeclaredSkills: string;
  missingEvidence: string;
  followUpChip: string;
  playerCardLink: string;
  instructionLink: string;
  skillClarifyLink: string;
  // the legal and privacy lines that stay (owner 2026-12-20)
  documentsNote: string;
  candidateSkillNote: string;
  // v2 — operational status
  statusTitle: string;
  statusEmpty: string;
  statusHelper: string;
  save: string;
  saving: string;
  saved: string;
  saveError: string;
  needsMigration: string;
  statusLabels: Record<OperationalStatus, string>;
  // v2 — checklist
  checklist: {
    title: string;
    empty: string;
    seed: string;
    addItem: string;
    addPlaceholder: string;
    /** Suggested rows still to agree before the agreement — neutral. */
    toAgree: string;
    missing: string;
    received: string;
    checked: string;
    blocked: string;
    helper: string;
  };
  readinessStatusLabels: Record<ReadinessStatus, string>;
  defaultItemLabels: Record<string, string>;
  // v2 — filters
  filters: {
    title: string;
    all: string;
    byStatus: string;
    anyStatus: string;
    missingDocs: string;
    ready: string;
    needsSkillInfo: string;
    needsEvidence: string;
    docsChecked: string;
    followUp: string;
    none: string;
    showAll: string;
    /** Per-filter honest zero-state explanation (what "0 here" means + where
     *  the real next step lives). Keyed by every non-"all" filter. */
    empty: Record<Exclude<FilterKey, "all">, string>;
  };
  /** Action affordance appended to every counter card's accessible name —
   *  the cards are real controls (filter/open), never decorative stats. */
  counterOpenHint: string;
  counters2: {
    withMissingDocs: string;
    docsReceived: string;
    docsChecked: string;
    docsBlocked: string;
  };
}

export type FilterKey =
  | "all"
  | "missingDocs"
  | "ready"
  | "needsSkillInfo"
  | "needsEvidence"
  | "docsChecked"
  | "followUp";

/**
 * Interaction contract (user-journey root-cause repair v1): every counter
 * card IS a real control — a full-surface button that applies the matching
 * worker filter (or a link where the destination is another page). Keyboard
 * activation, visible focus ring, pressed state and an accessible name that
 * says what activation does. A zero value stays activatable and lands on an
 * honest, explained empty state — never a dead tile.
 */
function Counter({
  value,
  label,
  hint,
  testid,
  emphasis,
  openHint,
  active,
  onActivate,
  href,
}: {
  /** `null` = could not be read: shown as "—", never 0. */
  value: number | null;
  label: string;
  hint?: string;
  testid: string;
  emphasis?: boolean;
  openHint: string;
  active?: boolean;
  onActivate?: () => void;
  href?: string;
}) {
  const surface = `flex flex-col gap-0.5 rounded-md border p-3 text-left transition-colors duration-fast focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan ${
    active
      ? "border-brand-cyan bg-ink-800/70"
      : "border-ink-600 bg-ink-800/40 hover:border-brand-cyan"
  }`;
  const body = (
    <>
      <span
        className={`font-display text-2xl font-bold tracking-tightest ${
          emphasis ? "text-state-success" : "text-text-primary"
        }`}
      >
        {value ?? "—"}
      </span>
      <span className="font-mono text-meta uppercase tracking-label text-text-muted">
        {label}
      </span>
      {hint ? (
        <span className="text-meta leading-relaxed text-text-secondary">{hint}</span>
      ) : null}
    </>
  );
  const accessibleName = `${label} (${value ?? "—"}) — ${openHint}`;
  if (href) {
    return (
      <Link href={href} data-testid={testid} aria-label={accessibleName} className={surface}>
        {body}
      </Link>
    );
  }
  return (
    <button
      type="button"
      onClick={onActivate}
      aria-pressed={active === true}
      aria-label={accessibleName}
      data-testid={testid}
      className={`${surface} active:translate-y-px`}
    >
      {body}
    </button>
  );
}

function StatusEditor({
  worker,
  labels,
  projectId,
}: {
  worker: WorkerOps;
  labels: OperationsBoardLabels;
  projectId: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState<OperationalStatus | "">(worker.operationalStatus ?? "");
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);

  const save = () => {
    if (!value) return;
    setMsg(null);
    startTransition(async () => {
      const res = await setOperationalStatusAction({
        projectId,
        workerProfileId: worker.workerProfileId,
        status: value,
      });
      if (res.ok) {
        setMsg(labels.saved);
        router.refresh();
      } else {
        setMsg(res.code === "needs_migration" ? labels.needsMigration : labels.saveError);
      }
    });
  };

  return (
    <div className="flex flex-col gap-1 print:hidden" data-testid="ops-status-editor">
      <span className="font-mono text-meta uppercase tracking-label text-text-muted">
        {labels.statusTitle}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label={labels.statusTitle}
          value={value}
          onChange={(e) => setValue(e.target.value as OperationalStatus)}
          className="w-auto max-sm:min-h-11 max-sm:text-base"
          data-testid="ops-status-select"
        >
          <option value="">{labels.statusEmpty}</option>
          {OPERATIONAL_STATUSES.map((s) => (
            <option key={s} value={s}>
              {labels.statusLabels[s]}
            </option>
          ))}
        </Select>
        <Button
          type="button"
          onClick={save}
          disabled={pending || !value}
          variant="secondary"
          size="sm"
          className="min-h-11"
          data-testid="ops-status-save"
        >
          {pending ? labels.saving : labels.save}
        </Button>
        {msg ? <span className="text-meta text-text-secondary">{msg}</span> : null}
      </div>
    </div>
  );
}

function ChecklistEditor({
  worker,
  labels,
  projectId,
}: {
  worker: WorkerOps;
  labels: OperationsBoardLabels;
  projectId: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [newLabel, setNewLabel] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const onResult = (res: { ok: boolean; code?: string }) => {
    if (res.ok) {
      setMsg(null);
      router.refresh();
    } else {
      setMsg(res.code === "needs_migration" ? labels.needsMigration : labels.saveError);
    }
  };

  const setItemStatus = (item: ReadinessItem, status: ReadinessStatus) =>
    startTransition(async () => {
      const res = await upsertReadinessItemAction({
        projectId,
        workerProfileId: worker.workerProfileId,
        itemKey: item.itemKey,
        label: item.label,
        status,
      });
      onResult(res);
    });

  const addItem = () => {
    const label = newLabel.trim();
    if (!label) return;
    const itemKey = "custom_" + label.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 40);
    startTransition(async () => {
      const res = await upsertReadinessItemAction({
        projectId,
        workerProfileId: worker.workerProfileId,
        itemKey,
        label,
        status: "needed",
      });
      if (res.ok) setNewLabel("");
      onResult(res);
    });
  };

  const seed = () =>
    startTransition(async () => {
      const items = Object.entries(labels.defaultItemLabels).map(([itemKey, label]) => ({
        itemKey,
        label,
      }));
      const res = await seedReadinessItemsAction({
        projectId,
        workerProfileId: worker.workerProfileId,
        items,
      });
      onResult(res);
    });

  return (
    <div className="flex flex-col gap-2" data-testid="ops-checklist">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {labels.checklist.title}
        </span>
        <span className="flex flex-wrap gap-2 text-meta text-text-secondary">
          <span data-testid="ops-docs-to-agree">
            {labels.checklist.toAgree}: {worker.docsToAgree}
          </span>
          <span data-testid="ops-docs-missing">
            {labels.checklist.missing}: {worker.docsMissing}
          </span>
          <span>
            {labels.checklist.received}: {worker.docsReceived}
          </span>
          <span>
            {labels.checklist.checked}: {worker.docsChecked}
          </span>
          <span>
            {labels.checklist.blocked}: {worker.docsBlocked}
          </span>
        </span>
      </div>

      {worker.readinessItems.length === 0 ? (
        <p className="text-meta text-text-muted" data-testid="ops-checklist-empty">
          {labels.checklist.empty}
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {worker.readinessItems.map((item) => (
            <li
              key={item.itemKey}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-ink-600 px-2 py-1"
            >
              <span className="text-meta text-text-primary">{item.label}</span>
              <Select
                aria-label={item.label}
                value={item.status}
                disabled={pending}
                onChange={(e) => setItemStatus(item, e.target.value as ReadinessStatus)}
                className="w-auto max-sm:min-h-11 max-sm:text-base print:hidden"
                data-testid="ops-item-status-select"
              >
                {READINESS_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {labels.readinessStatusLabels[s]}
                  </option>
                ))}
              </Select>
              <span className="hidden text-meta text-text-secondary print:inline">
                {labels.readinessStatusLabels[item.status]}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        {worker.readinessItems.length === 0 ? (
          <Button
            type="button"
            onClick={seed}
            disabled={pending}
            variant="secondary"
            size="sm"
            className="min-h-11"
            data-testid="ops-checklist-seed"
          >
            {labels.checklist.seed}
          </Button>
        ) : null}
        <Input
          value={newLabel}
          onChange={(e) => setNewLabel(e.target.value)}
          aria-label={labels.checklist.addPlaceholder}
          placeholder={labels.checklist.addPlaceholder}
          className="w-auto min-w-0 flex-1 max-sm:min-h-11 max-sm:text-base"
          data-testid="ops-checklist-add-input"
        />
        <Button
          type="button"
          onClick={addItem}
          disabled={pending || newLabel.trim().length === 0}
          variant="secondary"
          size="sm"
          className="min-h-11"
          data-testid="ops-checklist-add"
        >
          {labels.checklist.addItem}
        </Button>
      </div>
      <p className="text-meta leading-relaxed text-text-muted">{labels.checklist.helper}</p>
      {msg ? <p className="text-meta text-text-secondary">{msg}</p> : null}
    </div>
  );
}

/** A figure that opens its records on the worker's page; the link fills its cell. */
const STAT_LINK =
  "after:absolute after:inset-0 after:content-[''] hover:text-brand-blue focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand-cyan";

function WorkerCard({
  worker,
  labels,
  locale,
  projectId,
  workspaceId,
}: {
  worker: WorkerOps;
  labels: OperationsBoardLabels;
  locale: string;
  projectId: string;
  workspaceId: string | null;
}) {
  const missingLabel = (code: string) =>
    code === "name"
      ? labels.missingName
      : code === "declared_skills"
        ? labels.missingDeclaredSkills
        : code === "work_evidence"
          ? labels.missingEvidence
          : code;

  // WAGON 6: SAME identity monogram as the worker Player Card (one card
  // system) — also fixes the broken local `split(/s+/)` initials copy.
  const initials = playerInitials(worker.name);
  // The worker's own page, never the manager's.
  const personHref = `/${locale}/dashboard/people/${worker.workerId}`;

  return (
    <article
      className="card-border glow-hover rise-in flex flex-col gap-3 p-4"
      data-testid="ops-worker-card"
      data-worker-id={worker.workerId}
      data-readiness-items={worker.readinessItems.length}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border bg-ink-700 font-display text-xs font-bold text-text-primary ${
              (worker.confirmedSkills ?? 0) > 0 ? "border-trust-accent/50" : "border-ink-500"
            }`}
          >
            {initials}
          </span>
          <h3 className="truncate font-display text-base font-semibold tracking-tightest text-text-primary">
            <Link
              href={personHref}
              className="inline-flex min-h-11 items-center underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
              data-testid="ops-worker-person"
            >
              {worker.name}
            </Link>
          </h3>
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {worker.viaTeam ? (
            <span
              className="rounded-full border border-ink-600 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-secondary"
              data-testid="ops-via-team-chip"
            >
              {labels.viaTeam}
            </span>
          ) : null}
          {worker.operationalStatus ? (
            <span
              className={`rounded-full border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${
                worker.operationalStatus === "ready"
                  ? "border-state-success/40 text-state-success"
                  : "border-ink-600 text-text-secondary"
              }`}
              data-testid="ops-status-chip"
            >
              {labels.statusLabels[worker.operationalStatus]}
            </span>
          ) : null}
          <span
            className={`rounded-full border px-2 py-0.5 font-mono text-meta uppercase tracking-label ${
              worker.ready
                ? "border-state-success/40 text-state-success"
                : "border-ink-600 text-text-secondary"
            }`}
            data-testid="ops-worker-readiness"
          >
            {worker.ready
              ? labels.readyChip
              : worker.readinessUnknown
                ? labels.readinessUnknownChip
                : labels.notReadyChip}
          </span>
        </div>
      </header>

      {/* A team member has no per-person assignment row: the per-person status
          and checklist writes are keyed to one, so they are not offered. */}
      {worker.viaTeam ? null : (
        <StatusEditor worker={worker} labels={labels} projectId={projectId} />
      )}

      <dl className="grid grid-cols-2 gap-2 text-meta sm:grid-cols-4">
        <div className="relative">
          <dt className="text-text-muted">{labels.declaredSkills}</dt>
          <dd className="font-display text-sm text-text-primary">
            <Link href={`${personHref}#person-skills`} className={STAT_LINK}>{worker.declaredSkills ?? "—"}</Link>
          </dd>
        </div>
        <div className="relative">
          <dt className="text-text-muted">{labels.confirmedSkills}</dt>
          <dd className="font-display text-sm text-text-primary">
            <Link href={`${personHref}#person-skills`} className={STAT_LINK}>{worker.confirmedSkills ?? "—"}</Link>
          </dd>
        </div>
        <div className="relative">
          <dt className="text-text-muted">{labels.evidence}</dt>
          <dd className="font-display text-sm text-text-primary">
            <Link href={`${personHref}#person-work`} className={STAT_LINK}>{worker.journalEntries ?? "—"}</Link>
          </dd>
        </div>
        <div>
          <dt className="text-text-muted">{labels.reviewItems}</dt>
          <dd className="font-display text-sm text-text-primary">{worker.openReviewItems ?? "—"}</dd>
        </div>
      </dl>

      {worker.missing.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="font-mono text-meta uppercase tracking-label text-text-muted">
            {labels.missingTitle}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {worker.missing.map((m) => (
              <span
                key={m}
                className="rounded-full border border-ink-600 px-2 py-0.5 text-meta text-text-secondary"
              >
                {missingLabel(m)}
              </span>
            ))}
            {worker.needsFollowUp ? (
              <span className="rounded-full border border-ink-600 px-2 py-0.5 text-meta text-text-secondary">
                {labels.followUpChip}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {worker.viaTeam ? null : (
        <ChecklistEditor worker={worker} labels={labels} projectId={projectId} />
      )}

      <footer className="flex flex-wrap items-center gap-3 text-meta print:hidden">
        <Link href={personHref} className="text-brand-cyan hover:underline">
          {labels.playerCardLink}
        </Link>
        <Link href={keepWorkspaceParam(`/${locale}/dashboard/instructions`, workspaceId)} className="text-brand-cyan hover:underline">
          {labels.instructionLink}
        </Link>
        <Link href={`${personHref}#person-skills`} className="text-brand-cyan hover:underline">
          {labels.skillClarifyLink}
        </Link>
      </footer>
    </article>
  );
}

export function ProjectOperationsBoard({
  ops,
  labels,
  locale,
  csvHref,
  projectId,
  workspaceId,
}: {
  ops: ProjectOperations;
  labels: OperationsBoardLabels;
  locale: string;
  csvHref: string;
  projectId: string;
  /** The project's own organization, when it is one of the person's
   *  workspaces: the instruction composer shows one organization at a time. */
  workspaceId: string | null;
}) {
  const { project, workers, counters } = ops;
  const location = [project.city, project.country].filter(Boolean).join(", ");

  const [filter, setFilter] = useState<FilterKey>("all");
  const [statusFilter, setStatusFilter] = useState<OperationalStatus | "">("");

  const filtered = useMemo(() => {
    return workers.filter((w) => {
      if (statusFilter && w.operationalStatus !== statusFilter) return false;
      switch (filter) {
        case "missingDocs":
          return w.docsMissing > 0;
        case "ready":
          return w.ready;
        case "needsSkillInfo":
          return w.declaredSkills !== null && w.declaredSkills <= 0;
        case "needsEvidence":
          return w.missing.includes("work_evidence");
        case "docsChecked":
          return w.docsChecked > 0;
        case "followUp":
          return w.needsFollowUp;
        default:
          return true;
      }
    });
  }, [workers, filter, statusFilter]);

  // Counter-card activation: apply the matching filter AND bring the worker
  // list into view — on mobile the list is below the fold, so a silent state
  // change would look like the tap did nothing.
  const applyCounterFilter = (key: FilterKey) => {
    setFilter(key);
    if (typeof document !== "undefined") {
      document
        .getElementById("ops-workers-section")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const filterBtn = (key: FilterKey, label: string) => (
    <ToggleChip
      pressed={filter === key}
      onPressedChange={() => setFilter(key)}
      testId={`ops-filter-${key}`}
    >
      {label}
    </ToggleChip>
  );

  return (
    <div className="flex flex-col gap-6" data-testid="project-operations-board">
      <header className="flex flex-col gap-1">
        <span className="font-mono text-meta uppercase tracking-label text-text-muted">
          {labels.eyebrow}
        </span>
        <h1 className="font-display text-3xl font-bold tracking-tightest text-text-primary">
          {project.title ?? labels.untitledProject}
        </h1>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary">
          <span>
            {labels.statusLabel}: {project.status ?? labels.notSet}
          </span>
          <span>
            {labels.locationLabel}: {location || labels.notSet}
          </span>
          <span>
            {labels.startLabel}: {project.startDate ?? labels.notSet}
          </span>
        </div>
      </header>

      <section className="flex flex-col gap-3">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">
          {labels.countersTitle}
        </h2>
        {counters.readinessUnknown > 0 ? (
          <p className="text-meta leading-relaxed text-text-secondary" data-testid="ops-readiness-unknown">
            {labels.readinessUnknownNote} ({counters.readinessUnknown})
          </p>
        ) : null}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          <Counter
            testid="ops-total"
            value={counters.totalAssigned}
            label={labels.totalAssigned}
            openHint={labels.counterOpenHint}
            active={filter === "all"}
            onActivate={() => applyCounterFilter("all")}
          />
          <Counter
            testid="ops-ready"
            value={counters.ready}
            label={labels.ready}
            hint={labels.readyBasis}
            emphasis
            openHint={labels.counterOpenHint}
            active={filter === "ready"}
            onActivate={() => applyCounterFilter("ready")}
          />
          <Counter
            testid="ops-needs-skills"
            value={counters.needsDeclaredSkills}
            label={labels.needsDeclaredSkills}
            openHint={labels.counterOpenHint}
            active={filter === "needsSkillInfo"}
            onActivate={() => applyCounterFilter("needsSkillInfo")}
          />
          <Counter
            testid="ops-needs-evidence"
            value={counters.needsEvidence}
            label={labels.needsEvidence}
            openHint={labels.counterOpenHint}
            active={filter === "needsEvidence"}
            onActivate={() => applyCounterFilter("needsEvidence")}
          />
          <Counter
            testid="ops-needs-followup"
            value={counters.needsFollowUp}
            label={labels.needsFollowUp}
            openHint={labels.counterOpenHint}
            active={filter === "followUp"}
            onActivate={() => applyCounterFilter("followUp")}
          />
          <Counter
            testid="ops-missing-docs"
            value={counters.withMissingDocs}
            label={labels.counters2.withMissingDocs}
            openHint={labels.counterOpenHint}
            active={filter === "missingDocs"}
            onActivate={() => applyCounterFilter("missingDocs")}
          />
          <Counter
            testid="ops-docs-checked"
            value={counters.docsChecked}
            label={labels.counters2.docsChecked}
            openHint={labels.counterOpenHint}
            active={filter === "docsChecked"}
            onActivate={() => applyCounterFilter("docsChecked")}
          />
          <Counter
            testid="ops-instructions"
            value={counters.instructionsSent}
            label={labels.instructionsSent}
            openHint={labels.counterOpenHint}
            href={keepWorkspaceParam(`/${locale}/dashboard/instructions`, workspaceId)}
          />
        </div>
      </section>

      <section className="flex flex-col gap-2 print:hidden">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">
          {labels.actionsTitle}
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href={`/${locale}/dashboard/projects`}
            className="rounded-md border border-ink-600 px-3 py-1.5 text-xs font-medium text-text-secondary hover:border-brand-cyan hover:text-text-primary"
            data-testid="ops-assign-link"
          >
            {labels.assignAction}
          </Link>
          <Link
            href={keepWorkspaceParam(`/${locale}/dashboard/instructions`, workspaceId)}
            className="rounded-md border border-ink-600 px-3 py-1.5 text-xs font-medium text-text-secondary hover:border-brand-cyan hover:text-text-primary"
            data-testid="ops-instructions-link"
          >
            {labels.instructionsAction}
          </Link>
          <a
            href={csvHref}
            className="rounded-md border border-ink-600 px-3 py-1.5 text-xs font-medium text-text-secondary hover:border-brand-cyan hover:text-text-primary"
            data-testid="ops-csv-link"
          >
            {labels.csvAction}
          </a>
          <Link
            href={`/${locale}/dashboard/candidates`}
            className="rounded-md border border-ink-600 px-3 py-1.5 text-xs font-medium text-text-secondary hover:border-brand-cyan hover:text-text-primary"
            data-testid="ops-candidates-link"
          >
            {labels.candidatesAction}
          </Link>
          <PrintButton label={labels.printAction} />
        </div>
      </section>

      <section className="flex flex-col gap-2 print:hidden" data-testid="ops-filters">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">
          {labels.filters.title}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {filterBtn("all", labels.filters.all)}
          {filterBtn("missingDocs", labels.filters.missingDocs)}
          {filterBtn("ready", labels.filters.ready)}
          {filterBtn("needsSkillInfo", labels.filters.needsSkillInfo)}
          {filterBtn("needsEvidence", labels.filters.needsEvidence)}
          {filterBtn("docsChecked", labels.filters.docsChecked)}
          {filterBtn("followUp", labels.filters.followUp)}
          <Select
            aria-label={labels.filters.byStatus}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as OperationalStatus)}
            className="w-auto max-sm:min-h-11 max-sm:text-base"
            data-testid="ops-filter-status"
          >
            <option value="">{labels.filters.anyStatus}</option>
            {OPERATIONAL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {labels.statusLabels[s]}
              </option>
            ))}
          </Select>
        </div>
      </section>

      <section id="ops-workers-section" className="flex flex-col gap-3 scroll-mt-4">
        <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">
          {labels.workersTitle}
        </h2>
        {workers.length === 0 ? (
          <div className="card-border flex flex-col items-start gap-3 p-4" data-testid="ops-no-workers">
            <p className="text-sm text-text-secondary">{labels.noWorkers}</p>
            <Link
              href={`/${locale}/dashboard/projects`}
              className="rounded-md border border-ink-600 px-3 py-1.5 text-xs font-medium text-text-secondary hover:border-brand-cyan hover:text-text-primary"
              data-testid="ops-no-workers-assign"
            >
              {labels.assignAction}
            </Link>
          </div>
        ) : filtered.length === 0 ? (
          <div className="card-border flex flex-col items-start gap-2 p-4" data-testid="ops-filter-none">
            <p className="text-sm text-text-secondary">{labels.filters.none}</p>
            {filter !== "all" ? (
              <p className="text-xs leading-relaxed text-text-muted" data-testid="ops-filter-none-hint">
                {labels.filters.empty[filter]}
              </p>
            ) : null}
            <Button
              type="button"
              onClick={() => {
                setFilter("all");
                setStatusFilter("");
              }}
              variant="secondary"
              size="sm"
              className="min-h-11"
              data-testid="ops-filter-show-all"
            >
              {labels.filters.showAll}
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filtered.map((w) => (
              <WorkerCard
                key={w.workerId}
                worker={w}
                labels={labels}
                locale={locale}
                projectId={projectId}
                workspaceId={workspaceId}
              />
            ))}
          </div>
        )}
      </section>

      {/* The legal and privacy lines, once each, no heading. statusHelper
          covers BOTH "ready" chips — the manager-set status (ops-status-chip)
          and the computed skills-and-evidence readiness (ops-worker-readiness):
          neither is a legal verification or an AI judgement. No document
          counts as received unless a manager marks it; skill clarifications
          stay private to the worker. */}
      <ul className="flex flex-col gap-1 text-meta text-text-muted" data-testid="ops-status-legal">
        <li>{labels.statusHelper}</li>
        <li>{labels.documentsNote}</li>
        <li>{labels.candidateSkillNote}</li>
      </ul>
    </div>
  );
}
