import { Suspense } from "react";
import { PageTitle } from "@/components/app/premium/page-title";
import { PageBack } from "@/components/app/premium/page-back";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Link } from "@/lib/i18n/navigation";
import { Lock } from "lucide-react";
import { AdminJoinConversation } from "@/components/app/admin-join-conversation";
import { ConversationParticipants } from "@/components/app/conversation-participants";
import { readConversationParticipants } from "@/lib/communication/conversation-participants";
import { CARD_LINK_CLASS } from "@/components/ui/card-link";
import { readPersonHrefs } from "@/lib/communication/person-hrefs";
import { CommunicationComposer } from "@/components/app/communication-composer";
import { MarkReadOnMount } from "@/components/app/mark-read-on-mount";
import { readTeamOfferMessageLabels, readTeamOfferThreadContext } from "@/lib/company/team-offer-thread-context";
import { RefreshOnFocus } from "@/components/app/refresh-on-focus";
import { deriveIsAdmin } from "@/lib/auth/admin-signal";
import { createClient } from "@/lib/supabase/server";
import { resolveViewerTexts } from "@/lib/communication/translation-read";
import { readCommunicationLocale, viewerLocaleFor } from "@/lib/i18n/communication-locale";
import { initialWriteLanguage } from "@/lib/communication/initial-write-language";
import type { ViewerText } from "@/lib/communication/translation";
import { describeConversationCard } from "@/lib/communication/conversation-display";
import { readCounterpartIdentities } from "@/lib/communication/contact-permission";
import { readConversationSourceContexts } from "@/lib/communication/conversation-source";
import {
  listConversationAttachments,
  type ConversationMessageAttachment,
} from "@/lib/communication/attachments";
import { isImageAttachmentMime } from "@/lib/communication/attachment-model";
import { formatUtcDateTime } from "@/lib/time/display";
import { PersonPresence, PlaceTimeStamp } from "@/components/app/work-world/primitives";
import { dashboardPageMetadata } from "@/lib/navigation/dashboard-metadata";

// The document title names this page (WCAG 2.4.2) — lib/navigation/dashboard-metadata.ts.
export const generateMetadata = dashboardPageMetadata("/dashboard/communication/[conversationId]");


