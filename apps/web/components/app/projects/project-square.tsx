"use client";

import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRightLeft } from "lucide-react";

import { PersonPortrait } from "@/components/app/identity/person-portrait";
import { Scenario as MoveScenario } from "@/components/app/move-simulation";
import { Button } from "@/components/ui/Button";
import { dispatchWorkerAction, prepareConfirmationAction } from "@/lib/conversation/dispatch";
import { confirmedMoveApplies } from "@/lib/conversation/project-group-move-model";
import { loadGroupMovePeople, loadProjectGroupMoveWhatIf } from "@/lib/conversation/project-move";
import { GROUP_MOVE_PEOPLE_LIMIT, type GroupMoveWhatIf } from "@/lib/conversation/project-move-contract";
import { playerInitials } from "@/lib/identity/player-identity";
import {
  sameProfileSet,
  squareMoveRefusal,
  squareMoveTargets,
  squareTeamMoveOutcome,
  type SquareCard,
  type SquareColumn,
  type SquareTeamCard,
} from "@/lib/projects/project-square-model";
import { moveTeamAssignmentAction } from "@/lib/projects/team-assignment-actions";
import { cn } from "@/lib/utils";

/**
 * THE PROJECT SQUARE (§1.15 X): one column per unfinished project, one card
 * per person or team on it. A manager drags a card onto another column, or
 * picks the column from the card's Move menu (keyboard and touch). Neither
 * writes: both open the existing what-if (`loadProjectGroupMoveWhatIf`) inline,
 * inside the target column (one workspace, no popup), with Move and Cancel.
 * Move reaches the existing writes only — the confirmed
 * one-person move (`company.move-worker`, the ONE dispatcher with its fresh
 * token and role gate) or the team assignment move (WRK-6 writes). Without
 * the right (`mayMove` false) the board is read-only.
 */

type Pending = { readonly card: SquareCard; readonly to: SquareColumn };
type Read =
  | { readonly kind: "loading" }
  | { readonly kind: "ok"; readonly whatIf: GroupMoveWhatIf; readonly memberIds: readonly string[] }
  | { readonly kind: "notice"; readonly notice: "unavailable" | "changed" | "stale" };

const OPEN_LINK =
  "inline-flex min-h-11 items-center break-words underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan";
const cardName = (card: SquareCard, unnamed: string) => (card.kind === "person" ? card.name : (card.name ?? unnamed));

