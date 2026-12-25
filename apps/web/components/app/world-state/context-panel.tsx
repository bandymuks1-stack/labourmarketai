"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, ChevronUp, Info, Maximize2, Minimize2, X } from "lucide-react";

import { ExternalApplyConfirm } from "@/components/app/external-vacancy-confirm";
import { VacancyInterestButton } from "@/components/app/vacancy-interest-button";
import { WorkerInterestButton } from "@/components/app/worker-interest-button";
import { WorkerInvitations } from "@/components/app/worker-invitations";
import { iconControl } from "@/components/app/conversation/chat/icon-scale";
import {
  loadEntityContext,
  loadWorkContext,
} from "@/lib/world-state/context-actions";
import type {
  ContextFact,
  ContextRecommendation,
  EntityContextView,
} from "@/lib/world-state/entity-context";
import type { WorkContextView } from "@/lib/world-state/work-context-server";
import { entityKey, type EntityRef } from "@/lib/world-state/world-state";
import { isMappedEntityType } from "@/lib/world-state/workspace-map-model";
import {
  canRenderInline,
  getResult,
  type ResultContext,
  type ResultKind,
} from "@/lib/conversation/result-registry";
import {
  ResultBody,
  type ResultNavigation,
} from "@/components/app/workspace/result-body";
import { useWorldState } from "./world-state-provider";
import { WorkspaceMap } from "./workspace-map";
import { ContextHistorySpine } from "./context-history-spine";

/**
 * THE CONTEXT PANEL (W3) — the third part of the one workspace.
 *
 * Owner lock, `WORLD_STATE_UX_ARCHITECTURE_V1`:
 *   "Paspaudus objektą NEATIDAROMAS NAUJAS PUSLAPIS. NEVYKSTA NAVIGACIJA.
 *    Atidaroma Context Panel."
 *
 * WHAT IT IS. A persistent region of the workspace that always answers one
 * question: what is in front of me right now? With nothing selected that is the
 * person's real work context (today's commitments, conflicts, overdue tasks,
 * the next deadline). With an entity selected it is that entity — its facts,
 * requirements, history, related objects, the deterministic next steps, and the
 * real actions available on it.
 *
 * WHAT IT IS NOT.
 *  - NOT a home for persistent information (worker mobile IA 2026-09-13 §3,
 *    owner direction: "persistent information needs a stable destination;
 *    overlays are temporary only"). Today's work, open items, the growth
 *    line and the opportunity line live on ŠIANDIEN (`/dashboard`, the
 *    worker's page); the panel shows ONE entity or ONE result readback and
 *    closes back to the page it came from. It never duplicates what the
 *    page carries as a card of its own, and its chrome title follows the
 *    result's own state (see `discoveryOnly` below).
 *  - NOT a dialog. It is never modal, never traps focus, never covers the
 *    conversation and never blocks the page. It is a complementary landmark,
 *    and the guard forbids the modal roles outright: a modal would make the
 *    workspace two places at once.
 *  - NOT navigation. Nothing in this component links, routes or pushes. Opening
 *    a related entity is another `open_object` on the SAME state.
 *  - NOT a second implementation of anything. Every action it offers is an
 *    existing canonical control: the interest button is the marketplace's own
 *    one-write-path component, the invitation control is the worker
 *    invitations' own one-write-path component (W3 row 6 — REUSED unchanged,
 *    not ported), a public advertisement's two controls are the ones it has
 *    everywhere else ("I want this job" and the original advertisement behind
 *    one confirm), and every other action is dispatched into the
 *    conversation's existing chip handler.
 *
 * HONESTY. It renders what the server sent and computes nothing. An unknown
 * fact says "not stated" in muted type; an unavailable capability says why; an
 * empty work context says the window is quiet. It never fills space.
 */
