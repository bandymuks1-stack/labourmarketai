import { redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Link } from "@/lib/i18n/navigation";
import { WorkspaceChangedNotice } from "@/components/app/organization/workspace-changed-notice";
import { workspaceNoticeLabels } from "@/lib/navigation/workspace-notice-labels";
import { workspaceHref } from "@/lib/navigation/workspace-href";
import {
  JournalInboxEntry,
  type InboxEntry,
} from "@/components/app/journal-inbox-entry";
import {
  EvidenceStatusStrip,
  type EvidenceStatus,
} from "@/components/app/evidence-status-strip";
import { EmptyState } from "@/components/app/empty-state";
import { chipLinkClassName } from "@/components/ui/Chip";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/company/active-organization";
import { Notice } from "@/components/ui/Notice";
import { readLearningJournalSource } from "@/lib/learning/review-journal-source";
import { formatUtcDate } from "@/lib/time/display";
import { inboxFocusOf, inboxKeepsEntry, REVIEW_ACCESS_HELP, reviewOrganizationAccess } from "@/lib/journal/review-scope";
import { readReviewableJournalEntryIds } from "@/lib/journal/reviewable-count";
import { readCounterpartyQueue } from "@/lib/journal/counterparty-review";
import { queueBucket } from "@/lib/journal/counterparty-review-model";
import { recognizeEntryDepth } from "@/lib/structuring/recognize-entry";
import { reviewerHoursOf } from "@/lib/journal/reviewer-hours";
import { countConfirmedEntriesFromRows, type ConfirmationRow } from "@/lib/journal/review-status";
import {
  WORKER_NAME_FIELDS,
  resolveWorkerName,
  type WorkerNameRow,
} from "@/lib/journal/worker-name";
import { PageTitle } from "@/components/app/premium/page-title";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";
import { repeatedWorkspaceParamNotice } from "@/lib/navigation/workspace-link-gate";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/inbox", "journal.inbox.title");


// Structured-field slugs that have a localized label; others fall back to slug.
const FIELD_LABEL_SLUGS = new Set(["site_name", "tile_type", "area_done"]);
const PENDING_EVIDENCE_ANCHOR = "inbox-pending-entries";
/** PostgREST `max_rows` (supabase/config.toml): a read this long may be cut. */
const INBOX_READ_CAP = 1000;

/** Manager review inbox (§13.2 + slice manager-review-evidence-result-v1).
 *  Lists ONLY the real reviewable entries: the gated set from the SECURITY
 *  DEFINER `reviewable_journal_entry_ids` RPC (migration 0034) — entries the
 *  caller manages (or any, if admin) where the worker's employment relationship
 *  has journal_review_enabled = true and there is no evidence row yet. The
 *  manager records approve / reject / request-changes evidence per entry. */