type MessageRow = {
  id: string;
  author_id: string;
  body: string;
  created_at: string;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function asAny(supabase: SupabaseClient): any {
  return supabase as unknown;
}

export default async function ConversationDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; conversationId: string }>;
  searchParams?: Promise<{ offer?: string }>;
}) {
  const { locale, conversationId } = await params;
  const offerParam = (await searchParams)?.offer;
  setRequestLocale(locale);
  const t = await getTranslations("communication");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    redirect(
      `/${locale}/auth/login?next=/${locale}/dashboard/communication/${conversationId}`,
    );

  // RLS scopes both reads — a non-participant sees zero rows / zero
  // messages, which we treat as 404.
  const convRes = await asAny(supabase)
    .from("conversations")
    .select("id, subject, kind, created_by, updated_at")
    .eq("id", conversationId)
    .maybeSingle();
  if (!convRes.data) {
    // A person REMOVED from the thread (revoked_at set) still sees their own
    // participant row. Tell them honestly that it is no longer available and
    // send them to the inbox — no thread shell, subject or participants.
    // Anyone else gets the plain 404, as before.
    const { data: ownRow } = await asAny(supabase)
      .from("conversation_participants")
      .select("revoked_at")
      .eq("conversation_id", conversationId)
      .eq("profile_id", user.id)
      .maybeSingle();
    if (ownRow?.revoked_at) redirect(`/${locale}/dashboard/communication?notice=unavailable`);
    notFound();
  }
  const conversation = convRes.data;

  // ONE WAVE (perf 2026-12-02): everything below that needs only the
  // conversation id and the viewer is read together, instead of eight reads
  // one after another. Same reads, same arguments, same gates (RLS and the
  // permission-gated readers); only the per-message offer labels wait for the
  // messages, as they must.
  const [
    counterpartNames,
    sourceContexts,
    offerContext,
    messagesRes,
    communicationLocale,
    attachmentsRead,
    [{ data: profile }, { data: rolesRows }],
    { data: viewerParticipantRow },
  ] = await Promise.all([
    readCounterpartIdentities([conversationId]),
    readConversationSourceContexts([conversationId]),
    readTeamOfferThreadContext(offerParam),
    // Table is `conversation_messages`, NOT `messages` — see 0021's header
    // for why (legacy public.messages chain pre-exists in prod).
    asAny(supabase)
      .from("conversation_messages")
      // select("*") instead of an explicit column list so the optional
      // original_language column (DRAFT migration 20260610190000) is picked up
      // automatically once applied, with no error while it is absent.
      .select("*")
      .eq("conversation_id", conversationId)
      // The NEWEST 500, shown oldest-first (audit 2026-10-20): ordered oldest
      // first with the limit, a thread past 500 messages never showed its
      // latest ones — including the message the person had just sent.
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(500),
    readCommunicationLocale(supabase, user.id),
    listConversationAttachments(conversationId),
    // v2 — the admin-only "Join thread" affordance (see below).
    Promise.all([
      supabase.from("profiles").select("active_role").eq("id", user.id).single(),
      supabase.from("profile_roles").select("role").eq("profile_id", user.id).eq("is_active", true),
    ]),
    asAny(supabase)
      .from("conversation_participants")
      .select("profile_id")
      .eq("conversation_id", conversationId)
      .eq("profile_id", user.id)
      .maybeSingle(),
  ]);

  // What the wave above read for the header, each through its own gate:
  // Same honest context model as the list — so the thread header tells the
  // user WHO (permitted real name via the §8.1 safe identity reader, or the
  // honest restricted state), WHAT type, and whether THEY started it. The
  // identity comes ONLY from the permission-gated RPC — no direct
  // co-participant profile read, no invented identity, no contact channel.
  // Conversation source relation v1 — typed source context via the
  // participant-scoped reader RPC only. Empty map (→ exactly today's neutral
  // header) until the owner applies the migration or when the thread carries
  // no relation. The raw source id never reaches this page.
  // B2B: one thread per pair carries every offer between them. Opened from a
  // specific offer, the thread names it — read through the SAME party-gated
  // RPC that opened it (a non-party gets zero rows, so a crafted ?offer=
  // shows nothing).
  const tOffer = offerContext ? await getTranslations("teamDemandOffer") : null;
  const card = describeConversationCard({
    kind: conversation.kind,
    createdBy: conversation.created_by,
    viewerId: user.id,
    counterpartName: counterpartNames.get(conversationId) ?? null,
    // §8.2 demand context — the real subject column (for a direct thread it
    // is the demand title written by the gated scouting action).
    subject: conversation.subject,
    // Source relation v1 — RPC-resolved typed source (or null → the header
    // renders exactly as before).
    sourceContext: sourceContexts.get(conversationId) ?? null,
  });

  // A failed read is NOT an empty thread (FAILED ≠ EMPTY): the page says so
  // instead of rendering "no messages yet" over a conversation that exists.
  const messagesFailed = Boolean(messagesRes.error);
  const messages: MessageRow[] = messagesFailed ? [] : ([...(messagesRes.data ?? [])].reverse() as MessageRow[]);
  // Per-message offer labels (20261012180000): one thread per pair, so each
  // message names the offer it is about. Details only through the party gate.
  const offerLabels = await readTeamOfferMessageLabels(
    messages.map((m) => (m as { team_offer_id?: string | null }).team_offer_id ?? null),
  );
  const tOfferLabel = offerLabels.size > 0 ? (tOffer ?? (await getTranslations("teamDemandOffer"))) : null;

  // MULTILINGUAL WORK COMMUNICATION: each message rendered in the VIEWER's
  // language through the existing AI runtime (egress-gated, audited), the
  // original always one tap away. Without an owner egress grant every
  // message comes back as its original — honestly, with a language badge.
  //
  // COMM-1: the viewer's language is the one they chose to READ messages in
  // (profiles.communication_locale — any of the 13 communication languages,
  // including uk / ka which have no UI route), falling back to the page's UI
  // locale exactly as before while nothing is chosen or the owner-gated
  // column is not applied.
  const viewerLocale = viewerLocaleFor(communicationLocale, locale);
  // NOT awaited here: each message streams in behind its own Suspense
  // boundary, showing the ORIGINAL until the viewer's rendering arrives.
  // Awaited, a slow provider held the whole conversation back — production
  // walk 2026-09-28: 32 s before any message appeared (two 15 s provider
  // timeouts), then "no translation" anyway. A failed read yields originals.
  const viewerTexts = resolveViewerTexts(
    messages.map((m) => ({
      id: m.id,
      body: m.body,
      author_id: m.author_id,
      original_language:
        (m as { original_language?: string | null }).original_language ?? null,
    })),
    viewerLocale,
    user.id,
  ).catch(() => new Map<string, ViewerText>());

  // Message attachments (user-journey repair v1) — participant-scoped
  // metadata, each file linked to the app's attachment door (never a storage URL). Degrades to
  // an empty map while the owner-gated migration 20260712130000 is not
  // applied, so the thread renders exactly as before.
  const attachmentsByMessage =
    attachmentsRead.status === "ok"
      ? attachmentsRead.byMessage
      : new Map<string, ConversationMessageAttachment[]>();

  // v2 — surface the admin-only "Join thread" affordance when the
  // viewer is admin but not yet a participant. Admins arriving from
  // /admin/support need a one-click way to become a participant so
  // sendMessage stops being RLS-blocked.
  const viewerIsAdmin = deriveIsAdmin({
    activeRole: profile?.active_role ?? null,
    profileRoles: rolesRows ?? [],
  });
  const viewerIsParticipant = !!viewerParticipantRow;
  // Participant management: the thread's creator or a platform admin only.
  const canManageParticipants = conversation.created_by === user.id || viewerIsAdmin;

  // The language the composer starts in: what this person wrote last here,
  // else their browser's language, else the page's (chat audit defect 2).
  const ownLast = [...messages].reverse().find((m) => m.author_id === user.id);
  const defaultWriteLanguage = initialWriteLanguage({
    ownLastLanguage: ownLast
      ? ((ownLast as unknown as { original_language?: string | null }).original_language ?? null)
      : null,
    acceptLanguage: (await headers()).get("accept-language"),
    uiLocale: locale,
  });

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <PageBack href="/dashboard/communication">{t("backToList")}</PageBack>
          <PageTitle>
            {/* Real title fallback — never "(be temos)": subject, then the
                permitted counterpart name, then the live source title, then
                the support label / a neutral "Pokalbis". */}
            {conversation.subject ??
              (card.counterpartyRestricted ? null : (card.counterpartyName ?? null)) ??
              card.sourceTitle ??
              (conversation.kind === "support"
                ? t("counterparty.support")
                : t("conversationFallback"))}
          </PageTitle>
          <span
            className="font-mono text-meta uppercase tracking-label text-text-muted"
            data-testid="thread-type"
          >
            {t(card.typeKey)}
          </span>
          {/* Who + which context — a restricted counterparty renders as a
              locked, system-limited chip (NOT a normal name, NOT a bland
              "unspecified recipient"): the details are simply not shown yet. */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-meta">
            {card.counterpartyRestricted ? (
              <span
                className="inline-flex items-center gap-1 rounded border border-ink-600/60 bg-ink-800/40 px-1.5 py-0.5 text-text-muted"
                data-testid="thread-counterparty"
                data-restricted="true"
              >
                <Lock className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
                {t(card.counterpartyKey)}
              </span>
            ) : (
              <span
                className="relative inline-flex min-h-11 min-w-0 items-center [overflow-wrap:anywhere] rounded-md text-text-secondary"
                data-testid="thread-counterparty"
              >
                {/* Permitted real name (safe reader) or the honest i18n
                    label (e.g. support team) — never invented. A permitted
                    person is a real PRESENCE (work-world grammar): the same
                    initial tile the roster draws, never a fabricated face;
                    the honest label stays plain text. */}
                {card.counterpartyName ? (
                  <PersonPresence name={card.counterpartyName} role={t(card.typeKey)} size={28} />
                ) : (
                  t(card.counterpartyKey)
                )}
                {card.counterpartyName ? (
                  <Suspense fallback={null}>
                    <CounterpartyDoor
                      supabase={supabase}
                      viewerId={user.id}
                      conversation={conversation}
                      name={card.counterpartyName}
                    />
                  </Suspense>
                ) : null}
              </span>
            )}
            <span aria-hidden className="text-text-muted">
              ·
            </span>
            <span
              className={
                card.scopeKnown ? "text-text-secondary" : "italic text-text-muted"
              }
              data-testid="thread-scope"
              data-demand-context={card.demandContext ? "true" : undefined}
            >
              {t(card.scopeKey)}
            </span>
            {card.originKey && (
              <>
                <span aria-hidden className="text-text-muted">
                  ·
                </span>
                <span className="text-text-secondary" data-testid="thread-origin">
                  {t(card.originKey)}
                </span>
              </>
            )}
          </div>
          {/* Source relation v1 — typed source line, rendered ONLY when the
              participant-scoped RPC resolved a live source row (never guessed
              from the subject). With a route for this viewer it is a real
              link-back; without one it is a plain label — no dead ends. */}
          {offerContext && tOffer && (
            <p
              className="text-meta text-text-secondary"
              data-testid="thread-offer-context"
              data-offer-status={offerContext.status}
            >
              {tOffer("threadContext", { subject: offerContext.subject ?? "—" })}
              {" · "}
              {tOffer.has(`status.${offerContext.status}`) ? tOffer(`status.${offerContext.status}`) : offerContext.status}
              <span className="block text-text-muted">{tOffer("threadContextShared")}</span>
            </p>
          )}
          {card.sourceKey && (
            <div className="flex flex-wrap items-center gap-x-1.5 text-meta">
              {card.sourceHref ? (
                <Link
                  href={card.sourceHref as "/dashboard"}
                  className="text-brand-blue hover:underline"
                  data-testid="thread-source"
                  data-source-linked="true"
                >
                  {t(card.sourceKey)}: {card.sourceTitle}
                </Link>
              ) : (
                <span className="text-text-secondary" data-testid="thread-source">
                  {t(card.sourceKey)}: {card.sourceTitle}
                </span>
              )}
            </div>
          )}
        </div>
      </header>

      {/* MarkReadOnMount stamps the participant's last_read_at when the
          page first mounts — honest "I opened this thread" signal, not a
          fake "delivered" indicator. */}
      <MarkReadOnMount conversationId={conversationId} locale={locale} />

      {/* New replies appear when the tab regains focus / on a gentle
          interval — no manual reload needed, no simulated realtime. */}
      <RefreshOnFocus />

      <AdminJoinConversation
        conversationId={conversationId}
        locale={locale}
        isAdmin={viewerIsAdmin}
        isParticipant={viewerIsParticipant}
      />

      {/* Its own boundary: the panel's reads never hold back the thread
          (awaited in the page, they delayed the shell and changed how the
          message boundaries stream — hiring-chain H-6 on #3878). */}
      {canManageParticipants && (
        <Suspense fallback={null}>
          <ParticipantsSection
            supabase={supabase}
            viewerId={user.id}
            conversation={conversation}
            locale={locale}
          />
        </Suspense>
      )}

      {messagesFailed ? (
        <p
          role="alert"
          className="card-border border-state-danger/40 p-4 text-sm text-text-secondary"
          data-testid="conversation-messages-load-error"
        >
          {t("loadError")}
        </p>
      ) : messages.length === 0 ? (
        <p className="card-border p-4 text-sm text-text-secondary">
          {t("noMessages")}
        </p>
      ) : (
        <ol className="flex flex-col gap-3">
          {messages.map((m) => {
            const isMine = m.author_id === user.id;
            return (
              <li
                key={m.id}
                data-testid={`message-${m.id}`}
                className={`card-border flex flex-col gap-1 p-3 ${
                  isMine ? "border-brand-blue/40 bg-brand-blue/5" : ""
                }`}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-mono text-meta uppercase tracking-label text-text-muted">
                    {isMine ? t("byYou") : t("byOther")}
                  </span>
                  <PlaceTimeStamp>
                    {formatUtcDateTime(m.created_at, locale)}
                  </PlaceTimeStamp>
                </div>
                {(() => {
                  const offerId = (m as { team_offer_id?: string | null }).team_offer_id ?? null;
                  const label = offerId ? offerLabels.get(offerId) : undefined;
                  if (!label || !tOfferLabel) return null;
                  return (
                    <p
                      className="text-meta text-text-muted"
                      data-testid={`message-offer-label-${m.id}`}
                      data-offer-id={offerId ?? undefined}
                    >
                      {tOfferLabel("messageAbout", { subject: label.subject ?? "—" })}
                    </p>
                  );
                })()}
                <Suspense fallback={<OriginalMessageText id={m.id} body={m.body} />}>
                  <ViewerMessageText m={m} viewerTexts={viewerTexts} t={t} />
                </Suspense>
                {(() => {
                  const atts = attachmentsByMessage.get(m.id) ?? [];
                  if (atts.length === 0) return null;
                  return (
                    <ul
                      className="mt-1 flex flex-wrap gap-2"
                      data-testid={`message-attachments-${m.id}`}
                    >
                      {atts.map((a) =>
                        a.href && isImageAttachmentMime(a.mimeType) ? (
                          <li key={a.id}>
                            {/* Image opens full-size in a new tab through the app's
                                attachment door, which re-checks access every time. */}
                            <a
                              href={a.href}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={a.href}
                                alt={a.fileName}
                                loading="lazy"
                                className="max-h-48 max-w-full rounded-md border border-ink-600 object-contain"
                              />
                            </a>
                          </li>
                        ) : (
                          <li key={a.id}>
                            {a.href ? (
                              <a
                                href={a.href}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-ink-500 px-3 py-2 text-xs font-medium text-brand-blue transition-colors hover:border-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                              >
                                {a.fileName}
                                <span className="text-meta text-text-muted">
                                  ({Math.max(1, Math.round(a.fileSizeBytes / 1024))} KB)
                                </span>
                              </a>
                            ) : (
                              <span className="inline-flex items-center rounded-md border border-ink-600 px-3 py-2 text-xs text-text-muted">
                                {t("attachmentUnavailable")}
                              </span>
                            )}
                          </li>
                        ),
                      )}
                    </ul>
                  );
                })()}
              </li>
            );
          })}
        </ol>
      )}

      <CommunicationComposer
        conversationId={conversationId}
        locale={locale}
        defaultWriteLanguage={defaultWriteLanguage}
        teamOfferId={offerContext ? (offerParam ?? null) : null}
      />
    </div>
  );
}