export function ProjectSquare({
  columns,
  mayMove,
  workspaceId,
}: {
  columns: readonly SquareColumn[];
  mayMove: boolean;
  /** The organization workspace the page rendered for (stale-screen check). */
  workspaceId: string | null;
}) {
  const t = useTranslations("projects.square");
  const tSim = useTranslations("workforcePlanning.moveSim");
  const locale = useLocale();
  const uid = useId();
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ text: string; ok: boolean } | null>(null);
  const board = useRef<HTMLElement | null>(null);

  const dragged = dragKey ? columns.flatMap((c) => c.cards).find((c) => c.key === dragKey) ?? null : null;
  const accepts = (projectId: string) =>
    dragged !== null && squareMoveRefusal(dragged, projectId, columns, mayMove) === null;

  function open(card: SquareCard, to: SquareColumn) {
    if (busy) return;
    setMenuKey(null);
    setOutcome(null);
    setPending({ card, to });
  }

  /** Close the what-if and give focus back to the card's Move button. */
  function close(cardKey: string) {
    setBusy(false);
    setPending(null);
    requestAnimationFrame(() => {
      const root = board.current;
      if (!root) return;
      const keyed = root.querySelectorAll<HTMLElement>("[data-move-key]");
      let back: HTMLElement | null = null;
      for (let i = 0; i < keyed.length && !back; i++) if (keyed[i]!.dataset.moveKey === cardKey) back = keyed[i]!;
      (back ?? root.querySelector<HTMLElement>("h2"))?.focus();
    });
  }

  function drop(e: DragEvent, column: SquareColumn) {
    e.preventDefault();
    setOverId(null);
    const card = dragged;
    setDragKey(null);
    if (card && accepts(column.projectId)) open(card, column);
  }

  if (columns.length === 0) return null;

  return (
    <section
      ref={board}
      aria-labelledby={`${uid}-title`}
      className="flex flex-col gap-3"
      data-testid="project-square"
    >
      <h2
        id={`${uid}-title`}
        tabIndex={-1}
        className="font-display text-base font-semibold text-text-primary outline-none"
      >
        {t("title")}
      </h2>
      <p role="status" className="text-sm empty:hidden" data-testid="project-square-outcome">
        {outcome ? <span className={outcome.ok ? "text-state-success" : "text-state-danger"}>{outcome.text}</span> : null}
      </p>
      <ol className="flex flex-col gap-3 md:flex-row md:overflow-x-auto md:pb-2" data-testid="project-square-columns">
        {columns.map((column) => (
          <li
            key={column.projectId}
            className={cn(
              "flex min-w-0 flex-col gap-2 rounded-lg border bg-ink-800/40 p-3 transition-colors md:shrink-0",
              pending?.to.projectId === column.projectId ? "md:w-[40rem]" : "md:w-72",
              (overId === column.projectId && accepts(column.projectId)) || pending?.to.projectId === column.projectId
                ? "border-brand-blue bg-brand-blue/10"
                : "border-ink-600",
            )}
            data-testid="project-square-column"
            data-project-id={column.projectId}
            onDragOver={(e) => {
              if (!accepts(column.projectId)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              setOverId(column.projectId);
            }}
            onDragLeave={() => setOverId((id) => (id === column.projectId ? null : id))}
            onDrop={(e) => drop(e, column)}
          >
            <h3 className="flex items-baseline justify-between gap-2">
              <Link
                href={keepWorkspaceParam(`/${locale}/dashboard/projects/${column.projectId}`, workspaceId)}
                draggable={false}
                className={cn("min-w-0 text-sm font-semibold text-text-primary", OPEN_LINK)}
                data-testid="project-square-open"
              >
                {column.title}
              </Link>
              {column.headcount === null ? null : (
                <span className="shrink-0 text-meta tabular-nums text-text-muted" data-testid="project-square-headcount">
                  {column.headcount} {tSim("peopleUnit", { count: column.headcount })}
                </span>
              )}
            </h3>
            <ul className="flex flex-col gap-2">
              {column.cards.map((card) => (
                <SquareCardView workspaceId={workspaceId}
                  key={card.key}
                  card={card}
                  targets={squareMoveTargets(card, columns, mayMove)}
                  menuOpen={menuKey === card.key}
                  dragging={dragKey === card.key}
                  onMenu={(on) => setMenuKey(on ? card.key : null)}
                  onDragStart={() => setDragKey(card.key)}
                  onDragEnd={() => {
                    setDragKey(null);
                    setOverId(null);
                  }}
                  onPick={(to) => open(card, to)}
                />
              ))}
            </ul>
            {pending && pending.to.projectId === column.projectId ? (
              <MovePanel
                key={`${pending.card.key}>${pending.to.projectId}`}
                pending={pending}
                workspaceId={workspaceId}
                busy={busy}
                onBusy={setBusy}
                onClose={() => close(pending.card.key)}
                onDone={(text, ok) => {
                  setOutcome({ text, ok });
                  close(pending.card.key);
                }}
              />
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

function SquareCardView({
  workspaceId,
  card,
  targets,
  menuOpen,
  dragging,
  onMenu,
  onDragStart,
  onDragEnd,
  onPick,
}: {
  workspaceId: string | null;
  card: SquareCard;
  targets: readonly SquareColumn[];
  menuOpen: boolean;
  dragging: boolean;
  onMenu: (open: boolean) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onPick: (to: SquareColumn) => void;
}) {
  const tSim = useTranslations("workforcePlanning.moveSim");
  const uid = useId();
  const button = useRef<HTMLButtonElement | null>(null);
  const locale = useLocale();
  const movable = targets.length > 0;
  const name = cardName(card, tSim("teamUnnamed"));
  // A person opens their page; a team opens who is in it on this project.
  const cardHref =
    card.kind === "team"
      ? keepWorkspaceParam(`/${locale}/dashboard/projects/${card.projectId}#stadium-teams`, workspaceId)
      : card.workerId
        ? `/${locale}/dashboard/people/${card.workerId}`
        : null;

  return (
    <li
      draggable={movable}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", card.key);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onKeyDown={(e) => {
        // Escape closes the Move menu from its button or from any target in it.
        if (e.key !== "Escape" || !menuOpen) return;
        e.stopPropagation();
        onMenu(false);
        button.current?.focus();
      }}
      className={cn(
        "flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-900/60 p-2",
        movable && "cursor-grab active:cursor-grabbing",
        dragging && "opacity-50",
      )}
      data-testid="project-square-card"
      data-card-kind={card.kind}
      data-team-id={card.kind === "team" ? card.teamId : undefined}
      data-assignment-id={card.kind === "team" ? card.assignmentId : undefined}
    >
      <div className="flex items-center gap-3">
        {card.kind === "person" ? (
          <PersonPortrait name={card.name} avatarUrl={card.avatarUrl} initials={playerInitials(card.name)} width="36px" />
        ) : (
          <TeamPortraits team={card} />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          {cardHref ? (
            <Link
              href={cardHref}
              draggable={false}
              className={cn("w-fit text-sm font-medium text-text-primary", OPEN_LINK)}
              data-testid="project-square-card-open"
            >
              {name}
            </Link>
          ) : (
            <span className="break-words text-sm font-medium text-text-primary">{name}</span>
          )}
          {card.kind === "team" ? (
            <span className="text-meta text-text-muted">
              {card.members.length} {tSim("peopleUnit", { count: card.members.length })}
            </span>
          ) : null}
        </div>
        {movable ? (
          <Button
            ref={button}
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 min-w-11 shrink-0"
            data-move-key={card.key}
            aria-label={tSim("moveNamed", { name })}
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? `${uid}-menu` : undefined}
            onClick={() => onMenu(!menuOpen)}
            data-testid="project-square-move"
          >
            <ArrowRightLeft className="h-4 w-4" aria-hidden />
          </Button>
        ) : null}
      </div>
      {movable && menuOpen ? (
        <ul
          id={`${uid}-menu`}
          className="flex flex-col gap-1"
          data-testid="project-square-menu"
        >
          {targets.map((to) => (
            <li key={to.projectId}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center rounded-md border border-ink-600 px-3 text-left text-sm text-text-primary hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
                onClick={() => onPick(to)}
                data-testid="project-square-target"
                data-project-id={to.projectId}
              >
                {to.title}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** A team's face: up to three members' portraits, overlapped. */
function TeamPortraits({ team }: { team: SquareTeamCard }) {
  const shown = team.members.slice(0, 3);
  if (shown.length === 0) {
    const n = team.name ?? "";
    return <PersonPortrait name={n} avatarUrl={null} initials={playerInitials(n)} width="36px" />;
  }
  return (
    <span className="flex shrink-0 -space-x-3" aria-hidden>
      {shown.map((m) => (
        <PersonPortrait
          key={m.profileId}
          name={m.name ?? ""}
          avatarUrl={m.avatarUrl}
          initials={playerInitials(m.name ?? "")}
          width="28px"
        />
      ))}
    </span>
  );
}

/**
 * The what-if, inline in the target column: focus moves in on open, Escape or
 * Cancel closes it (focus back on the card), Move is the only write.
 */
function MovePanel({
  pending,
  workspaceId,
  busy,
  onBusy: setBusy,
  onClose,
  onDone,
}: {
  pending: Pending;
  workspaceId: string | null;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
  onDone: (text: string, ok: boolean) => void;
}) {
  const t = useTranslations("projects.square");
  const tSim = useTranslations("workforcePlanning.moveSim");
  const tChat = useTranslations("conversation.chat");
  const tOffer = useTranslations("teamDemandOffer.received");
  const locale = useLocale();
  const router = useRouter();
  const uid = useId();
  const panel = useRef<HTMLDivElement | null>(null);
  const [read, setRead] = useState<Read>({ kind: "loading" });
  const [refusal, setRefusal] = useState<string | null>(null);
  // One team move request per what-if: Move pressed again (after a lost
  // answer) is a replay, which the database answers without a second write.
  const [requestId] = useState(() => crypto.randomUUID());
  // The team move is not in the database yet: Move stays off.
  const [teamMoveOff, setTeamMoveOff] = useState(false);
  const { card, to } = pending;
  const name = cardName(card, tSim("teamUnnamed"));
  const expectedWorkspaceId = workspaceId;

  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    el.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    el.focus({ preventScroll: true });
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Escape" || busy) return;
    e.stopPropagation();
    onClose();
  }

  useEffect(() => {
    let live = true;
    const settle = (r: Read) => live && setRead(r);
    const noticeOf = (kind: string): Read => ({
      kind: "notice",
      notice: kind === "stale-context" ? "stale" : kind === "not-found" ? "changed" : "unavailable",
    });
    (async () => {
      let ids: string[];
      if (card.kind === "person") {
        ids = [card.workerProfileId];
      } else {
        // The team's members as the source lists them now (the read the
        // simulation selects a team by).
        const people = await loadGroupMovePeople({ fromProjectId: card.projectId, expectedWorkspaceId });
        if (people.kind !== "ok") return settle(noticeOf(people.kind));
        ids = [...new Set(people.teams.find((x) => x.teamId === card.teamId)?.memberIds ?? [])];
        if (ids.length === 0 || ids.length > GROUP_MOVE_PEOPLE_LIMIT) return settle(noticeOf("not-found"));
        // The board's people and this read's people are the same SET, or the
        // team changed since the board was drawn.
        if (!sameProfileSet(ids, card.members.map((m) => m.profileId))) return settle(noticeOf("not-found"));
      }
      const r = await loadProjectGroupMoveWhatIf({
        workerProfileIds: ids,
        fromProjectId: card.projectId,
        toProjectId: to.projectId,
        // A team move ends this one row: who another team or row keeps stays.
        teamAssignmentId: card.kind === "team" ? card.assignmentId : null,
        expectedWorkspaceId,
      });
      settle(r.kind === "ok" ? { kind: "ok", whatIf: r.whatIf, memberIds: ids } : noticeOf(r.kind));
    })().catch(() => settle({ kind: "notice", notice: "unavailable" }));
    return () => {
      live = false;
    };
  }, [card, to, expectedWorkspaceId]);

  const whatIf = read.kind === "ok" ? read.whatIf : null;
  const confirmable =
    whatIf !== null &&
    ((card.kind === "team" && !teamMoveOff) || (whatIf.people.length === 1 && confirmedMoveApplies(whatIf.people[0]!)));

  async function confirm() {
    if (!whatIf || read.kind !== "ok") return;
    setBusy(true);
    setRefusal(null);
    const words = { name, from: whatIf.from.title, to: whatIf.to.title };
    try {
      if (card.kind === "person") {
        const input = { workerProfileId: card.workerProfileId, fromProjectId: card.projectId, toProjectId: to.projectId };
        const refuse = (code?: string) => {
          setBusy(false);
          setRefusal(
            code === "via_team_only"
              ? tChat("moveViaTeamOnlyNow")
              : code === "stale_context"
                ? tChat("staleContext")
                : tSim("moveFailed", { name }),
          );
        };
        const prep = await prepareConfirmationAction("company.move-worker", input);
        if (!prep.ok) return refuse(prep.code);
        const res = await dispatchWorkerAction("company.move-worker", input, {
          locale,
          confirmationToken: prep.token,
          expectedWorkspaceId: workspaceId ?? undefined,
        });
        if (!res.ok) return refuse(res.code);
        const ended = (res.data as { ended?: boolean } | undefined)?.ended === true;
        router.refresh();
        return onDone(tSim(ended ? "moved" : "movedPartial", words), ended);
      }
      const res = await moveTeamAssignmentAction({
        fromAssignmentId: card.assignmentId,
        toProjectId: to.projectId,
        requestId,
        expectedMemberIds: read.memberIds,
        expectedWorkspaceId: expectedWorkspaceId ?? "",
      });
      const outcome = squareTeamMoveOutcome(res);
      // The workspace changed in another tab: this preview belongs to the
      // other one; nothing was sent.
      if (outcome === "stale") {
        setBusy(false);
        return setRead({ kind: "notice", notice: "stale" });
      }
      if (outcome !== "unavailable") router.refresh();
      if (outcome === "moved") return onDone(tSim("moved", words), true);
      setBusy(false);
      if (outcome === "unavailable") {
        setTeamMoveOff(true);
        return setRefusal(tOffer("notAvailable"));
      }
      // No answer: the board reads again, Move sends the same request.
      if (outcome === "unknown") return setRefusal(tSim("notice.unavailable"));
      // The team or its people changed since this preview: this preview is
      // closed (Move off); dragging again reads a fresh one.
      if (outcome === "changed") return setRead({ kind: "notice", notice: "changed" });
      return setRefusal(tSim("moveFailed", { name }));
    } catch {
      setBusy(false);
      if (card.kind === "team") {
        // The answer was lost, not the move: never "could not move".
        router.refresh();
        return setRefusal(tSim("notice.unavailable"));
      }
      setRefusal(tSim("moveFailed", { name }));
    }
  }

  return (
    <div
      ref={panel}
      role="region"
      aria-labelledby={`${uid}-move`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-3 border-t border-brand-blue/40 pt-3 outline-none"
      data-testid="project-square-what-if"
    >
      <h4 id={`${uid}-move`} className="break-words text-sm font-semibold text-text-primary">
        {t("moveTitle", { name, project: to.title })}
      </h4>
      <div role="status" aria-live="polite" className="text-sm empty:hidden">
        {read.kind === "loading" ? <p className="text-text-muted">{tSim("loading")}</p> : null}
        {read.kind === "notice" ? (
          <p className="text-state-danger" data-testid="project-square-notice">
            {read.notice === "stale" ? tChat("staleContext") : tSim(`notice.${read.notice}`)}
          </p>
        ) : null}
        {refusal ? (
          <p className="text-state-danger" data-testid="project-square-refusal">
            {refusal}
          </p>
        ) : null}
      </div>
      {whatIf ? <MoveScenario whatIf={whatIf} workspaceId={workspaceId} /> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" className="min-h-11" disabled={busy} onClick={onClose}>
          {tSim("cancel")}
        </Button>
        <Button
          type="button"
          size="sm"
          className="min-h-11"
          loading={busy}
          disabled={!confirmable || busy}
          onClick={() => void confirm()}
          data-testid="project-square-confirm"
        >
          {tSim("move")}
        </Button>
      </div>
    </div>
  );
}
