import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/lib/i18n/navigation";

import { getSessionProfile } from "@/lib/auth/session-profile";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { activeOrganizationAuthority } from "@/lib/company/organization-authority";
import { createClient } from "@/lib/supabase/server";
import { resolveViewerTexts } from "@/lib/communication/translation-read";
import { readCommunicationLocale, viewerLocaleFor } from "@/lib/i18n/communication-locale";
import {
  listWorkerInstructions,
  listAttentionInstructions,
  listManagedWorkers,
  listProjectAssignedWorkers,
  mergeInstructionRecipients,
} from "@/lib/instructions/instructions";
import { INSTRUCTION_ATTENTION_ANCHOR, INSTRUCTION_ATTENTION_HREF, instructionRecordHref } from "@/lib/instructions/instruction-destinations";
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
import { type Role } from "@/lib/auth/actions";
import { PageTitle } from "@/components/app/premium/page-title";
import { HomeRetry } from "@/components/app/home/home-retry";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/instructions");


export const dynamic = "force-dynamic";

const MANAGER_ROLES = new Set<Role>(["company", "agency"]);

/** How many instruction projects get a full requirement ledger on one page
 *  load (bounded — the shared person reads are request-cached, so each extra
 *  project costs its own checklist read only). */
const LEDGER_PROJECT_LIMIT = 5;

/**
 * Work instructions (slice work-instructions-v1) — the multilingual instruction
 * channel. Role-aware:
 *   - manager/foreman (company/agency): "Nurodymas darbuotojui" composer.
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
  const { view, instruction } = (await searchParams) ?? {};
  const exact = instruction !== undefined;
  const instructionId = isUuid(instruction) ? instruction.toLowerCase() : null;
  const attention = !exact && view === "attention";
  const focused = exact || attention;
  setRequestLocale(locale);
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
  const role = (profile?.active_role as Role) ?? "worker";
  // The manager side follows the ACTIVE workspace, not the stored role alone:
  // a manager who joined by invitation holds no `company` role and used to get
  // the worker view of their own company here. `canOperate` is the operating
  // set the database admits (`manages_organization`), so a plain member stays
  // on the worker view.
  const { organizationId, authority } = activeOrganizationAuthority(await getWorkspaceContext());
  const isManager = MANAGER_ROLES.has(role) || authority.canOperate;
  // A team-level instruction is owner/admin only in SQL (`owns_company`); a
  // manager instructs people on the projects they manage. Offering the roster
  // to a manager would offer a send the database always refuses.
  const teamLevel = organizationId === null || !authority.canOperate || authority.canGovern;

  const Header = focused ? (
    <PageTitle>{attention ? t("attention.title") : t("workerTitle")}</PageTitle>
  ) : (
    <header className="flex flex-col gap-1">
      <PageTitle>{isManager ? t("managerTitle") : t("workerTitle")}</PageTitle>
      <p className="text-sm leading-relaxed text-text-secondary">
        {isManager ? t("managerIntro") : t("workerIntro")}
      </p>
      <p
        className="mt-1 text-meta leading-relaxed text-text-muted"
        data-testid="instructions-foundation-note"
      >
        {t("foundationNote")}
      </p>
    </header>
  );

  if (isManager && !focused) {
    const [roster, projects] = await Promise.all([
      teamLevel ? listManagedWorkers() : Promise.resolve([]),
      listManagedProjects(),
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
      languageNote: t("manager.languageNote"),
      send: t("manager.send"),
      sending: t("manager.sending"),
      sent: t("manager.sent"),
      notAuthorized: t("manager.notAuthorized"),
      needsMigration: t("needsMigration"),
      errorMsg: t("manager.error"),
      selectWorkerError: t("manager.selectWorkerError"),
      noWorkers: t("manager.noWorkers"),
      scopeNote: t("manager.scopeNote"),
      projectScopeLabel: t("manager.projectScopeLabel"),
      teamLevelOption: t("manager.teamLevelOption"),
    };
    return (
      <div className="mx-auto flex w-full max-w-content flex-col gap-6">
        {Header}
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
      : listWorkerInstructions()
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
  const read: typeof listed =
    !focused && listed.kind === "ok"
      ? await (async () => {
          const communicationLocale = await readCommunicationLocale(supabase, user.id);
          const viewerLocale = viewerLocaleFor(communicationLocale, locale);
          const texts = await resolveViewerTexts(
            listed.instructions.map((i) => ({ id: i.id, body: i.originalText, original_language: i.originalLanguage })),
            viewerLocale,
            user.id,
          );
          return {
            kind: "ok" as const,
            instructions: listed.instructions.map((i) => {
              const vt = texts.get(i.id);
              return vt && vt.kind === "translated"
                ? { ...i, translatedText: vt.text, translationStatus: "available" as const }
                : i;
            }),
          };
        })()
      : listed;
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
    helpLine: t("card.helpLine"),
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
              <WorkerInstructionCard instruction={ins} labels={cardLabels} />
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