/** A message's text as the viewer reads it — awaited INSIDE its Suspense
 *  boundary, so a slow translation never holds the conversation back. */
async function ViewerMessageText({
  m,
  viewerTexts,
  t,
}: {
  m: { id: string; body: string };
  viewerTexts: Promise<ReadonlyMap<string, ViewerText>>;
  t: Awaited<ReturnType<typeof getTranslations<"communication">>>;
}) {
  const vt = (await viewerTexts).get(m.id) ?? {
    text: m.body,
    kind: "original" as const,
    state: "unknown_language" as const,
    unavailable: null,
    languageBadge: null,
    original: m.body,
    provider: null,
  };
  return (
    <>
      {vt.languageBadge ? (
        <span
          className="self-start rounded-sm border border-ink-500 px-1.5 py-0.5 font-mono text-meta uppercase tracking-label text-text-muted"
          data-testid={`message-lang-${m.id}`}
          data-kind={vt.kind}
          data-state={vt.state}
          data-unavailable={vt.unavailable ?? undefined}
        >
          {vt.kind === "translated"
            ? t("translatedFrom", { lang: vt.languageBadge.toUpperCase() })
            : vt.state === "original_foreign"
              ? t("translationUnavailable", { lang: vt.languageBadge.toUpperCase() })
              : t("originalLanguage", { lang: vt.languageBadge.toUpperCase() })}
        </span>
      ) : null}
      {vt.text.length > 0 ? (
        <p
          className="whitespace-pre-wrap text-sm leading-relaxed text-text-primary"
          data-testid={`message-text-${m.id}`}
          data-kind={vt.kind}
        >
          {vt.text}
        </p>
      ) : null}
      {vt.kind === "translated" ? (
        <details
          className="text-meta text-text-muted"
          data-testid={`message-original-${m.id}`}
        >
          <summary className="cursor-pointer font-mono uppercase tracking-label">
            {t("showOriginal", { lang: (vt.languageBadge ?? "").toUpperCase() })}
          </summary>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-text-secondary">
            {vt.original}
          </p>
        </details>
      ) : null}
    </>
  );
}

