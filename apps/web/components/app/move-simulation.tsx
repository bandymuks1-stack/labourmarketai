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
import { clashAfterMove, noticeIsFailure, selectionAfterMove, staysAfterMove } from "@/lib/conversation/project-group-move-model";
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
import { moveSourceIn, projectTeamHref } from "@/lib/navigation/cross-surface-doors";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { createUtcFormatter } from "@/lib/time/display";

/**
 * SEVERAL PEOPLE, OR A WHOLE TEAM, FROM ONE PROJECT TO ANOTHER: both projects
 * before and after, on the workforce planning page. The scenario writes
 * nothing and sits alone in its dashed frame. The only write offered is the
 * EXISTING confirmed one-person move (`company.move-worker`, strong tier), one
 * person at a time, OUTSIDE that frame, and only where that move does exactly
 * what the scenario shows: an individual assignment and no recorded date
 * clash. Everything else is settled on the project's own page.
 *
 * FROM A PROJECT'S TEAM AND BACK (FN-11.3). A project's team view opens this
 * with that project asked as the source (`initialFromId`, the page's `?move=`).
 * It is taken only when the list read here for this viewer holds it
 * (`moveSourceIn`), and it waits for the first list that answers, so a retry
 * after a failed read still takes it. Each side of the answer leads to its
 * project's team.
 *
 * The scenario reads the ACTIVE organization workspace (the employer
 * resolver), while the page around it lists the person's own organizations.
 * In the personal workspace (`workspaceId` null) there is none to read: the
 * scenario is not offered, and `switchWorkspace` (the existing
 * membership-checked switch) stands in its place; with no organization to
 * switch into there is nothing to choose, and nothing is rendered. There "no
 * company" is a state, not a failure: never styled as one, never retried. In
 * an organization workspace the same answer also covers a read that failed
 * for a moment (the project list folds every resolver refusal into it), so
 * there it stays a failure with its retry.
 */

type Notice = "unavailable" | "changed" | "noCompany" | "stale";
type People = Extract<GroupMovePeopleResult, { kind: "ok" }>;

const noticeOf = (kind: "no-company" | "not-found" | "unavailable" | "stale-context"): Notice =>
  kind === "no-company"
    ? "noCompany"
    : kind === "not-found"
      ? "changed"
      : kind === "stale-context"
        ? "stale"
        : "unavailable";

/** The confirmed one-person move does what the scenario shows for this person. */
const canMove = (person: GroupMovePerson): boolean =>
  person.through === "person" && !person.alreadyThere && person.dates !== "clash";

const projectHref = (projectId: string, workspaceId: string | null) =>
  keepWorkspaceParam(`/dashboard/projects/${projectId}` as "/dashboard", workspaceId);

/** The project's page at its team: where the people of a side are seen. */
const teamHref = (projectId: string, workspaceId: string | null) =>
  keepWorkspaceParam(projectTeamHref(projectId) as "/dashboard", workspaceId);