export default async function InboxPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ org?: string | string[]; outside?: string | string[]; coverage?: string; learningReview?: string | string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // A repeated `org` (`?org=A&org=B`) names no workspace (PR #4014 round 15):
  // "unavailable" instead of the page, before any read — never the active
  // workspace's data for a link that named another.
  const repeatedOrg = await repeatedWorkspaceParamNotice(searchParams, ["org", "outside"]);
  if (repeatedOrg) return repeatedOrg;
  const t = await getTranslations("journal");
  const tField = await getTranslations("journal");
  const tTier = await getTranslations("evidenceTier");
  const tUnit = await getTranslations("productivityUnits");
  const tSkill = await getTranslations("skillNames");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/auth/login`);
  const filters = await searchParams;
  // `?org=X` = THIS organization's inbox (the link's workspace,
  // lib/navigation/workspace-href.ts); `?outside=X` = entries from
  // organizations OTHER than X. Both were made while X was active, so both
  // say so when it no longer is; `outside` and `org` both narrow the list
  // (other organizations / this one: inboxKeepsEntry).
  const { bound: namedWorkspace, unassignedOnly, focused } = inboxFocusOf(filters);
  const source = filters?.learningReview === undefined ? null
    : await readLearningJournalSource(supabase, filters.learningReview, user.id);
  if (source && (source.kind !== "ok" || focused || !inboxKeepsEntry(filters, source.organizationId))) {
    const [notices, learning] = await Promise.all([getTranslations("auth.notifications"), getTranslations("learning")]);
    return <Notice tone="warning" title={<h1>{t("inbox.title")}</h1>} testId="learning-journal-unavailable"
      destination={{ href: "/dashboard/learning", label: learning("pageTitle") }}>
      {notices(source.kind === "read-failed" ? "recordReadFailed" : "recordUnavailable")}
    </Notice>;
  }

  // An exact learning source belongs to one organization even when a saved link omits org.
  const bound = namedWorkspace ?? source?.organizationId;
  const workspace = focused || bound !== undefined ? await getWorkspaceContext() : null;
  const review = focused || bound !== undefined ? await getTranslations("companyModel.today") : null;
  if (bound !== undefined && workspace && review) {
    // The ONE review-organization check, shared with the report (round 9).
    const access = reviewOrganizationAccess(bound, workspace);
    if (access.kind !== "active") {
      const labels = await workspaceNoticeLabels();
      const title = <h1>{review(focused ? "otherPending" : "reviewTitle")}</h1>;
      // A member without review authority: "no approval rights here", never
      // an empty queue (round 10). Not in an INCOMPLETE membership list:
      // unknown, so try again (decision 0022).
      if (access.kind === "no-review-access") {
        return <Notice title={title} testId="inbox-no-review-access"
          destination={{ href: REVIEW_ACCESS_HELP, label: review("reviewHelp") }}>{review("notReviewer")}</Notice>;
      }
      return access.kind === "changed"
        ? <WorkspaceChangedNotice state="changed" organizationId={access.organizationId} labels={labels} title={title} />
        : access.kind === "read-failed"
          ? <WorkspaceChangedNotice state="read-failed" labels={labels} title={title} />
          : <WorkspaceChangedNotice state="unavailable" labels={labels} title={title}
            unavailableDestination={{ href: REVIEW_ACCESS_HELP, label: review("reviewHelp") }} />;
    }
  }

  // Gated reviewable set (migration 0034, applied). A failed RPC — an RLS or
  // network failure, or the function missing (42883) — is UNKNOWN, not an
  // empty inbox: "nothing to review" is a claim of completeness the page can
  // only make after a read that answered (SEP-7). `loadFailed` renders an
  // honest "could not load" state instead.
  let reviewableIds: string[] = [];
  let loadFailed = false;
  // The ONE request-scoped read of the set (reviewable-count.ts), shared with
  // the counts in the same render (duplication audit ORG-7).
  const { data: idRows, error: idError } = await readReviewableJournalEntryIds();
  if (idError) {
    loadFailed = true;
  } else if (Array.isArray(idRows)) {
    reviewableIds = idRows
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((r: any) =>
        typeof r === "string"
          ? r
          : (r?.reviewable_journal_entry_ids ?? r?.id ?? null),
      )
      .filter((v: unknown): v is string => typeof v === "string");
  }

  // Learning review can still refer to a decided entry. Only the canonical
  // reviewable set may give its exact source the journal decision controls.
  const sourceSetIncomplete = source && reviewableIds.length >= INBOX_READ_CAP && !reviewableIds.includes(source.entryId);
  if (source) reviewableIds = reviewableIds.filter((id) => id === source.entryId);

  // CLIENT REVIEW is its own surface (/dashboard/inbox/counterparty): entries
  // submitted to this caller as a client / customer / contracting party are
  // decided there (accept / request correction / dispute), never as an
  // employer confirmation with skill verification. The employer set above is
  // employer-only (20261003150550); this only counts what waits over there.
  const counterpartyQueue = focused || source ? null : await readCounterpartyQueue(supabase);
  const counterpartyToDecide = (counterpartyQueue ?? []).filter(
    (r) => queueBucket(r) === "to_decide",
  ).length;

  // `?org=X` (not a focused view): THIS organization's inbox.
  const boundOrganization = !focused && typeof filters?.org === "string" && filters.org.trim() !== ""
    ? filters.org.trim()
    : null;
  // `?org=X` and the account-wide reviewable-id set (round 8): the RPC has no
  // organization filter and its reviewability rule (the SECURITY DEFINER
  // review authority) cannot be expressed in a direct query, so X's entries
  // are read from the set. When the set reached the cap, X's entries may be
  // among the cut ones: the X inbox then says "may be incomplete" and shows
  // "—", never a silent short list or "nothing to review".
  // A CAPPED READ IS AN INCOMPLETE LIST (round 7): the reviewable-id set and
  // the entry read each return at most INBOX_READ_CAP rows (PostgREST
  // `max_rows`). A read that reaches the cap may have cut entries, so the
  // count is UNKNOWN ("—") and the page says the list may be incomplete.
  let pendingCapped = !loadFailed && reviewableIds.length >= INBOX_READ_CAP;

  let pending: InboxEntry[] = [];
  const organizationOfEntry = new Map<string, string | null>();
  let partial = false;
  if (!loadFailed && reviewableIds.length > 0) {
    // LEFT join on workers, never !inner (walk 2026-10-11): a learner's
    // workers row is hidden from their institution by least privilege
    // (can_view_worker: student grants no worker visibility), so an inner join
    // dropped every student entry the institution may read AND review. The
    // name falls back to NO_READABLE_NAME; the entry itself stays reviewable.
    // `?org=X` NARROWS IN THE QUERY (round 7, as the confirmations below):
    // an inner join on the entry's engagement organization, so X's entries
    // are never lost behind a capped page of every organization's rows.
    const entriesQuery = supabase.from("journal_entries");
    const { data: rows, error: rowsError } = boundOrganization
      ? await entriesQuery
        .select(
          `id, original_text, created_at, worker_id, engagement_contexts!inner(organization_id), journal_entry_metrics(metric_slug, value_text, value_numeric, unit_slug, source, created_at), workers(${WORKER_NAME_FIELDS})`,
        )
        .in("id", reviewableIds)
        .eq("engagement_contexts.organization_id", boundOrganization)
        .order("created_at", { ascending: true })
        .limit(INBOX_READ_CAP)
      : await entriesQuery
        .select(
          `id, original_text, created_at, worker_id, engagement_contexts(organization_id), journal_entry_metrics(metric_slug, value_text, value_numeric, unit_slug, source, created_at), workers(${WORKER_NAME_FIELDS})`,
        )
        .in("id", reviewableIds)
        .order("created_at", { ascending: true })
        .limit(INBOX_READ_CAP);
    // The ids answered but the entries did not: the manager must not be
    // shown an empty queue over rows that exist.
    if (rowsError) loadFailed = true;

    const visible = rowsError ? [] : (rows ?? []).filter((row) => !source || (
      row.worker_id === source.workerId && row.engagement_contexts?.organization_id === source.organizationId
    ));
    if (!rowsError && visible.length >= INBOX_READ_CAP) pendingCapped = true;
    partial = visible.length < reviewableIds.length;
    // `?org=X` keeps only X's entries (the inverse of `outside`); the
    // queue's own address decides, in one place (inboxKeepsEntry).
    const unconfirmed = !focused && bound === undefined ? visible : visible.filter((row) => {
      const relation = row.engagement_contexts as unknown as { organization_id?: string | null } | null;
      const orgId = relation?.organization_id ?? null;
      organizationOfEntry.set(row.id, orgId);
      return inboxKeepsEntry(filters, orgId);
    });

    // WHO CAN ACTUALLY DECIDE. Seeing the queue is `manages_organization()`;
    // deciding needs an ACTIVE manager/owner/external_manager engagement in the
    // entry's organization (the RPC's own `no_reviewer_engagement` rule). A
    // manager without it used to be shown live "Approve" buttons that refused
    // on click. The read below mirrors that predicate so the card can say so up
    // front; the RPC stays the authority, and a failed read leaves the buttons
    // (never hides an action on a guess).
    const { data: engRows, error: engError } = await supabase
      .from("engagement_contexts")
      .select("organization_id")
      .eq("profile_id", user.id)
      .eq("status", "active")
      .in("relationship_slug", ["manager", "owner", "external_manager"]);
    if (source && engError) loadFailed = true;
    const reviewerOrgs = new Set(
      (engRows ?? []).map((e) => e.organization_id).filter(Boolean) as string[],
    );

    // Batch the workers' declared skills WITH ids + verified state — the manager
    // picks which of these the entry proves, to confirm/verify them.
    const workerIds = [
      ...new Set(unconfirmed.map((r) => r.worker_id).filter(Boolean)),
    ] as string[];
    const skillsByWorker = new Map<
      string,
      { id: string; name: string; verified: boolean }[]
    >();
    if (workerIds.length > 0) {
      const { data: ws } = await supabase
        .from("worker_skills")
        .select("worker_id, skill_id, verified, skills(slug)")
        .in("worker_id", workerIds);
      for (const r of ws ?? []) {
        const slug = (r.skills as { slug: string | null } | null)?.slug;
        if (!r.worker_id || !r.skill_id || !slug) continue;
        const list = skillsByWorker.get(r.worker_id) ?? [];
        list.push({ id: r.skill_id, name: tSkill(slug), verified: r.verified === true });
        skillsByWorker.set(r.worker_id, list);
      }
    }

    // A manager confirms what THIS entry shows, never the worker's whole skill
    // list (walk 2026-10-11: every unverified skill of the worker was offered,
    // pre-ticked, so one submit verified skills detected in unrelated entries).
    // Only skills linked to the entry are offered; unreadable links → none.
    const linksByEntry = new Map<string, Set<string>>();
    const entryIds = unconfirmed.map((r) => r.id);
    if (entryIds.length > 0) {
      const { data: links, error: linksError } = await supabase
        .from("journal_entry_skills")
        .select("journal_entry_id, skill_id")
        .in("journal_entry_id", entryIds);
      if (!linksError) {
        for (const l of links ?? []) {
          if (!l.journal_entry_id || !l.skill_id) continue;
          const set = linksByEntry.get(l.journal_entry_id) ?? new Set<string>();
          set.add(l.skill_id);
          linksByEntry.set(l.journal_entry_id, set);
        }
      }
    }

    pending = unconfirmed.map((r) => {
      const workerName = resolveWorkerName(r.workers as WorkerNameRow);
      // The reviewer sees only metrics that have a human label. The parser's
      // provenance rows (work_date, parsed_fragment, fragment_*, pipeline_
      // version …) stay in the database but are never shown as raw slugs — the
      // work date is carried separately and rendered as the entry's date.
      const workDate =
        (r.journal_entry_metrics ?? []).find(
          (m) => m.metric_slug === "work_date" && /^\d{4}-\d{2}-\d{2}$/.test(m.value_text ?? ""),
        )?.value_text ?? null;
      const metrics = (r.journal_entry_metrics ?? [])
        .filter((m) => FIELD_LABEL_SLUGS.has(m.metric_slug))
        .map((m) => {
        const label = FIELD_LABEL_SLUGS.has(m.metric_slug)
          ? tField(`field.${m.metric_slug}`)
          : m.metric_slug;
        const value =
          m.value_numeric != null
            ? `${m.value_numeric}${m.unit_slug ? ` ${tUnit(m.unit_slug)}` : ""}`
            : (m.value_text ?? "");
        return { label, value };
      });
      // Deterministic recognition from the free text — informational
      // suggestions (not verified facts), computed at read time, no storage.
      const depth = recognizeEntryDepth(r.original_text ?? "");
      const recognized = depth.works.map((w) => ({
        slug: w.slug,
        name: tSkill(w.slug),
        evidence: w.evidence,
      }));
      // The STORED work time by the one canonical rule — what the timesheet
      // and calendar count — never a re-parse of the text (reviewer-hours.ts).
      const stored = reviewerHoursOf({
        id: r.id,
        createdAt: r.created_at,
        metrics: r.journal_entry_metrics ?? [],
      });
      const hours = stored
        ? { value: stored.value, unit: tUnit(stored.unit), certain: stored.certain }
        : null;
      return {
        id: r.id,
        originalText: r.original_text,
        workerName,
        // A person the viewer cannot read has no name here and no page to open.
        personHref: r.worker_id && r.workers ? `/dashboard/people/${r.worker_id}` : null,
        createdAt: r.created_at,
        workDate,
        canApprove: engError
          ? true
          : reviewerOrgs.has(
              ((r as unknown as { engagement_contexts?: { organization_id?: string | null } | null })
                .engagement_contexts?.organization_id ?? "") as string,
            ),
        metrics,
        skills: r.worker_id
          ? (skillsByWorker.get(r.worker_id) ?? []).filter((s) =>
              linksByEntry.get(r.id)?.has(s.id),
            )
          : [],
        recognized,
        hours,
        certainty: depth.certainty,
        needsClarification: depth.needsClarification,
      };
    });
  }

  if (source) {
    const learning = await getTranslations("learning");
    return (
      <section className="flex flex-col gap-4" data-testid="learning-journal-context" data-review-id={source.reviewId}>
        <PageTitle>{t("inbox.title")}</PageTitle>
        {loadFailed || partial ? <Notice tone="warning">{t("inbox.loadFailed")}</Notice>
          : sourceSetIncomplete ? <Notice tone="warning">{t("inbox.mayBeIncomplete")}</Notice> : null}
        {!loadFailed && !partial && pending.length > 0 ? <ul><JournalInboxEntry entry={pending[0]} /></ul> : (
          <article id={`inbox-entry-${source.entryId}`} data-testid={`inbox-entry-${source.entryId}`} className="card-border flex scroll-mt-20 flex-col gap-2 p-4">
            <time dateTime={source.createdAt} className="text-meta text-text-muted">{formatUtcDate(source.createdAt, locale)}</time>
            <p className="whitespace-pre-wrap break-words text-sm text-text-primary">{source.text}</p>
          </article>
        )}
        <Link
          href={workspaceHref(`/dashboard/learning?learningReview=${source.reviewId}#learning-review-${source.reviewId}`, source.organizationId) as "/dashboard/learning"}
          prefetch={false}
          className="ui-link inline-flex min-h-11 w-fit items-center"
          data-testid="learning-return-to-suggestion"
        >
          {learning("returnToSuggestion")}
        </Link>
      </section>
    );
  }

  if (focused && workspace && review) {
    const names = new Map(workspace.workspaces.filter((w) => w.kind === "organization").map((w) => [w.id, w.name]));
    return (
      <section className="flex flex-col gap-4" data-testid="outside-organization-queue">
        <PageTitle>{review(unassignedOnly ? "unassignedAction" : "otherPending")}</PageTitle>
        {(loadFailed || partial) && <Notice tone="warning">{t("inbox.loadFailed")}</Notice>}
        {!loadFailed && !partial && pendingCapped && <Notice tone="warning">{t("inbox.mayBeIncomplete")}</Notice>}
        {!loadFailed && !partial && !pendingCapped && pending.length === 0 && <p>{t("inbox.emptyTitle")}</p>}
        <ul className="flex flex-col gap-3">
          {pending.map((e) => (
            <li key={e.id}>
              <span className="text-sm text-text-secondary">{names.get(organizationOfEntry.get(e.id) ?? "") ?? t("inbox.quick.unnamedOrganization")}</span>
              <ul><JournalInboxEntry entry={e} /></ul>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  // Confirmed ENTRIES the caller can see (RLS-scoped: own / their org) —
  // counted once per entry by the latest-wins rule, never per decision row
  // (an entry approved twice is one entry; one approved then sent back is
  // not confirmed). Employer decisions only: a client's acceptance is a
  // different claim (CLIENT_ACCEPTED), counted on the client review surface.
  // An unreadable read is UNKNOWN ("—"), never 0.
  // `?org=X` (PR #4014 round 5): the totals follow the SAME filter as the
  // pending list above (inboxKeepsEntry), so "confirmed" and "automatic"
  // count X's entries only, never every organization's under X's list.
  // THE FILTER RUNS BEFORE THE CAP (round 6): the read returns at most
  // INBOX_READ_CAP rows (PostgREST `max_rows`), so `?org=X` narrows IN
  // THE QUERY (inner join on the entry's engagement organization) — never
  // after a capped page of every organization's rows. A read that still
  // reaches the cap is an incomplete count: UNKNOWN ("—"), never a number.
  let confirmedCount: number | null = null;
  let autoConfirmedCount = 0;
  const confirmationsQuery = supabase.from("journal_entry_confirmations");
  const { data: confRows, error: confError } = boundOrganization
    ? await confirmationsQuery
      .select("entry_id, confirmation_scope, created_at, confirmer_id, journal_entries!inner(workers(profile_id), engagement_contexts!inner(organization_id))")
      .eq("journal_entries.engagement_contexts.organization_id", boundOrganization)
      .limit(INBOX_READ_CAP)
    : await confirmationsQuery
      .select("entry_id, confirmation_scope, created_at, confirmer_id, journal_entries(workers(profile_id), engagement_contexts(organization_id))")
      .limit(INBOX_READ_CAP);
  if (!confError && Array.isArray(confRows) && confRows.length < INBOX_READ_CAP) {
    // Only a decision by someone else confirms an entry (EVID-2), so each row names its entry's author.
    const counted = countConfirmedEntriesFromRows(
      (confRows as unknown as (ConfirmationRow & {
        entry_id: string;
        journal_entries: {
          workers: { profile_id: string | null } | null;
          engagement_contexts: { organization_id?: string | null } | null;
        } | null;
      })[])
        .filter((r) => bound === undefined
          || inboxKeepsEntry(filters, r.journal_entries?.engagement_contexts?.organization_id ?? null))
        .map((r) => ({ ...r, subject_profile_id: r.journal_entries?.workers?.profile_id ?? null })),
    );
    confirmedCount = counted.confirmed;
    // W6 slice 1: policy-written confirmations are surfaced with their honest
    // marker — an automatic confirmation never hides inside the count.
    autoConfirmedCount = counted.automatic;
  }

  // Manager Evidence Review Clarity v1 — the inbox lists only unconfirmed
  // entries awaiting this reviewer, so the legend shows them as self-declared +
  // awaiting. "confirmed" lights up ONLY when the caller already has real
  // confirmed evidence in scope — never automatically.
  const reviewLegend: EvidenceStatus[] = ["self_declared"];
  if (pending.length > 0) reviewLegend.push("awaiting_confirmation");
  if (confirmedCount !== null && confirmedCount > 0) reviewLegend.push("confirmed");

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <PageTitle>{t("inbox.title")}</PageTitle>
        <div
          className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary"
          data-testid="inbox-summary"
        >
          <span>
            {t("inbox.summary.pending")}:{" "}
            {!loadFailed && !pendingCapped && pending.length > 0 ? (
              <a
                href={`#${PENDING_EVIDENCE_ANCHOR}`}
                className="inline-flex min-h-11 min-w-11 items-center font-semibold text-text-primary underline underline-offset-4 hover:text-brand-blue"
                data-testid="inbox-summary-pending-open"
              >
                {pending.length}
              </a>
            ) : (
              <span className="font-semibold text-text-primary">
                {loadFailed || pendingCapped ? "—" : pending.length}
              </span>
            )}
          </span>
          <span>
            {t("inbox.summary.confirmed")}:{" "}
            <span className="font-semibold text-text-primary">{confirmedCount ?? "—"}</span>
          </span>
        </div>
        <p
          className="text-meta leading-relaxed text-text-muted"
          data-testid="inbox-project-note"
        >
          {t("inbox.projectNote")}
        </p>
        {/* Review clarity — what the manager's review actually does, plus the
            shared evidence-status legend so the reviewer sees the lifecycle
            their decision moves an entry through. Honest, no auto-confirm. */}
        <p
          className="text-xs leading-relaxed text-text-secondary"
          data-testid="inbox-review-clarity-lead"
        >
          {t("inbox.reviewClarity.lead")}
        </p>
        {/* The filtered inbox's own links keep its `org` (round 6): the
            anchor reloads THIS organization's list, never every one. */}
        <EvidenceStatusStrip
          active={reviewLegend}
          awaitingHref={!loadFailed && pending.length > 0 ? workspaceHref(`/dashboard/inbox#${PENDING_EVIDENCE_ANCHOR}`, boundOrganization) : undefined}
          data-testid="inbox-evidence-status-strip"
        />
        {autoConfirmedCount > 0 ? (
          <p
            className="text-meta leading-relaxed text-text-muted"
            data-testid="inbox-auto-confirm-note"
          >
            {autoConfirmedCount} · {tTier("autoConfirmQualifier")}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {/* The `org` inbox's quick review is the same organization's (round 7). */}
          <Link
            href={workspaceHref("/dashboard/inbox/quick", boundOrganization)}
            className={chipLinkClassName(false)}
            data-testid="inbox-quick-link"
          >
            {t("inbox.quick.openQuick")}
          </Link>
          <Link
            href="/dashboard/inbox/counterparty"
            className={chipLinkClassName(false)}
            data-testid="inbox-counterparty-link"
          >
            {t("counterparty.queue.openLink")}
            {counterpartyToDecide > 0 ? ` (${counterpartyToDecide})` : ""}
          </Link>
          {/* The `org` inbox's report is the same organization's (round 8). */}
          <Link
            href={workspaceHref("/dashboard/inbox/report", boundOrganization)}
            className={chipLinkClassName(false)}
            data-testid="inbox-report-link"
          >
            {t("inbox.openReport")}
          </Link>
        </div>
      </header>

      {loadFailed ? (
        <p
          role="alert"
          className="rounded-md border border-state-warning/40 bg-state-warning/10 p-4 text-sm text-text-secondary"
          data-testid="inbox-load-failed"
        >
          {t("inbox.loadFailed")}
        </p>
      ) : pendingCapped && pending.length === 0 ? (
        <p role="status" className="text-sm text-text-secondary" data-testid="inbox-may-be-incomplete">
          {t("inbox.mayBeIncomplete")}
        </p>
      ) : pending.length === 0 ? (
        <EmptyState
          testId="inbox-empty-state"
          title={t("inbox.emptyTitle")}
          why={t("inbox.empty")}
          next={t("inbox.emptyNext")}
        />
      ) : (
        <>
          {pendingCapped ? (
            <p role="status" className="text-sm text-text-secondary" data-testid="inbox-may-be-incomplete">
              {t("inbox.mayBeIncomplete")}
            </p>
          ) : null}
          <ul id={PENDING_EVIDENCE_ANCHOR} className="flex scroll-mt-20 flex-col gap-3">
            {pending.map((e) => (
              <JournalInboxEntry key={e.id} entry={e} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