export function ContextPanel({
  locale,
  onChip,
  className = "",
  result = null,
  resultContext = "personal",
  resultNavigation,
  wide = false,
  full = false,
  chipsPostedAt = null,
  briefChipsPostedAt = null,
  onCloseResult,
  onOpenFull,
  onExpand,
  onCollapse,
}: {
  /** The active locale — passed to the canonical interest control unchanged. */
  locale: string;
  /** Dispatch into the conversation's EXISTING chip handler. The panel owns no
   *  action of its own — a recommendation acts by asking the chat to do the
   *  thing it already does. */
  onChip: (chipId: string) => void;
  className?: string;
  /**
   * THE RESULT (unified premium product v1). The panel's third thing to show:
   * the answer to "show me my card / my calendar / my journal".
   *
   * It arrives as a PROP rather than out of World State because the result
   * lives in the `?result=` query string — the operator-action alphabet in
   * `lib/product-gate/world-state.ts` is an owner lock and this work does not
   * edit it. Keeping the URL out here also keeps this component free of the
   * routing its own guard forbids.
   *
   * A result takes precedence over the work context but NEVER over a selected
   * entity: if the person has focused an object, that focus is what the panel
   * is for, and stealing it would break the one-subject rule.
   */
  result?: ResultKind | null;
  resultContext?: ResultContext;
  /** Depth within the result (Goal 3). Passed straight through — the panel
   *  reads none of it, which is what keeps it free of domain knowledge. */
  resultNavigation?: ResultNavigation;
  /**
   * WIDER, NOT ANOTHER PANEL.
   *
   * 22rem is right for a map and a handful of facts and wrong for rows the
   * person has to compare — the market drill-down puts an organization, a
   * place, roles, headcount, timing and a reason on one line. Rather than open
   * a second surface (which would end the one-workspace rule), the SAME panel
   * takes more of the desktop column when the result asks for it. Below `lg`
   * nothing changes: the sheet is already full width.
   */
  wide?: boolean;
  /**
   * THE THIRD WIDTH — FULL, and still the SAME panel (owner P0/P1 §17,
   * 2026-09-23: "Open full screen may expand a contextual result when more
   * space is useful. It must not be an escape hatch into a second legacy
   * application").
   *
   * `wide` gives a comparison result more of the desktop column; `full` gives
   * a result the whole workspace — on a phone the sheet takes the whole
   * screen, on a desktop the panel takes the row while the conversation beside
   * it steps aside (it stays MOUNTED: nothing is lost, nothing navigates).
   * Honoured only for a result that renders inline — expanding a fallback
   * would be a bigger empty shell, and a fallback's honest way on is its
   * named station door.
   */
  full?: boolean;
  /** When the thread last posted a question with chips (see the chat). On a
   *  phone the sheet yields to it when it still shows the same thing. */
  chipsPostedAt?: number | null;
  /** When the OPENING BRIEF posted its chips. It closes only a sheet nobody
   *  asked for (an auto-opened invitation), never a requested result or
   *  selection. */
  briefChipsPostedAt?: number | null;
  onCloseResult?: () => void;
  /** A NAMED STATION DOOR — the result's own button to its station
   *  (`/dashboard/profile`, `/dashboard/planning`, …), labelled with the
   *  station's name. It navigates; the generic "full screen" does not. */
  onOpenFull?: (route: string) => void;
  /** Expand the showing result in place — the workspace layer writes the
   *  `?full=` state. The panel itself still never routes. */
  onExpand?: () => void;
  /** Back from the expanded state to the side-by-side workspace. */
  onCollapse?: () => void;
}) {
  const t = useTranslations("workspace.panel");
  const tr = useTranslations("conversation.results");
  const { state, closeEntity, openEntity } = useWorldState();
  const panel = state.contextPanel;
  /** Entity focus wins — see the `result` prop note. A result without its
   *  navigation is not a result the panel can render, so it never claims the
   *  surface: the work context keeps it. */
  const showsResult =
    result !== null && resultNavigation !== undefined && panel.mode !== "entity";
  const resultDescriptor = showsResult ? getResult(result) : undefined;
  /** Only a result with a REAL inline renderer can be expanded: the same
   *  registry rule that decides whether it renders here at all. Generic —
   *  no result kind is named in this component. */
  const canExpand =
    showsResult &&
    result !== null &&
    canRenderInline(result, resultContext) &&
    onExpand !== undefined;
  const isFull = canExpand && full;
  /**
   * AN OBJECT OPENED FROM AN EXPANDED RESULT KEEPS THE EXPANDED ROOM. The
   * conversation docks on the expanded state alone (the chat reads it from the
   * address, not from World State), so dropping back to the narrow column when
   * a row of the expanded result opens its object left an empty band between
   * the two. The object takes the room the result had; closing it returns to
   * that same expanded result.
   */
  const entityOverFull = full && panel.mode === "entity";

  /** Starts TRUE: a read is always pending on mount, so the first paint says
   *  "reading" instead of showing an empty body for one frame. An empty shell
   *  reads as "there is nothing", which is a claim the panel has not earned
   *  yet. */
  const [loading, setLoading] = useState(true);
  const [entity, setEntity] = useState<EntityContextView | null>(null);
  const [work, setWork] = useState<WorkContextView | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  /** Small screens open the panel on demand; from `lg` it is always open.
   *  A result the person asked for (`?result=`, `?full=`) is open FROM THE
   *  FIRST RENDER, not one effect later: in between, the chevron said
   *  "collapsed", and a tap in that window toggled the sheet the effect had
   *  just opened back shut (production P-15, 375 px: the result rendered
   *  inside a closed sheet). The opening effect below stays for a result that
   *  arrives later. */
  const [expanded, setExpanded] = useState(() => showsResult || isFull);
  const wideScreen = useWideScreen();
  /** The map is asked for by a SELECTION (see the body note) of a type the map
   *  can place (`MAPPED_ENTITY_TYPES` — a selection it cannot show would leave
   *  the person's other pins reading as its location), and is only mounted
   *  where it can be seen: the static column from `lg`, or the open sheet
   *  below it. */
  const mapAsked =
    panel.mode === "entity" && isMappedEntityType(panel.ref.type) && (expanded || wideScreen);

  // One request wins: a fast second selection must never be overwritten by the
  // slower first response.
  const requestRef = useRef(0);
  const selectionKey = panel.mode === "entity" ? entityKey(panel.ref) : "work_context";
  /** A confirmed write moved World State's `revision`: the same selection is
   *  read again, with what is on screen kept until the new read answers. */
  const revision = state.revision;
  const shownKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const token = ++requestRef.current;
    let cancelled = false;
    const reread = shownKeyRef.current === selectionKey;
    shownKeyRef.current = selectionKey;
    if (!reread) {
      setLoading(true);
      setUnavailable(null);
    }

    const request =
      panel.mode === "entity"
        ? loadEntityContext(panel.ref).then((res) => {
            if (cancelled || token !== requestRef.current) return;
            setWork(null);
            if (res.kind === "context") {
              setEntity(res.view);
              setUnavailable(null);
            } else {
              setEntity(null);
              setUnavailable(res.reason);
            }
          })
        : resultContext !== "personal"
          ? // The personal work context is not read in an organization
            // workspace (see `orgRestingHome` below).
            Promise.resolve().then(() => {
              if (cancelled || token !== requestRef.current) return;
              setEntity(null);
              setWork(null);
            })
          : loadWorkContext().then((res) => {
            if (cancelled || token !== requestRef.current) return;
            setEntity(null);
            if (res.kind === "context") {
              setWork(res.view);
              setUnavailable(null);
            } else {
              setWork(null);
              setUnavailable(res.reason);
            }
          });

    request
      .catch(() => {
        if (cancelled || token !== requestRef.current) return;
        // A failed read is stated, never silently rendered as emptiness.
        setEntity(null);
        setWork(null);
        setUnavailable(t("unavailableGeneric"));
      })
      .finally(() => {
        if (!cancelled && token === requestRef.current) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // `selectionKey` is the identity of what must be shown, `revision` says
    // the world changed under it; `t` is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionKey, revision]);

  // Selecting something is what makes the panel worth looking at on a phone,
  // so a new selection opens it. Closing it again is the person's choice.
  useEffect(() => {
    // A result is as much a reason to open the sheet as a selection is: the
    // person asked to SEE something, so on a phone it must actually appear.
    if (panel.mode === "entity" || showsResult) setExpanded(true);
  }, [selectionKey, panel.mode, showsResult, result]);

  // An expanded result is the whole screen on a phone — a sheet that could
  // sit collapsed while "full" would be neither.
  useEffect(() => {
    if (isFull) setExpanded(true);
  }, [isFull]);

  // W3 row 6 — a pending invitation opens the sheet too. The spine's bell
  // points at this workspace to clear that signal; on a phone the panel starts
  // collapsed, so leaving it shut would make the thing somebody is waiting on
  // unreachable from the notification that announced it.
  //
  // ORDER-INDEPENDENT (review P2 on #1856): a question the thread has already
  // asked wins, whichever arrives first. The yield below fires only on a NEW
  // chips stamp, so if the opening brief's chips landed BEFORE this read, an
  // open here would cover them with nothing left to close it. Once chips are
  // on screen the invitation waits in the collapsed sheet (its header and
  // the bell still announce it); before any chips it opens as it always did.
  useEffect(() => {
    if (work?.invitations && !chipsPostedAt && !briefChipsPostedAt) setExpanded(true);
  }, [work, chipsPostedAt, briefChipsPostedAt]);

  // THE BRIEF YIELDS ONLY A SHEET NOBODY ASKED FOR (QA 2026-10-16). The
  // opening brief's chips still win over an auto-opened invitation sheet
  // (§20, either arrival order). A result or a selection, though, is on screen
  // because the person asked for it — the account menu's "player card", a
  // project link — and the brief used to shut it on arrival, so on a phone the
  // requested result never appeared. Answers posted later still yield through
  // the same-key rule below.
  useEffect(() => {
    if (briefChipsPostedAt && !showsResult && panel.mode !== "entity") setExpanded(false);
    // Only a NEW brief stamp decides this; a later change of what the panel
    // shows is handled by the opening rule above, not re-collapsed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [briefChipsPostedAt]);

  // Prod walk 2026-09-04 (phone): after "Priskirti darbuotoją" the question
  // "Kas turėtų jame dirbti?" and its chips landed in the thread UNDER the
  // open sheet. When the thread asks something while the sheet still shows
  // the SAME selection/result it already showed, the sheet yields so the
  // person can answer; a NEW selection or result still opens it (the effect
  // above). Desktop ignores `expanded` altogether.
  const yieldKeyRef = useRef<string>(`${result ?? ""}|${selectionKey}`);
  useEffect(() => {
    const key = `${result ?? ""}|${selectionKey}`;
    if (chipsPostedAt && yieldKeyRef.current === key) setExpanded(false);
    yieldKeyRef.current = key;
  }, [chipsPostedAt, result, selectionKey]);

  // THE CHROME TITLE FOLLOWS THE RESULT'S OWN STATE (#1689, defect H; IA
  // 2026-09-13 §4). A result that renders nothing the engine assessed as a
  // fit marks its rows `data-discovery-only="true"`; the panel observes
  // that declaration in its own body and heads itself with the registry's
  // discovery title instead of the resting one — never "jobs that fit you"
  // over unassessed rows. Observed, not passed: the panel keeps knowing
  // nothing about any result's domain (it reads a generic attribute, and the
  // registry names the alternative title).
  const bodyRef = useRef<HTMLDivElement>(null);
  const [discoveryOnly, setDiscoveryOnly] = useState(false);
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || !showsResult) {
      setDiscoveryOnly(false);
      return;
    }
    const read = () =>
      setDiscoveryOnly(body.querySelector('[data-discovery-only="true"]') !== null);
    read();
    const observer = new MutationObserver(read);
    observer.observe(body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-discovery-only"],
    });
    return () => observer.disconnect();
  }, [showsResult, result]);

  const resultTitleKey = resultDescriptor
    ? discoveryOnly && resultDescriptor.discoveryTitleKey
      ? resultDescriptor.discoveryTitleKey
      : resultDescriptor.titleKey
    : null;
  const title =
    panel.mode === "entity"
      ? // "Reading…" only while a read is in flight: a selection that came
        // back unavailable (an ad closed before the tap) is headed by the
        // panel's own name, and the body says why.
        (entity?.title ?? (loading ? t("loading") : t("regionLabel")))
      : resultTitleKey
        ? // The key is the absolute path; this hook is scoped to the
          // `conversation.results` namespace, so trim the prefix.
          tr(resultTitleKey.replace("conversation.results.", ""))
        : t("workTitle");

  // A QUIET HOME TAKES NO ROOM (owner production walk 2026-09-28: an empty
  // "Tavo darbas dabar" column consumed a third of the home screen). With
  // nothing selected, no result open, and a work context holding no fact, no
  // recommendation and no invitation, the panel has nothing to say — so it is
  // not drawn, and the conversation takes the width. While the first read is
  // in flight it is not drawn either (it appears only WITH content, never as
  // an empty frame first). A failed read is still stated (`unavailable`).
  // COMPANY CONTEXT SHOWS NO PERSONAL WORK COLUMN (owner order 2026-10-01).
  // The resting work context is the PERSON'S own records ("Tavo darbas
  // dabar — what YOUR OWN entries say") and the person's own invitations.
  // Walked as a company owner it sat beside the company conversation and
  // named a personal deadline. In an organization workspace the resting
  // panel is not drawn at all; an entity or a result still opens it.
  const orgRestingHome =
    resultContext !== "personal" && panel.mode !== "entity" && !showsResult;
  const quietHome =
    orgRestingHome ||
    (panel.mode !== "entity" &&
      !showsResult &&
      unavailable === null &&
      (work === null
      ? loading
      : work.facts.length === 0 &&
        work.recommendations.length === 0 &&
        work.invitations === null));
  if (quietHome) return null;

  return (
    <aside
      // A complementary landmark, NOT a dialog: the conversation stays fully
      // usable while this is open, which is the whole point of the workspace.
      // On phones the EXPANDED panel rides up as a NON-MODAL bottom sheet
      // (W3 mobile): fixed over the lower screen, no backdrop, no focus trap
      // — the chevron and the close button remain the honest ways out. From
      // `lg` the sheet classes are inert and the panel is the static column.
      aria-label={t("regionLabel")}
      data-testid="context-panel"
      data-panel-mode={panel.mode}
      data-panel-width={isFull || entityOverFull ? "full" : wide ? "wide" : "narrow"}
      className={`flex flex-none flex-col ${
        expanded
          ? isFull || entityOverFull
            ? // FULL on a phone: the whole screen, still the same panel — its
              // close and collapse controls stay in its own header.
              "fixed inset-0 z-50 bg-ink-900 pb-[env(safe-area-inset-bottom)]"
            : // z-50 + later-in-DOM: the sheet must paint OVER the `relative z-50`
              // composer (and the z-40 feedback FAB), not under them.
              "fixed inset-x-0 bottom-0 z-50 max-h-[78dvh] rounded-t-2xl border border-b-0 border-ink-500 bg-ink-900 pb-[env(safe-area-inset-bottom)] shadow-2xl"
          : "border-t border-ink-600 bg-ink-900/60"
      } lg:static lg:z-auto lg:h-full lg:max-h-none lg:rounded-none lg:border-0 lg:border-l lg:border-t-0 lg:border-ink-600 lg:bg-ink-900/60 lg:shadow-none ${
        // FULL on a desktop: the panel takes the row; the conversation beside
        // it docks to a narrow column (the chat decides that half).
        entityOverFull || isFull
          ? "lg:min-w-0 lg:flex-1"
          : `lg:flex-none ${wide ? "lg:w-[30rem] xl:w-[38rem]" : "lg:w-[22rem]"}`
      } ${className}`}
    >
      {/* Sheet grab-handle — a visual affordance only (the chevron is the
          control), hidden on desktop where there is no sheet. */}
      {expanded && !isFull && !entityOverFull ? (
        <span
          aria-hidden
          className="mx-auto mt-2 h-1 w-10 flex-none rounded-full bg-ink-500 lg:hidden"
        />
      ) : null}
      <div className="flex items-center gap-2 px-4 pt-2.5">
        <Info {...iconControl("flex-none text-brand-blue")} aria-hidden />
        {/* The name gets the whole row. The trust badge sits on its own line
            below: squeezing both into 22rem truncated real company names to
            "Dev Con…", and a name the reader cannot finish is not an answer. */}
        <h2
          // Somebody else's words keep their own language tag (an imported
          // advertisement's title); everything else is the page's language.
          lang={panel.mode === "entity" ? (entity?.titleLanguage ?? undefined) : undefined}
          className="min-w-0 flex-1 truncate font-display text-card-title font-semibold text-text-primary"
        >
          {title}
        </h2>
        {/* "OPEN FULL SCREEN" EXPANDS — it never leaves (owner P0/P1 §17).
            The generic promise lives HERE, once, and it keeps it: the same
            result, the same depth, given the whole workspace; the same
            control brings it back beside the conversation. A result's own
            buttons that DO leave for a station name that station
            ("Open profile", "Open calendar"), never "full screen". */}
        {canExpand ? (
          <button
            type="button"
            onClick={isFull ? onCollapse : onExpand}
            data-testid="context-panel-expand"
            data-state={isFull ? "full" : "docked"}
            aria-label={isFull ? tr("collapseFull") : tr("openFull")}
            title={isFull ? tr("collapseFull") : tr("openFull")}
            className="flex size-11 flex-none items-center justify-center rounded-full border border-ink-500 text-text-secondary hover:border-brand-blue hover:text-text-primary"
          >
            {isFull ? (
              <Minimize2 {...iconControl()} aria-hidden />
            ) : (
              <Maximize2 {...iconControl()} aria-hidden />
            )}
          </button>
        ) : null}
        {panel.mode === "entity" || showsResult ? (
          <button
            type="button"
            // Closing a RESULT drops the `?result=` param; the conversation
            // keeps its summary card, so the answer never vanishes without
            // trace. Closing an ENTITY keeps its existing meaning.
            onClick={showsResult ? onCloseResult : closeEntity}
            data-testid="context-panel-close"
            aria-label={t("close")}
            className="flex size-11 flex-none items-center justify-center rounded-full border border-ink-500 text-text-secondary hover:border-brand-blue hover:text-text-primary"
          >
            <X {...iconControl()} aria-hidden />
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-controls="context-panel-body"
          data-testid="context-panel-toggle"
          className="flex size-11 flex-none items-center justify-center rounded-full border border-ink-500 text-text-secondary hover:border-brand-blue hover:text-text-primary lg:hidden"
        >
          {expanded ? <ChevronDown {...iconControl()} aria-hidden /> : <ChevronUp {...iconControl()} aria-hidden />}
          <span className="sr-only">{expanded ? t("collapse") : t("expand")}</span>
        </button>
      </div>

      {entity?.badge ? (
        <p className="px-4 pt-1.5">
          <span
            data-testid="context-panel-badge"
            className="rounded-sm border border-state-success/40 bg-state-success/10 px-1.5 py-0.5 font-mono text-meta uppercase tracking-label text-state-success"
          >
            {entity.badge}
          </span>
        </p>
      ) : null}

      <div
        id="context-panel-body"
        ref={bodyRef}
        data-title-state={discoveryOnly ? "discovery" : undefined}
        className={`mt-2.5 min-h-0 flex-1 overflow-y-auto px-4 pb-4 ${expanded ? (isFull || entityOverFull ? "block" : "block max-h-[45dvh]") : "hidden"} lg:block lg:max-h-none`}
      >
        {/* W6 — THE MAP, inside the one workspace. It subscribes to the SAME
            World State: the selection flies it to the entity's place, and
            clicking a marker opens that entity here. Not a separate screen. */}
        {/* CONTEXTUAL, NOT AMBIENT (owner §20, 2026-09-23: "do not
            automatically display every map"). At depth 0 — the home, nothing
            selected — the panel shows the work context and NO map: a map
            nobody asked about is decoration competing with what matters now.
            It appears when a SELECTION asks "where is this?" (entity mode),
            and a place RESULT (`?result=market`) brings its own. Below `lg`
            it also waits for the sheet to be open, so a phone never boots
            Leaflet and its map read into a body that is `display:none`. */}
        {/* One surface per question. WorkspaceMap and the market result BOTH
            answer "where?", so stacking them puts two maps in a 22rem column
            and makes the panel argue with itself. When a result is showing, the
            result owns the geography. */}
        {/* W3 row 6 — ATTENTION BEFORE GEOGRAPHY. Somebody real is waiting on
            this person, so a pending invitation leads the panel. It sits above
            the map because on a phone the sheet is ~45dvh: behind the map, the
            accept button is a scroll away from the notification that sent the
            person here. Mounted ONCE, and only in work-context mode — entity
            mode has its own subject. */}
        {showsResult ? null : (
          <>
            {work?.invitations ? (
              <WorkerInvitations
                invitations={work.invitations.rows}
                labels={work.invitations.labels}
              />
            ) : null}
            {mapAsked ? (
              <WorkspaceMap
                className={work?.invitations ? "my-4" : "mb-4"}
                // The static column stays beside the conversation's answer;
                // a phone's sheet yields to it, so there a map request opens
                // the World map page.
                takesRequests={wideScreen}
              />
            ) : null}
          </>
        )}
        {showsResult && result && resultNavigation ? (
          <ResultBody
            kind={result}
            context={resultContext}
            navigation={resultNavigation}
            // The panel already knows the locale (it renders localized copy);
            // a result that DISPATCHES an action needs the same value so the
            // canonical server action revalidates the caller's own path.
            locale={locale}
            onOpenFull={onOpenFull ?? (() => {})}
          />
        ) : loading ? (
          <p className="text-basis text-text-muted" data-testid="context-panel-loading">
            {t("loading")}
          </p>
        ) : unavailable ? (
          <p className="text-basis text-text-secondary" data-testid="context-panel-unavailable">
            {unavailable}
          </p>
        ) : entity ? (
          <EntityBody
            view={entity}
            locale={locale}
            onChip={onChip}
            onOpenRelated={openEntity}
            onActionChip={(chipId) => {
              // An action chip hands the work to the conversation's flow (a
              // need's candidates, the person's own card). The object steps
              // aside first, so the result that flow opens is what the panel
              // shows — not hidden under the object that asked for it.
              closeEntity();
              onChip(chipId);
            }}
          />
        ) : work ? (
          <WorkBody view={work} onChip={onChip} />
        ) : null}
      </div>
    </aside>
  );
}

// ── the static-column breakpoint ────────────────────────────────────────────

/** Tailwind's `lg` — where the panel stops being a sheet and becomes the
 *  always-visible right column (the `lg:` classes on the landmark). */
const LG_QUERY = "(min-width: 1024px)";

function subscribeWide(onChange: () => void): () => void {
  // Optional: jsdom (the render guards) has no matchMedia — same shape the
  // thread's reduced-motion read uses.
  const mq = window.matchMedia?.(LG_QUERY);
  if (!mq) return () => {};
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** True from `lg` up. The server snapshot is `false` (phone-first): the only
 *  consequence is that a desktop mounts the map one commit after hydration,
 *  never that a phone mounts it into a hidden body. */
function useWideScreen(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia?.(LG_QUERY).matches ?? false,
    () => false,
  );
}

// ── sections ────────────────────────────────────────────────────────────────

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="mt-4 font-mono text-meta uppercase tracking-label text-text-muted">
      {children}
    </h3>
  );
}

