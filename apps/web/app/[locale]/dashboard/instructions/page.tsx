import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/lib/i18n/navigation";

import { getSessionProfile } from "@/lib/auth/session-profile";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { workToolsManagerSide } from "@/lib/company/organization-authority";
import { createClient } from "@/lib/supabase/server";
import type { ViewerText } from "@/lib/communication/translation";
import { resolveViewerTexts } from "@/lib/communication/translation-read";
import { readCommunicationLocale, viewerLocaleFor } from "@/lib/i18n/communication-locale";
import {
  listWorkerInstructions,
  listAttentionInstructions,
  listInstructionRoster,
  listProjectAssignedWorkers,
  mergeInstructionRecipients,
} from "@/lib/instructions/instructions";
import {
  INSTRUCTION_ATTENTION_ANCHOR,
  INSTRUCTION_ATTENTION_HREF,
  INSTRUCTION_RECEIVED_HREF,
  instructionRecordHref,
} from "@/lib/instructions/instruction-destinations";
import { isUuid } from "@/lib/journal/counterparty-review-model";
import { listManagedProjects } from "@/lib/projects/projects";
import { loadOwnProjectAsks } from "@/lib/projects/worker-project-access";
import { loadOwnProjectLedgers } from "@/lib/player-card/requirement-ledger-server";
import { buildRequirementLedgerLabels } from "@/lib/player-card/requirement-ledger-labels";
import type { RequirementLedger } from "@/lib/player-card/requirement-ledger";
import {
  InstructionProjectAsks,
  type InstructionProjectAsksLabels,
} from "@/components/app/instruction-project-asks";
import {
  WorkerInstructionCard,
  type InstructionCardLabels,
} from "@/components/app/worker-instruction-card";
import {
  ManagerInstructionComposer,
  type ComposerLabels,
} from "@/components/app/manager-instruction-composer";
import { PageTitle } from "@/components/app/premium/page-title";
import { HomeRetry } from "@/components/app/home/home-retry";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { pageWorkspaceOf, workspaceLinkGate } from "@/lib/navigation/workspace-link-gate";
import { keepWorkspaceParam } from "@/lib/navigation/workspace-href";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/instructions");


export const dynamic = "force-dynamic";

/** How many instruction projects get a full requirement ledger on one page
 *  load (bounded — the shared person reads are request-cached, so each extra
 *  project costs its own checklist read only). */
const LEDGER_PROJECT_LIMIT = 5;

/**
 * Work instructions (slice work-instructions-v1) — the multilingual instruction
 * channel. Role-aware:
 *   - manager/foreman: "Nurodymas darbuotojui" composer; a manager who also
 *     receives instructions has them one tab away (`?view=received`).
 *   - worker: "Mano nurodymai" — instructions addressed to them, original always
 *     preserved + honest translation state + clarification reply.
 *
 * Reuses the secure, participant-scoped communication tables (0021); no fake
 * translation / delivery / read state.
 */