export function MoveSimulation({
  workspaceId,
  initialFromId = null,
  switchWorkspace,
}: {
  /** The organization workspace the page rendered for; null in the personal one. */
  workspaceId: string | null;
  /** The source project the address asks for; null = none. */
  initialFromId?: string | null;
  /** The switch into each organization the scenario can read; nothing when there is none. */
  switchWorkspace?: ReactNode;
}) {
  const t = useTranslations("workforcePlanning.moveSim");
  const tChat = useTranslations("conversation.chat");
  const uid = useId();
  const router = useRouter();
  // Opened from a project's team, the simulation stands open on that project.
  // Without an organization workspace there is nothing to read: the asked
  // source is not taken, and nothing opens or is asked by itself.
  const askedFromId = workspaceId === null ? null : initialFromId;
  const [open, setOpen] = useState(askedFromId !== null);
  const [busy, setBusy] = useState(false);
  const [projects, setProjects] = useState<readonly GroupMoveProject[] | null>(null);
  const [people, setPeople] = useState<People | null>(null);
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [result, setResult] = useState<GroupMoveWhatIf | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [outcome, setOutcome] = useState<{ text: string; ok: boolean } | null>(null);
  // One real move at a time: while it runs the question cannot change.
  const [movingId, setMovingId] = useState<string | null>(null);
  // An answer to a choice that has changed since is dropped, never shown.
  const turn = useRef(0);
  // The selection as it is NOW, for a continuation that outlives its render.
  const selectedNow = useRef<ReadonlySet<string>>(selected);
  const expectedWorkspaceId = workspaceId;
  const noWorkspace = workspaceId === null;
  const failed = notice !== null && noticeIsFailure(notice, workspaceId);

  function select(next: ReadonlySet<string>) {
    selectedNow.current = next;
    setSelected(next);
  }

  /** Answers whether `apply` ran: a dropped or failed answer did not. */
  async function ask<T>(read: () => Promise<T>, apply: (answer: T) => void): Promise<boolean> {
    const mine = ++turn.current;
    setBusy(true);
    setNotice(null);
    try {
      const answer = await read();
      if (mine !== turn.current) return false;
      apply(answer);
      return true;
    } catch {
      if (mine === turn.current) setNotice("unavailable");
      return false;
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  }

  function toggleOpen() {
    const next = !open;
    setOpen(next);
    if (next && projects === null) loadProjects();
  }

  // The source the address asks for, kept until a list has answered: a first
  // read that failed leaves it for the retry. After that the controls own the
  // choice.
  const askedSource = useRef(askedFromId);

  /** `asked`: the source to choose once the list is read, when it holds it. */
  function loadProjects(asked: string | null = askedSource.current) {
    void ask(
      () => loadGroupMoveProjects({ expectedWorkspaceId }),
      (r) => {
        if (r.kind !== "ok") return setNotice(noticeOf(r.kind));
        setProjects(r.projects);
        askedSource.current = null;
        const source = moveSourceIn(r.projects, asked);
        if (source) pickFrom(source);
      },
    );
  }

  useEffect(() => {
    if (askedSource.current) loadProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function pickFrom(id: string) {
    setFromId(id);
    if (id === toId) setToId("");
    setPeople(null);
    select(new Set());
    setResult(null);
    setOutcome(null);
    if (!id) {
      turn.current += 1;
      setBusy(false);
      return;
    }
    void ask(
      () => loadGroupMovePeople({ fromProjectId: id, expectedWorkspaceId }),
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
    const next = new Set(selectedNow.current);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    changeQuestion();
    select(next);
  }

  const compare = (ids: ReadonlySet<string>) =>
    ask(
      () =>
        loadProjectGroupMoveWhatIf({
          workerProfileIds: [...ids],
          fromProjectId: fromId,
          toProjectId: toId,
          expectedWorkspaceId,
        }),
      (r) => (r.kind === "ok" ? setResult(r.whatIf) : setNotice(noticeOf(r.kind))),
    );

  /** After a real move the scenario is asked again for the people still in it:
   *  its "before" must be the projects as they now are. The selection is taken
   *  as it is now and cut to the people the source still lists. */
  async function afterMove(movedId: string) {
    setResult(null);
    router.refresh();
    select(selectionAfterMove(selectedNow.current, null, movedId));
    const source = { listed: false };
    await ask(
      () => loadGroupMovePeople({ fromProjectId: fromId, expectedWorkspaceId }),
      (r) => {
        if (r.kind !== "ok") return setNotice(noticeOf(r.kind));
        source.listed = true;
        setPeople(r);
        select(
          selectionAfterMove(
            selectedNow.current,
            r.people.map((p) => p.workerProfileId),
            movedId,
          ),
        );
      },
    );
    setMovingId(null);
    if (source.listed && selectedNow.current.size > 0) await compare(selectedNow.current);
  }

  const all = people?.people.map((p) => p.workerProfileId) ?? [];
  const holdsAll = (ids: readonly string[]) => ids.length > 0 && ids.every((id) => selected.has(id));
  const tooMany = selected.size > GROUP_MOVE_PEOPLE_LIMIT;
  const locked = movingId !== null;
  const movable = result?.people.filter(canMove) ?? [];

  // Nothing to read and nothing to switch into: no sentence asking to choose.
  if (noWorkspace && !switchWorkspace) return null;

  return (
    <section id="move-simulation" className="scroll-mt-20" data-testid="move-simulation">
      <Card compact className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-text-primary">{t("title")}</h2>
          {noWorkspace ? null : (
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
          )}
        </div>
        {noWorkspace ? (
          <>
            <p className="text-sm text-text-secondary" data-testid="move-simulation-no-workspace">
              {t("notice.noCompany")}
            </p>
            {switchWorkspace}
          </>
        ) : null}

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
                disabled={locked}
                onPick={pickFrom}
              />
              <ProjectSelect
                id={`${uid}-to`}
                label={t("to")}
                placeholder={t("pick")}
                value={toId}
                projects={projects.filter((p) => p.projectId !== fromId)}
                disabled={locked}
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
                  disabled={locked}
                  testId="move-simulation-all"
                >
                  {t("all", { count: all.length })}
                </ToggleChip>
                {people.teams.map((team) => (
                  <ToggleChip
                    key={team.teamId}
                    pressed={holdsAll(team.memberIds)}
                    onPressedChange={(on) => choose(team.memberIds, on)}
                    disabled={locked}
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
                    disabled={locked}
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
              disabled={busy || locked || selected.size === 0 || tooMany || !toId}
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
              <p
                className={failed ? "text-state-danger" : "text-text-secondary"}
                data-testid="move-simulation-notice"
              >
                {notice === "stale" ? tChat("staleContext") : t(`notice.${notice}`)}
              </p>
            ) : null}
          </div>
          {failed && projects === null ? (
            <Button type="button" variant="secondary" size="sm" className="min-h-11 w-fit" onClick={() => loadProjects()}>
              {t("retry")}
            </Button>
          ) : null}

          {result ? <Scenario whatIf={result} workspaceId={workspaceId} /> : null}
          {result && movable.length > 0 ? (
            <RealMoves
              people={movable}
              from={result.from}
              to={result.to}
              workspaceId={workspaceId}
              movingId={movingId}
              onStart={(id) => {
                setOutcome(null);
                setMovingId(id);
              }}
              onFailed={(text, changed) => {
                setMovingId(null);
                setOutcome({ text, ok: false });
                // Refused because the person's standing is no longer the one
                // shown: the scenario is withdrawn and asked again.
                if (changed) {
                  setResult(null);
                  void compare(selectedNow.current);
                }
              }}
              onMoved={(id, text, ok) => {
                setOutcome({ text, ok });
                return afterMove(id);
              }}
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
  disabled,
  onPick,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  projects: readonly GroupMoveProject[];
  disabled: boolean;
  onPick: (id: string) => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-text-primary">
        {label}
      </label>
      <Select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(e) => onPick(e.target.value)}
        className="min-h-11 w-full disabled:opacity-60"
      >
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

/** The answer, and nothing but the answer: no control in this frame changes
 *  anything. A dashed frame, as every plan on this page has: not a fact. */
function Scenario({ whatIf, workspaceId }: { whatIf: GroupMoveWhatIf; workspaceId: string | null }) {
  const t = useTranslations("workforcePlanning.moveSim");
  const tPlan = useTranslations("workforcePlanning");
  const tSkill = useTranslations("skillNames");
  const locale = useLocale();
  const day = createUtcFormatter(locale, { day: "numeric", month: "short", year: "numeric" });
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const { from, to, people } = whatIf;
  const skillNames = (slugs: readonly string[]) =>
    slugs.map((s) => (tSkill.has(s as never) ? tSkill(s as never) : s)).join(", ");
  const country = (code: string | null) => (code ? countryDisplayName(code, locale) : "");
  const shown = (iso: string) => day(iso) ?? iso;

  return (
    <div
      className="flex flex-col gap-4 rounded-md border border-dashed border-brand-blue/60 p-3 sm:p-4"
      data-testid="move-simulation-result"
    >
      <h3 ref={heading} tabIndex={-1} className="text-sm font-semibold text-text-primary outline-none">
        {t("badge")}
      </h3>

      <div className="grid gap-3 sm:grid-cols-2">
        <Side
          testid="move-simulation-from"
          title={from.title}
          href={teamHref(from.projectId, workspaceId)}
          before={from.headcountBefore}
          after={from.headcountAfter}
        >
          {from.headcountAfter === null ? <Row>{t("teamUnknown")}</Row> : null}
          <Row>{from.openTasksLeft === null ? t("tasksUnread") : t("tasksLeft", { count: from.openTasksLeft })}</Row>
          {from.readinessTotal > 0 ? (
            <Row>{t("readinessFrom", { checked: from.readinessChecked, total: from.readinessTotal })}</Row>
          ) : null}
          {from.skillsLost?.length ? <Row>{t("skillsLost", { skills: skillNames(from.skillsLost) })}</Row> : null}
        </Side>
        <Side
          testid="move-simulation-to"
          title={to.title}
          href={teamHref(to.projectId, workspaceId)}
          before={to.headcountBefore}
          after={to.headcountAfter}
        >
          <Row>
            {to.startDate && to.endDate
              ? `${shown(to.startDate)} – ${shown(to.endDate)}`
              : to.startDate
                ? tPlan("committedWhere.openEnded", { start: shown(to.startDate) })
                : t("noDates")}
          </Row>
          <Row>{to.unassignedTasks === null ? t("tasksUnread") : t("unassigned", { count: to.unassignedTasks })}</Row>
          <Row>{t("readinessTo", { count: to.readinessSuggested })}</Row>
          {to.skillsGained?.length ? <Row>{t("skillsGained", { skills: skillNames(to.skillsGained) })}</Row> : null}
          {whatIf.countryChanges === null ? (
            <Row>{t("countryUnknown")}</Row>
          ) : whatIf.countryChanges ? (
            <Row>{t("country", { from: country(from.country), to: country(to.country) })}</Row>
          ) : null}
        </Side>
      </div>

      {/* Lost or new cannot be said from a reading that is not whole: what the
          moving people are seen to hold is stated instead, and "not known"
          only when nothing is seen. */}
      {from.skillsLost === null || to.skillsGained === null ? (
        <p className="break-words text-sm text-text-secondary" data-testid="move-simulation-skills">
          {whatIf.movingSkills.length > 0
            ? t("skillsMoving", { skills: skillNames(whatIf.movingSkills) })
            : t("skillsUnknown")}
        </p>
      ) : null}

      <ul className="flex flex-col divide-y divide-ink-600">
        {people.map((p) => (
          <li key={p.workerProfileId} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0" data-testid="move-simulation-row">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-auto min-w-0 break-words text-sm font-medium text-text-primary">{p.name}</span>
              {p.alreadyThere ? <StatusChip variant="neutral">{t("alreadyThere")}</StatusChip> : null}
              <StatusChip variant={p.dates === "clash" ? "attention" : p.dates === "clear" ? "success" : "neutral"}>
                {t(`dates.${p.dates}`)}
              </StatusChip>
            </div>
            {p.clashes.length > 0 || p.openTasks?.length || p.staysThroughTeam ? (
              <ul className="flex flex-col gap-1 text-sm text-text-secondary">
                {p.clashes.map((c, i) => (
                  <Row key={`${c.source}-${c.start}-${i}`}>
                    {c.source === "absence"
                      ? tPlan("rosterTimeline.away")
                      : (c.label ?? tPlan(`committedWhere.kind.${c.source}`))}
                    {`: ${shown(c.start)} – ${shown(c.end)}`}
                  </Row>
                ))}
                {p.staysThroughTeam ? <Row>{t("staysViaTeam", { project: from.title })}</Row> : null}
                {p.openTasks?.length ? (
                  <Row>
                    {t("personTasks", { tasks: p.openTasks.slice(0, 3).join(", ") })}
                    {p.openTasks.length > 3 ? ` +${p.openTasks.length - 3}` : ""}
                  </Row>
                ) : null}
              </ul>
            ) : null}
            {canMove(p) || p.alreadyThere ? null : (
              <Link
                href={projectHref(p.through === "team" ? from.projectId : to.projectId, workspaceId)}
                className={`${pillLinkClassName} self-start`}
              >
                {p.through === "team" ? t("viaTeam") : t("settleClash")}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Side({
  title,
  href,
  before,
  after,
  testid,
  children,
}: {
  title: string;
  href: ReturnType<typeof projectHref>;
  before: number;
  /** null = not known. */
  after: number | null;
  testid: string;
  children: ReactNode;
}) {
  const t = useTranslations("workforcePlanning.moveSim");
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md bg-ink-800/40 p-3" data-testid={testid}>
      <Link
        href={href}
        className="inline-flex min-h-11 items-center self-start break-words text-sm font-semibold text-text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
      >
        {title}
      </Link>
      <p className="flex items-center gap-2 text-text-primary">
        <span className="sr-only">
          {after === null ? t("headcountUnknown", { before }) : t("headcount", { before, after })}
        </span>
        <span aria-hidden className="flex items-center gap-2 font-display text-2xl font-semibold tabular-nums">
          {before}
          <ArrowRight className="h-5 w-5 text-text-muted" />
          {after ?? "—"}
        </span>
        <span aria-hidden className="text-sm text-text-secondary">
          {t("peopleUnit", { count: after ?? before })}
        </span>
      </p>
      <ul className="flex flex-col gap-1 text-sm text-text-secondary">{children}</ul>
    </div>
  );
}

const Row = ({ children }: { children: ReactNode }) => <li className="break-words">{children}</li>;

/**
 * THE REAL THING, outside the simulation's frame: the existing confirmed
 * one-person move for the people the scenario found movable. One runs at a
 * time; the others wait for it.
 */
function RealMoves({
  people,
  from,
  to,
  workspaceId,
  movingId,
  onStart,
  onFailed,
  onMoved,
}: {
  people: readonly GroupMovePerson[];
  from: GroupMoveWhatIf["from"];
  to: GroupMoveWhatIf["to"];
  workspaceId: string | null;
  movingId: string | null;
  onStart: (workerProfileId: string) => void;
  /** `changed` = the refusal says the scenario shown is no longer true. */
  onFailed: (text: string, changed?: boolean) => void;
  onMoved: (workerProfileId: string, text: string, ok: boolean) => Promise<void>;
}) {
  const t = useTranslations("workforcePlanning.moveSim");
  const tChat = useTranslations("conversation.chat");
  const locale = useLocale();
  const uid = useId();
  const [askingId, setAskingId] = useState<string | null>(null);

  /** The chat's own path: a fresh token, then the ONE dispatcher. */
  async function move(person: GroupMovePerson) {
    onStart(person.workerProfileId);
    const input = { workerProfileId: person.workerProfileId, fromProjectId: from.projectId, toProjectId: to.projectId };
    const failed = (code?: string) => {
      setAskingId(null);
      // On the source only through a team now: the action's own sentence, the
      // same one the chat says, at prepare and at confirm alike.
      if (code === "via_team_only") onFailed(tChat("moveViaTeamOnlyNow"), true);
      else onFailed(code === "stale_context" ? tChat("staleContext") : t("moveFailed", { name: person.name }));
    };
    let text: string;
    let done: boolean;
    try {
      const prep = await prepareConfirmationAction("company.move-worker", input);
      if (!prep.ok) return failed(prep.code);
      const res = await dispatchWorkerAction("company.move-worker", input, {
        locale,
        confirmationToken: prep.token,
        expectedWorkspaceId: workspaceId ?? undefined,
      });
      if (!res.ok) return failed(res.code);
      const data = res.data as
        | { ended?: boolean; stillViaTeams?: unknown; reservation?: { state?: unknown; collisions?: unknown } }
        | undefined;
      done = data?.ended === true;
      text = t(done ? "moved" : "movedPartial", { name: person.name, from: from.title, to: to.title });
      // The verdict was computed before the source assignment ended: the
      // source itself is no clash once the person has left it. Whether a team
      // keeps them there is the move's own answer, read at confirm.
      const clash = clashAfterMove({
        reservation: data?.reservation,
        fromProjectId: from.projectId,
        ended: done,
        staysThroughTeam: staysAfterMove(data),
      });
      if (clash) text = `${text} ${t("movedClash")}`;
    } catch {
      return failed();
    }
    setAskingId(null);
    await onMoved(person.workerProfileId, text, done);
  }

  return (
    <section aria-labelledby={`${uid}-real`} className="flex flex-col gap-2" data-testid="move-simulation-real">
      <h3 id={`${uid}-real`} className="text-sm font-semibold text-text-primary">
        {t("realMove")}
      </h3>
      <ul className="flex flex-col divide-y divide-ink-600">
        {people.map((person) => {
          const moving = movingId === person.workerProfileId;
          return (
            <li
              key={person.workerProfileId}
              className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0"
              data-testid="move-simulation-real-row"
            >
              <span className="mr-auto min-w-0 break-words text-sm font-medium text-text-primary">{person.name}</span>
              {askingId === person.workerProfileId ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    className="min-h-11"
                    loading={moving}
                    disabled={movingId !== null}
                    onClick={() => void move(person)}
                    data-testid="move-simulation-confirm"
                  >
                    {t("moveConfirm", { name: person.name })}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="min-h-11"
                    disabled={movingId !== null}
                    onClick={() => setAskingId(null)}
                  >
                    {t("cancel")}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="pill"
                  aria-label={t("moveNamed", { name: person.name })}
                  disabled={movingId !== null}
                  onClick={() => setAskingId(person.workerProfileId)}
                  data-testid="move-simulation-move"
                >
                  {t("move")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