function Facts({ facts }: { facts: readonly ContextFact[] }) {
  return (
    <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-2">
      {facts.map((f) => (
        <div key={f.label} className="min-w-0">
          <dt className="font-mono text-meta uppercase tracking-label text-text-muted">{f.label}</dt>
          {/* An unknown value is muted so a gap can never be mistaken for data. */}
          <dd className={`text-basis ${f.unknown ? "text-text-muted" : "text-text-primary"}`}>
            {f.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Recommendations({
  items,
  onChip,
  actLabel,
}: {
  items: readonly ContextRecommendation[];
  onChip: (chipId: string) => void;
  actLabel: string;
}) {
  return (
    <ul className="mt-1.5 flex flex-col gap-2" data-testid="context-panel-recommendations">
      {items.map((r) => (
        <li key={r.text} className="rounded-card border border-ink-500 bg-ink-800/50 p-3">
          <p className="text-basis text-text-primary">{r.text}</p>
          {/* A stated fact behind the step (3 of 4 skills, a missing document),
              never a sentence about where suggestions come from. */}
          {r.basis ? <p className="mt-1 text-meta text-text-muted">{r.basis}</p> : null}
          {r.chipId ? (
            <button
              type="button"
              onClick={() => onChip(r.chipId as string)}
              data-testid="context-panel-recommendation-action"
              className="mt-2 min-h-11 rounded-full border border-ink-500 px-3.5 text-support font-medium text-text-secondary hover:border-brand-blue hover:text-brand-blue"
            >
              {actLabel}
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function EntityBody({
  view,
  locale,
  onChip,
  onOpenRelated,
  onActionChip,
}: {
  view: EntityContextView;
  locale: string;
  /** Recommendations: the conversation's existing chip handler, unchanged. */
  onChip: (chipId: string) => void;
  /** A related object the resolver can open: another `open_object` on the
   *  SAME World State — never a route. */
  onOpenRelated: (ref: EntityRef) => void;
  /** An action chip: dispatched into the same chip handler, after the panel
   *  lets go of the object (see the caller). */
  onActionChip: (chipId: string) => void;
}) {
  const t = useTranslations("workspace.panel");
  const met = view.requirements.filter((r) => r.met);
  const unmet = view.requirements.filter((r) => !r.met);

  return (
    <div className="flex flex-col">
      {view.description ? (
        <p className="text-basis text-text-secondary" data-testid="context-panel-description">
          {view.description}
        </p>
      ) : null}

      {view.facts.length > 0 && (
        <>
          <SectionTitle>{t("sectionFacts")}</SectionTitle>
          <Facts facts={view.facts} />
        </>
      )}

      {view.requirements.length > 0 && (
        <>
          <SectionTitle>{t("sectionRequirements")}</SectionTitle>
          <div className="mt-1.5 flex flex-wrap gap-1.5" data-testid="context-panel-requirements">
            {met.map((r) => (
              <span
                key={`met-${r.label}`}
                className="rounded-md border border-state-success/30 bg-state-success/10 px-2 py-0.5 text-meta text-state-success"
              >
                ✓ {r.label}
              </span>
            ))}
            {unmet.map((r) => (
              <span
                key={`unmet-${r.label}`}
                className="rounded-md border border-state-amber/30 bg-state-amber/5 px-2 py-0.5 text-meta text-state-amber"
              >
                {t("requirementMissing")} {r.label}
              </span>
            ))}
          </div>
        </>
      )}

      {view.recommendations.length > 0 && (
        <>
          <SectionTitle>{t("sectionRecommendations")}</SectionTitle>
          <Recommendations items={view.recommendations} onChip={onChip} actLabel={t("act")} />
        </>
      )}

      {view.history.length > 0 && (
        <>
          <SectionTitle>{t("sectionHistory")}</SectionTitle>
          <ContextHistorySpine history={view.history} />
        </>
      )}

      {view.related.length > 0 && (
        <>
          <SectionTitle>{t("sectionRelated")}</SectionTitle>
          <ul className="mt-1.5 flex flex-col gap-1" data-testid="context-panel-related">
            {view.related.map((r) => (
              <li key={r.ref ? entityKey(r.ref) : r.label} className="text-basis text-text-secondary">
                {r.ref ? (
                  // Openable only because the resolver attached a reference it
                  // can answer for; the panel does not decide that itself.
                  <button
                    type="button"
                    onClick={() => onOpenRelated(r.ref as EntityRef)}
                    data-testid="context-panel-related-open"
                    className="min-h-11 text-left text-brand-blue underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                  >
                    {r.label}
                  </button>
                ) : (
                  r.label
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {view.actions.length > 0 && (
        <>
          <SectionTitle>{t("sectionActions")}</SectionTitle>
          <div className="mt-1.5 flex flex-col gap-2" data-testid="context-panel-actions">
            {view.actions.map((a) =>
              a.kind === "express_interest" ? (
                <WorkerInterestButton
                  key={`interest-${a.requestId}`}
                  locale={locale}
                  requestId={a.requestId}
                  initialStatus={a.initialStatus}
                  labels={a.labels}
                />
              ) : a.kind === "vacancy_interest" ? (
                // "I want this job" on a public advertisement — the canonical
                // control, with its own consent question and its own one
                // write path. The panel adds nothing to it.
                <VacancyInterestButton
                  key={`vacancy-interest-${a.vacancyId}`}
                  locale={locale}
                  vacancyId={a.vacancyId}
                  initialStatus={a.initialStatus}
                  initialHandoff={a.initialHandoff}
                  labels={a.labels}
                />
              ) : a.kind === "source_advertisement" ? (
                // The publisher's own advertisement, behind one confirm. The
                // address and its anchor live inside the canonical component;
                // the panel itself still holds no link and never routes.
                <ExternalApplyConfirm
                  key="source-advertisement"
                  url={a.url}
                  openLabel={a.openLabel}
                  noticeText={a.noticeText}
                  continueLabel={a.continueLabel}
                  dismissLabel={a.dismissLabel}
                  anchorTestId="context-panel-source-original"
                  variant="row"
                />
              ) : (
                <button
                  key={`chip-${a.chipId}`}
                  type="button"
                  onClick={() => onActionChip(a.chipId)}
                  className="min-h-11 rounded-full border border-ink-500 px-3.5 text-support font-medium text-text-secondary hover:border-brand-blue hover:text-brand-blue"
                >
                  {a.label}
                </button>
              ),
            )}
          </div>
        </>
      )}

      {/* The object's own text at length — an advertisement's body as its
          publisher wrote it. After the actions, so the controls stay within
          reach of a phone sheet above a long text. Rendered as TEXT (third-party
          words: nothing in the string is interpreted as markup), its paragraph
          breaks kept, and marked with its own language (WCAG 3.1.2). */}
      {view.text ? (
        <>
          <SectionTitle>{t("sectionDescription")}</SectionTitle>
          <p
            lang={view.text.language ?? undefined}
            className="mt-1.5 whitespace-pre-line break-words text-basis text-text-secondary"
            data-testid="context-panel-text"
          >
            {view.text.body}
          </p>
        </>
      ) : null}

      {/* Contact is platform-workflow-only. Saying so is part of the contract —
          the panel must never look like it is withholding contact details. */}
      <p
        // `pre-line`: a note made of several stated lines keeps them apart.
        className="mt-4 whitespace-pre-line text-meta text-text-muted"
        data-testid="context-panel-contact-note"
      >
        {view.contactNote}
      </p>
    </div>
  );
}

function WorkBody({
  view,
  onChip,
}: {
  view: WorkContextView;
  onChip: (chipId: string) => void;
}) {
  const t = useTranslations("workspace.panel");
  return (
    <div className="flex flex-col" data-testid="context-panel-work">
      {/* `view.invitations` is rendered ABOVE the map by the panel body, not
          here — see the note there. One mount, one place. */}
      {view.headline ? <p className="text-basis text-text-secondary">{view.headline}</p> : null}
      {view.facts.length > 0 && <Facts facts={view.facts} />}
      {view.recommendations.length > 0 && (
        <>
          <SectionTitle>{t("sectionRecommendations")}</SectionTitle>
          <Recommendations items={view.recommendations} onChip={onChip} actLabel={t("act")} />
        </>
      )}
    </div>
  );
}