export default async function InstructionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ view?: string | string[]; instruction?: string | string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // A project's link to the composer names the organization whose people it
  // lists; the person's own instructions name none and pass (their address is
  // personal, lib/instructions/instruction-destinations.ts).
  const linkGate = await workspaceLinkGate("/dashboard/instructions", searchParams);
  if (linkGate) return linkGate;
  const currentOrg = await pageWorkspaceOf(searchParams);
  const { view, instruction } = (await searchParams) ?? {};
  const exact = instruction !== undefined;
  const instructionId = isUuid(instruction) ? instruction.toLowerCase() : null;
  const attention = !exact && view === "attention";
  const focused = exact || attention;
  const received = !exact && view === "received";
  const t = await getTranslations("instructions");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    const target = instructionId ? instructionRecordHref(instructionId) : attention ? INSTRUCTION_ATTENTION_HREF : null;
    redirect(target ? `/${locale}/auth/login?next=${encodeURIComponent(`/${locale}${target}`)}` : `/${locale}/auth/login`);
  }

  // The layout already read this row through the ONE request-cached reader;
  // re-reading it here was one more serial round trip per page view.
  const { profile } = await getSessionProfile();
  // The manager side follows the ACTIVE workspace, not the stored role
  // (`workToolsManagerSide`, the one predicate of the three work-tool pages):
  // a manager who joined by invitation holds no `company` role and used to get
  // the worker view of their own company here.
  const side = workToolsManagerSide(profile?.active_role, await getWorkspaceContext());
  const isManager = side.isManager;

  const Header = focused ? (
    <PageTitle>{attention ? t("attention.title") : t("workerTitle")}</PageTitle>
  ) : isManager && received ? (
    <SentReceivedHeader active="received" currentOrg={currentOrg} />
  ) : (
    <header className="flex flex-col gap-1">
      <PageTitle>{isManager ? t("managerTitle") : t("workerTitle")}</PageTitle>
    </header>
  );

  if (isManager && !focused && !received) {
    // Both composer reads are bound to the organization the manager stands in:
    // a manager of two organizations composes for this one, never the other.
    // Managing never hides what the same person was asked to do: their own
    // instructions get a tab when there are any, or when the read failed
    // (unknown is not none; the tab then says so and offers a retry).
    const [roster, projects, hasReceived] = await Promise.all([
      listInstructionRoster(side),
      listManagedProjects({ organizationId: side.organizationId }),
      listWorkerInstructions({ strict: true }).then(
        (r) => r.kind === "ok" && r.instructions.length > 0,
        () => true,
      ),
    ]);
    // A direct hire is on a project, not on the roster: reachable there only.
    const workers = mergeInstructionRecipients(
      roster,
      await listProjectAssignedWorkers(projects.map((p) => p.id)),
    );
    const labels: ComposerLabels = {
      workerLabel: t("manager.workerLabel"),
      workerPlaceholder: t("manager.workerPlaceholder"),
      bodyLabel: t("manager.bodyLabel"),
      bodyPlaceholder: t("manager.bodyPlaceholder"),
      send: t("manager.send"),
      sending: t("manager.sending"),
      sent: t("manager.sent"),
      notAuthorized: t("manager.notAuthorized"),
      needsMigration: t("needsMigration"),
      errorMsg: t("manager.error"),
      selectWorkerError: t("manager.selectWorkerError"),
      noWorkers: t("manager.noWorkers"),
      projectScopeLabel: t("manager.projectScopeLabel"),
      teamLevelOption: t("manager.teamLevelOption"),
    };
    return (
      <div className="mx-auto flex w-full max-w-content flex-col gap-6">
        {hasReceived ? <SentReceivedHeader active="sent" currentOrg={currentOrg} /> : Header}
        <ManagerInstructionComposer
          workers={workers}
          projects={projects}
          defaultLanguage={locale}
          labels={labels}
        />
      </div>
    );
  }

  // Worker view.
  const listed = await (attention
    ? listAttentionInstructions().then((instructions) => ({ kind: "ok" as const, instructions }))
    : exact
      ? instructionId
        ? listWorkerInstructions({ instructionId, strict: true })
        : Promise.resolve({ kind: "ok" as const, instructions: [] })
      : listWorkerInstructions({ strict: received })
  ).catch(() => ({ kind: "read-failed" as const }));
  if (listed.kind === "read-failed") {
    const retry = await getTranslations("homeRegions");
    return (
      <div className="mx-auto flex w-full max-w-content flex-col gap-4" id={attention ? INSTRUCTION_ATTENTION_ANCHOR : undefined}>
        {Header}
        <div className="flex flex-wrap items-center gap-2" role="status" data-testid="instructions-read-failed">
          <p className="text-sm text-text-secondary">{t("attention.readFailed")}</p>
          <HomeRetry label={retry("retry")} pendingLabel={retry("retrying")} testid="instructions-retry" />
        </div>
      </div>
    );
  }
  // MULTILINGUAL WORK COMMUNICATION: an instruction written in the manager's
  // language is rendered in THIS worker's language through the egress-gated
  // AI runtime; the original stays on the card. Without an owner grant the
  // status stays 'unavailable' and the original shows — honestly.
  // COMM-1: "this worker's language" is the one they chose to READ messages
  // in (profiles.communication_locale), else the page's UI locale as before.
  // NOT awaited, like the thread page: every card is readable in its original
  // at once and its translation follows, so a slow engine never holds the page.
  const read = listed;
  let viewerTexts: Promise<ReadonlyMap<string, ViewerText>> | null = null;
  if (!focused && listed.kind === "ok") {
    const communicationLocale = await readCommunicationLocale(supabase, user.id);
    const viewerLocale = viewerLocaleFor(communicationLocale, locale);
    viewerTexts = resolveViewerTexts(
      listed.instructions.map((i) => ({ id: i.id, body: i.originalText, original_language: i.originalLanguage })),
      viewerLocale,
      user.id,
    ).catch(() => new Map<string, ViewerText>());
  }
  const translationOf = (id: string): Promise<string | null> | undefined =>
    viewerTexts?.then((texts) => {
      const vt = texts.get(id);
      return vt?.kind === "translated" ? vt.text : null;
    });
  // §11/§12 — what each instruction's project still needs from THIS person,
  // the SAME domain read the chat's "mano projektai" renders (visual parity).
  const asks =
    read.kind === "ok"
      ? await loadOwnProjectAsks(read.instructions.map((i) => i.projectId).filter((id): id is string => Boolean(id))).catch(() => new Map())
      : new Map();
  const asksLabels: InstructionProjectAsksLabels = {
    title: t("card.asksTitle"),
    ownReady: t("card.ownReady"),
    ownExpiring: t("card.ownExpiring"),
    ownNone: t("card.ownNone"),
    blocked: t("card.blocked"),
    record: t("card.record"),
    capabilityDemonstrated: t("card.capabilityDemonstrated"),
    capabilitySelfReported: t("card.capabilitySelfReported"),
    capabilityStillRequired: t("card.capabilityStillRequired"),
    capabilityRecognised: t("card.capabilityRecognised"),
  };

  // P3 — the contextual requirement ledger per instruction project (frozen
  // design contract §5): the SAME person, the project as the context. One
  // ledger per distinct project (bounded), rendered where the asks already
  // render; a read that does not answer leaves the asks alone.
  let ledgers = new Map<string, RequirementLedger>();
  if (read.kind === "ok") {
    const threadByProject = new Map<string, string>();
    for (const ins of read.instructions) {
      if (ins.projectId && !threadByProject.has(ins.projectId)) threadByProject.set(ins.projectId, ins.conversationId);
    }
    ledgers = await loadOwnProjectLedgers(
      [...threadByProject.entries()].slice(0, LEDGER_PROJECT_LIMIT).map(([projectId, conversationId]) => ({ projectId, conversationId })),
    ).catch(() => new Map<string, RequirementLedger>());
  }
  // THE ledger copy comes from its one home now that a second context
  // (opportunity) renders the same rows — see requirement-ledger-labels.
  const ledgerLabels = await buildRequirementLedgerLabels();
  const cardLabels: InstructionCardLabels = {
    autoTranslation: t("card.autoTranslation"),
    translationUnavailable: t("card.translationUnavailable"),
    showOriginal: t("card.showOriginal"),
    hideOriginal: t("card.hideOriginal"),
    originalLabel: t("card.originalLabel"),
    originalLanguagePrefix: t("card.originalLanguagePrefix"),
    clarify: t("card.clarify"),
    clarifyBody: t("card.clarifyBody"),
    clarifySent: t("card.clarifySent"),
    clarifySending: t("card.clarifySending"),
    clarifyError: t("card.clarifyError"),
    clarifyViewThread: t("card.clarifyViewThread"),
    safetyNote: t("card.safetyNote"),
  };

  return (
    <div className="mx-auto flex w-full max-w-content scroll-mt-20 flex-col gap-6" id={attention ? INSTRUCTION_ATTENTION_ANCHOR : undefined}>
      {Header}
      {read.kind === "needs-migration" ? (
        <p className="card-border p-4 text-sm text-text-secondary">
          {t("needsMigration")}
        </p>
      ) : read.instructions.length === 0 ? (
        <div className="card-border flex flex-col gap-2 p-4 text-sm text-text-secondary" data-testid="instructions-empty">
          <p>{t(exact ? "attention.recordUnavailable" : attention ? "attention.empty" : "worker.empty")}</p>
          {exact && <Link href={INSTRUCTION_ATTENTION_HREF} className="inline-flex min-h-11 w-fit items-center text-brand-blue hover:underline">
            {t("attention.title")}
          </Link>}
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {read.instructions.map((ins) => (
            <li key={ins.id} id={`instruction-${ins.id}`} className="flex scroll-mt-20 flex-col gap-2">
              <WorkerInstructionCard instruction={ins} translation={translationOf(ins.id)} labels={cardLabels} />
              {focused && <Link href={`/dashboard/communication/${ins.conversationId}`} className="inline-flex min-h-11 w-fit items-center text-sm text-brand-blue hover:underline">
                {t("card.clarifyViewThread")}
              </Link>}
              {ins.projectId ? (
                <InstructionProjectAsks
                  asks={asks.get(ins.projectId)?.asks ?? []}
                  labels={asksLabels}
                  ledger={ledgers.get(ins.projectId) ?? null}
                  ledgerLabels={ledgerLabels}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One block per screen (decision 0034): what the manager sends and what the
 *  same person received each have their own address. */
async function SentReceivedHeader({ active, currentOrg }: { active: "sent" | "received"; currentOrg: string | null }) {
  const t = await getTranslations("instructions");
  const title = (await getTranslations("conversation.chat"))("chipInstructions");
  return (
    <header className="flex flex-col gap-4">
      <PageTitle>{title}</PageTitle>
      <nav aria-label={title} data-testid="instructions-tabs" className="flex flex-wrap gap-2">
        {(
          [
            ["sent", keepWorkspaceParam("/dashboard/instructions", currentOrg), t("managerTitle")],
            ["received", INSTRUCTION_RECEIVED_HREF, t("workerTitle")],
          ] as const
        ).map(([id, href, label]) => (
          <Link
            key={id}
            href={href as "/dashboard"}
            aria-current={active === id ? "page" : undefined}
            data-testid={`instructions-tab-${id}`}
            className={
              active === id
                ? "inline-flex min-h-11 items-center rounded-full border border-brand-blue bg-ink-800 px-4 text-sm font-semibold text-text-primary"
                : "inline-flex min-h-11 items-center rounded-full border border-ink-600 bg-ink-800/50 px-4 text-sm font-medium text-text-secondary hover:border-ink-500 hover:text-text-primary"
            }
          >
            {label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
