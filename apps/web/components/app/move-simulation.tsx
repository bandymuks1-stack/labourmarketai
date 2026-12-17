"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight } from "lucide-react";

import { StatusChip } from "@/components/app/status-chip";
import { Button, pillLinkClassName } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ToggleChip } from "@/components/ui/Chip";
import { Select } from "@/components/ui/Select";
import { dispatchWorkerAction, prepareConfirmationAction } from "@/lib/conversation/dispatch";
import {
  loadGroupMovePeople,
  loadGroupMoveProjects,
  loadProjectGroupMoveWhatIf,
} from "@/lib/conversation/project-move";
import {
  GROUP_MOVE_PEOPLE_LIMIT,
  type GroupMovePeopleResult,
  type GroupMovePerson,
  type GroupMoveProject,
  type GroupMoveWhatIf,
} from "@/lib/conversation/project-move-contract";
import { Link } from "@/lib/i18n/navigation";
import { countryDisplayName } from "@/lib/location/country-model";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { createUtcFormatter } from "@/lib/time/display";

/**
 * SEVERAL PEOPLE, OR A WHOLE TEAM, FROM ONE PROJECT TO ANOTHER: both projects
 * before and after, on the workforce planning page. The scenario writes
 * nothing. The only write offered is the EXISTING confirmed one-person move
 * (`company.move-worker`, strong tier), one person at a time, and only where
 * that move does exactly what the scenario shows: an individual assignment
 * and no recorded date clash. Everything else is settled on the projects page.
 */

type Notice = "unavailable" | "changed" | "noCompany";
type People = Extract<GroupMovePeopleResult, { kind: "ok" }>;

const noticeOf = (kind: "no-company" | "not-found" | "unavailable"): Notice =>
  kind === "no-company" ? "noCompany" : kind === "not-found" ? "changed" : "unavailable";