/**
 * The whole presence above opens that person's page when the viewer may
 * already read them; otherwise nothing is laid over it.
 */
async function CounterpartyDoor({
  supabase,
  viewerId,
  conversation,
  name,
}: {
  supabase: SupabaseClient;
  viewerId: string;
  conversation: { id: string; kind: string };
  name: string;
}) {
  if (conversation.kind !== "direct") return null;
  const { data } = await asAny(supabase)
    .from("conversation_participants")
    .select("profile_id")
    .eq("conversation_id", conversation.id)
    .is("revoked_at", null)
    .neq("profile_id", viewerId);
  const others = ((data ?? []) as { profile_id: string }[]).map((r) => r.profile_id);
  const href = others.length === 1 ? (await readPersonHrefs(supabase, others)).get(others[0]!) : undefined;
  if (!href) return null;
  return (
    <Link
      href={href as "/dashboard"}
      aria-label={name}
      className={CARD_LINK_CLASS}
      data-testid="thread-counterparty-open"
    />
  );
}

/** The participants panel (creator or admin), streamed on its own. */
async function ParticipantsSection({
  supabase,
  viewerId,
  conversation,
  locale,
}: {
  supabase: SupabaseClient;
  viewerId: string;
  conversation: { id: string; created_by: string };
  locale: string;
}) {
  const view = await readConversationParticipants(supabase, viewerId, conversation);
  // Only a person the viewer already sees by name here can become a link.
  const personHrefs = await readPersonHrefs(
    supabase,
    [...view.participants, ...view.former].filter((p) => p.name !== null && !p.isSelf).map((p) => p.profileId),
  );
  return (
    <ConversationParticipants
      conversationId={conversation.id}
      locale={locale}
      participants={view.participants}
      former={view.former}
      candidates={view.candidates}
      personHrefs={Object.fromEntries(personHrefs)}
    />
  );
}

/** Until the viewer's rendering arrives: the original, as written. */
function OriginalMessageText({ id, body }: { id: string; body: string }) {
  if (body.length === 0) return null;
  return (
    <p
      className="whitespace-pre-wrap text-sm leading-relaxed text-text-primary"
      data-testid={`message-text-${id}`}
      data-kind="original"
    >
      {body}
    </p>
  );
}