export function MoveSimulation({ workspaceId }: { workspaceId: string | null }) {
  const t = useTranslations("workforcePlanning.moveSim");
  const uid = useId();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [projects, setProjects] = useState<readonly GroupMoveProject[] | null>(null);
  const [people, setPeople] = useState<People | null>(null);
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<GroupMoveWhatIf | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [outcome, setOutcome] = useState<{ text: string; ok: boolean } | null>(null);
  // An answer to a choice that has changed since is dropped, never shown.
  const turn = useRef(0);

  async function ask<T>(read: () => Promise<T>, apply: (answer: T) => void) {
    const mine = ++turn.current;
    setBusy(true);
    setNotice(null);
    try {
      const answer = await read();
      if (mine === turn.current) apply(answer);
    } catch {
      if (mine === turn.current) setNotice("unavailable");
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  }

  function toggleOpen() {
    const next = !open;
    setOpen(next);
    if (next && projects === null) loadProjects();
  }

  function loadProjects() {
    void ask(loadGroupMoveProjects, (r) => (r.kind === "ok" ? setProjects(r.projects) : setNotice(noticeOf(r.kind))));
  }

  function pickFrom(id: string) {
    setFromId(id);
    if (id === toId) setToId("");
    setPeople(null);
    setSelected(new Set());
    setResult(null);
    setOutcome(null);
    if (!id) {
      turn.current += 1;
      setBusy(false);
      return;
    }
    void ask(
      () => loadGroupMovePeople({ fromProjectId: id }),
      (r) => (r.kind === "ok" ? setPeople(r) : setNotice(noticeOf(r.kind))),
    );
  }

  /** Any change of the question withdraws the answer to the previous one. */
  function changeQuestion() {
    turn.current += 1;
    setBusy(false);
    setResult(null);
    setNotice(null);
    setOutcome(null);
  }

  function choose(ids: readonly string[], on: boolean) {
    const next = new Set(selected);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    changeQuestion();
    setSelected(next);
  }

  const compare = (ids: ReadonlySet<string>) =>
    ask(
      () => loadProjectGroupMoveWhatIf({ workerProfileIds: [...ids], fromProjectId: fromId, toProjectId: toId }),
      (r) => (r.kind === "ok" ? setResult(r.whatIf) : setNotice(noticeOf(r.kind))),
    );

  /** After a real move the scenario is asked again for the people still in it:
   *  its "before" must be the projects as they now are. */
  async function afterMove(movedId: string) {
    const rest = new Set([...selected].filter((id) => id !== movedId));
    setSelected(rest);
    setResult(null);
    router.refresh();
    await ask(
      () => loadGroupMovePeople({ fromProjectId: fromId }),
      (r) => (r.kind === "ok" ? setPeople(r) : setNotice(noticeOf(r.kind))),
    );
    if (rest.size > 0) await compare(rest);
  }

  const all = people?.people.map((p) => p.workerProfileId) ?? [];
  const holdsAll = (ids: readonly string[]) => ids.length > 0 && ids.every((id) => selected.has(id));
  const tooMany = selected.size > GROUP_MOVE_PEOPLE_LIMIT;

  return (
    <section id="move-simulation" className="scroll-mt-20" data-testid="move-simulation">
      <Card compact className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-text-primary">{t("title")}</h2>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="min-h-11"
            aria-expanded={open}
            aria-controls={`${uid}-body`}
            onClick={toggleOpen}
            data-testid="move-simulation-toggle"
          >
            {open ? t("close") : t("open")}
          </Button>
        </div>

        <div id={`${uid}-body`} hidden={!open} className={open ? "flex flex-col gap-4" : undefined}>
          {projects && projects.length < 2 ? (
            <p className="text-sm text-text-secondary">{t("noProjects")}</p>
          ) : projects ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <ProjectSelect
                id={`${uid}-from`}
                label={t("from")}
                placeholder={t("pick")}
                value={fromId}
                projects={projects}
                onPick={pickFrom}
              />
              <ProjectSelect
                id={`${uid}-to`}
                label={t("to")}
                placeholder={t("pick")}
                value={toId}
                projects={projects.filter((p) => p.projectId !== fromId)}
                onPick={(id) => {
                  changeQuestion();
                  setToId(id);
                }}
              />
            </div>
          ) : null}

          {people && people.people.length === 0 ? (
            <p className="text-sm text-text-secondary">{t("noPeople")}</p>
          ) : people ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium text-text-primary">{t("people")}</legend>
              <div className="flex flex-wrap gap-2">
                <ToggleChip
                  pressed={holdsAll(all)}
                  onPressedChange={(on) => choose(all, on)}
                  testId="move-simulation-all"
                >
                  {t("all", { count: all.length })}
                </ToggleChip>
                {people.teams.map((team) => (
                  <ToggleChip
                    key={team.teamId}
                    pressed={holdsAll(team.memberIds)}
                    onPressedChange={(on) => choose(team.memberIds, on)}
                    testId="move-simulation-team"
                  >
                    {`${team.name ?? t("teamUnnamed")} (${team.memberIds.length})`}
                  </ToggleChip>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                {people.people.map((p) => (
                  <ToggleChip
                    key={p.workerProfileId}
                    pressed={selected.has(p.workerProfileId)}
                    onPressedChange={(on) => choose([p.workerProfileId], on)}
                    testId="move-simulation-person"
                  >
                    {p.name}
                  </ToggleChip>
                ))}
              </div>
            </fieldset>
          ) : null}

          {people && people.people.length > 0 ? (
            <Button
              type="button"
              size="sm"
              className="min-h-11 w-full sm:w-fit"
              disabled={busy || selected.size === 0 || tooMany || !toId}
              onClick={() => {
                changeQuestion();
                void compare(selected);
              }}
              data-testid="move-simulation-run"
            >
              {t("run", { count: selected.size })}
            </Button>
          ) : null}

          <div role="status" className="flex flex-col gap-2 text-sm empty:hidden">
            {busy ? <p className="text-text-muted">{t("loading")}</p> : null}
            {tooMany ? <p className="text-state-warning">{t("tooMany", { max: GROUP_MOVE_PEOPLE_LIMIT })}</p> : null}
            {outcome ? (
              <p className={outcome.ok ? "text-state-success" : "text-state-danger"} data-testid="move-simulation-outcome">
                {outcome.text}
              </p>
            ) : null}
            {notice ? (
              <p className="text-state-danger" data-testid="move-simulation-notice">
                {t(`notice.${notice}`)}
              </p>
            ) : null}
          </div>
          {notice && projects === null ? (
            <Button type="button" variant="secondary" size="sm" className="min-h-11 w-fit" onClick={loadProjects}>
              {t("retry")}
            </Button>
          ) : null}

          {result ? (
            <Scenario
              whatIf={result}
              workspaceId={workspaceId}
              onOutcome={(text, ok) => setOutcome({ text, ok })}
              onMoved={afterMove}
            />
          ) : null}
        </div>
      </Card>
    </section>
  );
}

function ProjectSelect({
  id,
  label,
  placeholder,
  value,
  projects,
  onPick,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  projects: readonly GroupMoveProject[];
  onPick: (id: string) => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-text-primary">
        {label}
      </label>
      <Select id={id} value={value} onChange={(e) => onPick(e.target.value)} className="min-h-11 w-full">
        <option value="">{placeholder}</option>
        {projects.map((p) => (
          <option key={p.projectId} value={p.projectId}>
            {p.city ? `${p.title} (${p.city})` : p.title}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** The answer. A dashed frame, as every plan on this page has: not a fact. */
function Scenario({
  whatIf,
  workspaceId,
  onOutcome,
  onMoved,
}: {
  whatIf: GroupMoveWhatIf;
  workspaceId: string | null;
  onOutcome: (text: string, ok: boolean) => void;
  onMoved: (workerProfileId: string) => Promise<void>;
}) {
  const t = useTranslations("workforcePlanning.moveSim");
  const tSkill = useTranslations("skillNames");
  const locale = useLocale();
  const day = createUtcFormatter(locale, { day: "numeric", month: "short", year: "numeric" });
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const { from, to, people } = whatIf;
  const skillNames = (slugs: readonly string[]) =>
    slugs.map((s) => (tSkill.has(s as never) ? tSkill(s as never) : s)).join(", ");
  const country = (code: string | null) => (code ? countryDisplayName(code, locale) : "");

  return (
    <div
      className="flex flex-col gap-4 rounded-md border border-dashed border-brand-blue/60 p-3 sm:p-4"
      data-testid="move-simulation-result"
    >
      <h3 ref={heading} tabIndex={-1} className="text-sm font-semibold text-text-primary outline-none">
        {t("badge")}
      </h3>

      <div className="grid gap-3 sm:grid-cols-2">
        <Side testid="move-simulation-from" title={from.title} before={from.headcountBefore} after={from.headcountAfter}>
          <Row>{from.openTasksLeft === null ? t("tasksUnread") : t("tasksLeft", { count: from.openTasksLeft })}</Row>
          {from.readinessTotal > 0 ? (
            <Row>{t("readinessFrom", { checked: from.readinessChecked, total: from.readinessTotal })}</Row>
          ) : null}
          {from.skillsLost === null ? (
            <Row>{t("skillsUnread")}</Row>
          ) : from.skillsLost.length > 0 ? (
            <Row>{t("skillsLost", { skills: skillNames(from.skillsLost) })}</Row>
          ) : null}
          {from.stayingWithoutSkills ? <Row>{t("stayingUnknown", { count: from.stayingWithoutSkills })}</Row> : null}
        </Side>
        <Side testid="move-simulation-to" title={to.title} before={to.headcountBefore} after={to.headcountAfter}>
          <Row>
            {to.startDate && to.endDate
              ? `${day(to.startDate) ?? to.startDate} – ${day(to.endDate) ?? to.endDate}`
              : t("noDates")}
          </Row>
          <Row>{to.unassignedTasks === null ? t("tasksUnread") : t("unassigned", { count: to.unassignedTasks })}</Row>
          <Row>{t("readinessTo", { count: to.readinessSuggested })}</Row>
          {to.skillsGained === null ? (
            <Row>{t("skillsUnread")}</Row>
          ) : to.skillsGained.length > 0 ? (
            <Row>{t("skillsGained", { skills: skillNames(to.skillsGained) })}</Row>
          ) : null}
          {whatIf.countryChanges === null ? (
            <Row>{t("countryUnknown")}</Row>
          ) : whatIf.countryChanges ? (
            <Row>{t("country", { from: country(from.country), to: country(to.country) })}</Row>
          ) : null}
        </Side>
      </div>

      <ul className="flex flex-col divide-y divide-ink-600">
        {people.map((p) => (
          <PersonRow
            key={p.workerProfileId}
            person={p}
            from={from}
            to={to}
            day={day}
            workspaceId={workspaceId}
            onOutcome={onOutcome}
            onMoved={onMoved}
          />
        ))}
      </ul>
    </div>
  );
}

function Side({
  title,
  before,
  after,
  testid,
  children,
}: {
  title: string;
  before: number;
  after: number;
  testid: string;
  children: ReactNode;
}) {
  const t = useTranslations("workforcePlanning.moveSim");
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md bg-ink-800/40 p-3" data-testid={testid}>
      <p className="break-words text-sm font-semibold text-text-primary">{title}</p>
      <p className="flex items-center gap-2 text-text-primary">
        <span className="sr-only">{t("headcount", { before, after })}</span>
        <span aria-hidden className="flex items-center gap-2 font-display text-2xl font-semibold tabular-nums">
          {before}
          <ArrowRight className="h-5 w-5 text-text-muted" />
          {after}
        </span>
        <span aria-hidden className="text-sm text-text-secondary">
          {t("peopleUnit")}
        </span>
      </p>
      <ul className="flex flex-col gap-1 text-sm text-text-secondary">{children}</ul>
    </div>
  );
}

const Row = ({ children }: { children: ReactNode }) => <li className="break-words">{children}</li>;

function PersonRow({
  person,
  from,
  to,
  day,
  workspaceId,
  onOutcome,
  onMoved,
}: {
  person: GroupMovePerson;
  from: GroupMoveWhatIf["from"];
  to: GroupMoveWhatIf["to"];
  day: (iso: string) => string | null;
  workspaceId: string | null;
  onOutcome: (text: string, ok: boolean) => void;
  onMoved: (workerProfileId: string) => Promise<void>;
}) {
  const t = useTranslations("workforcePlanning.moveSim");
  const tPlan = useTranslations("workforcePlanning");
  const locale = useLocale();
  const [asking, setAsking] = useState(false);
  const [moving, setMoving] = useState(false);
  const movable = person.through === "person" && !person.alreadyThere && person.dates !== "clash";

  /** The chat's own path: a fresh token, then the ONE dispatcher. */
  async function move() {
    setMoving(true);
    const input = { workerProfileId: person.workerProfileId, fromProjectId: from.projectId, toProjectId: to.projectId };
    const failed = () => {
      setMoving(false);
      setAsking(false);
      onOutcome(t("moveFailed", { name: person.name }), false);
    };
    try {
      const prep = await prepareConfirmationAction("company.move-worker", input);
      if (!prep.ok) return failed();
      const res = await dispatchWorkerAction("company.move-worker", input, {
        locale,
        confirmationToken: prep.token,
        expectedWorkspaceId: workspaceId ?? undefined,
      });
      if (!res.ok) return failed();
      const data = res.data as { ended?: boolean; reservation?: { state?: string } } | undefined;
      const done = data?.ended === true;
      const text = t(done ? "moved" : "movedPartial", { name: person.name, from: from.title, to: to.title });
      onOutcome(data?.reservation?.state === "collides" ? `${text} ${t("movedClash")}` : text, done);
    } catch {
      return failed();
    }
    await onMoved(person.workerProfileId);
  }

  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0" data-testid="move-simulation-row">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto min-w-0 break-words text-sm font-medium text-text-primary">{person.name}</span>
        {person.alreadyThere ? <StatusChip variant="neutral">{t("alreadyThere")}</StatusChip> : null}
        <StatusChip
          variant={person.dates === "clash" ? "attention" : person.dates === "clear" ? "success" : "neutral"}
        >
          {t(`dates.${person.dates}`)}
        </StatusChip>
      </div>
      {person.clashes.length > 0 || person.openTasks?.length ? (
        <ul className="flex flex-col gap-1 text-sm text-text-secondary">
          {person.clashes.map((c, i) => (
            <Row key={`${c.source}-${c.start}-${i}`}>
              {c.source === "absence" ? tPlan("rosterTimeline.away") : (c.label ?? tPlan(`committedWhere.kind.${c.source}`))}
              {`: ${day(c.start) ?? c.start} – ${day(c.end) ?? c.end}`}
            </Row>
          ))}
          {person.openTasks?.length ? (
            <Row>
              {t("personTasks", {
                tasks: person.openTasks.slice(0, 3).join(", "),
              })}
              {person.openTasks.length > 3 ? ` +${person.openTasks.length - 3}` : ""}
            </Row>
          ) : null}
        </ul>
      ) : null}
      {!movable ? (
        person.alreadyThere || person.through === null ? null : (
          <Link
            href={keepWorkspaceParam("/dashboard/projects" as "/dashboard", workspaceId)}
            className={`${pillLinkClassName} self-start`}
          >
            {person.through === "team" ? t("viaTeam") : t("settleClash")}
          </Link>
        )
      ) : asking ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" className="min-h-11" loading={moving} onClick={() => void move()}>
            {t("moveConfirm", { name: person.name })}
          </Button>
          <Button type="button" variant="ghost" size="sm" className="min-h-11" disabled={moving} onClick={() => setAsking(false)}>
            {t("cancel")}
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="pill"
          className="self-start"
          aria-label={t("moveNamed", { name: person.name })}
          onClick={() => setAsking(true)}
          data-testid="move-simulation-move"
        >
          {t("move")}
        </Button>
      )}
    </li>
  );
}
