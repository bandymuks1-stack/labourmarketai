import { ArrowLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { ExperienceDisputeItem } from "@/components/app/experience-dispute-item";
import { ExperienceModerationItem } from "@/components/app/experience-moderation-item";
import { ExperienceResponseModerationItem } from "@/components/app/experience-response-moderation-item";
import { PageTitle } from "@/components/app/premium/page-title";
import { CardRail } from "@/components/navigation/card-rail";
import { Link } from "@/lib/i18n/navigation";
import { listDisputeQueue, listModerationQueue, listResponseQueue } from "@/lib/trust/experience-records";

export const EXPERIENCE_QUEUES = [
  { id: "experience-disputes", labelKey: "experience.moderation.disputeQueueTitle", iconKey: "shieldCheck" },
  { id: "experience-responses", labelKey: "experience.moderation.responseQueueTitle", iconKey: "messagesSquare" },
  { id: "experience-records", labelKey: "experience.moderation.queueTitle", iconKey: "clipboardList" },
] as const;

type ExperienceQueue = (typeof EXPERIENCE_QUEUES)[number];

export function selectedExperienceQueue(value: unknown): ExperienceQueue | undefined {
  return EXPERIENCE_QUEUES.find((queue) => queue.id === value);
}

/** Home and queue screens use the same links inside the guarded admin route. */
export async function ExperienceQueueLinks({ current }: { current?: ExperienceQueue }) {
  const t = await getTranslations();
  const title = t("experience.panel.title");
  const cards = EXPERIENCE_QUEUES.filter((queue) => queue.id !== current?.id).map((queue) => ({
    id: queue.id,
    label: t(queue.labelKey),
    iconKey: queue.iconKey,
    href: `/dashboard/admin?view=${queue.id}`,
  }));
  return (
    <nav id="experience-queues" aria-label={title} className={`flex min-w-0 scroll-mt-20 flex-col ${current ? "gap-3" : "lm-queue-directory gap-1 sm:gap-3"}`}>
      <h2 className="font-display text-lg font-semibold text-text-primary">{title}</h2>
      <CardRail
        label={title}
        cards={cards}
        size="compact"
        layout="grid"
        prevLabel={t("common.nav.previous")}
        nextLabel={t("common.nav.next")}
        testId="admin-experience-queue-links"
      />
    </nav>
  );
}

type ItemQuery = string | string[] | undefined;

export async function ExperienceModerationPanel({ view, item }: { view: ExperienceQueue; item?: ItemQuery }) {
  const t = await getTranslations();
  const backHref = item === undefined ? "/dashboard/admin#experience-queues" : `/dashboard/admin?view=${view.id}`;
  const backLabel = t(item === undefined ? "auth.dashboard.tabs.adminPlatform" : view.labelKey);
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="admin-experience-moderation">
      <Link
        href={backHref}
        prefetch={false}
        data-testid="admin-experience-back"
        className="inline-flex min-h-11 w-fit items-center gap-2 rounded-md px-2 text-sm font-medium text-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {backLabel}
      </Link>
      <PageTitle>{t(view.labelKey)}</PageTitle>
      {view.id === "experience-disputes" && <DisputeQueue item={item} />}
      {view.id === "experience-responses" && <ResponseQueue item={item} />}
      {view.id === "experience-records" && <RecordQueue item={item} />}
      <ExperienceQueueLinks current={view} />
    </div>
  );
}

/** Item links select only from the bounded queue the operator has already been allowed to read. */
async function QueueItems<Row extends { id: string; body: string }>({
  rows, item, view, emptyLabel, render,
}: {
  rows: readonly Row[];
  item: ItemQuery;
  view: ExperienceQueue["id"];
  emptyLabel: string;
  render: (row: Row) => ReactNode;
}) {
  const t = await getTranslations();
  if (item !== undefined) {
    const id = typeof item === "string" ? item.toLowerCase() : null;
    const row = rows.find((candidate) => candidate.id === id);
    return row ? render(row) : (
      <p role="status" data-testid="experience-queue-item-not-listed">{t("experience.moderation.itemNotListed")}</p>
    );
  }
  if (!rows.length) return <p className="text-sm text-text-secondary">{emptyLabel}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((row) => (
        <li key={row.id}>
          <Link
            href={`/dashboard/admin?view=${view}&item=${row.id}`}
            prefetch={false}
            data-testid="experience-queue-item-link"
            className="flex min-h-11 items-center justify-between gap-3 rounded-md border border-border-subtle px-3 py-2 text-sm text-text-primary hover:border-brand-blue focus-visible:ring-2 focus-visible:ring-brand-blue"
          >
            <span className="break-words [overflow-wrap:anywhere]">
              {row.body.length > 120 ? `${row.body.slice(0, 120)}…` : row.body}
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0" />
          </Link>
        </li>
      ))}
    </ul>
  );
}

async function RecordQueue({ item }: { item: ItemQuery }) {
  const [queue, t] = await Promise.all([listModerationQueue(), getTranslations("experience")]);
  return (
    <section aria-label={t("moderation.queueTitle")} data-testid="experience-moderation-queue">
      {queue.state !== "list" ? (
        <p role="status" data-readiness={queue.state} data-testid="experience-moderation-unavailable">
          {t("moderation.unavailable")}
        </p>
      ) : (
        <QueueItems
          view="experience-records"
          rows={queue.aboutMe}
          item={item}
          emptyLabel={t("moderation.queueEmpty")}
          render={(r) => (
            <ExperienceModerationItem
              id={r.id}
              sentiment={r.sentiment}
              body={r.body}
              moderationStatus={r.moderationStatus}
              disputeStatus={r.disputeStatus}
              interactionKind={r.interactionKind}
              subjectType={r.subjectType}
              authorSide={r.authorSide}
              conflict={r.conflict}
            />
          )}
        />
      )}
    </section>
  );
}

async function DisputeQueue({ item }: { item: ItemQuery }) {
  const [disputes, t] = await Promise.all([listDisputeQueue(), getTranslations("experience")]);
  const now = new Date().toISOString();
  return (
    <section aria-label={t("moderation.disputeQueueTitle")} data-testid="experience-dispute-queue">
      {disputes.state !== "list" ? (
        <p role="status" data-readiness={disputes.state} data-testid="experience-dispute-queue-unavailable">
          {t("moderation.unavailable")}
        </p>
      ) : (
        <QueueItems
          view="experience-disputes"
          rows={disputes.aboutMe}
          item={item}
          emptyLabel={t("moderation.disputeQueueEmpty")}
          render={(r) => (
            <ExperienceDisputeItem
              id={r.id}
              sentiment={r.sentiment}
              body={r.body}
              moderationStatus={r.moderationStatus}
              disputeStatus={r.disputeStatus}
              disputeReason={r.disputeReason}
              stepAt={r.disputeStepAt}
              now={now}
              conflict={r.conflict}
            />
          )}
        />
      )}
    </section>
  );
}

async function ResponseQueue({ item }: { item: ItemQuery }) {
  const [responses, t] = await Promise.all([listResponseQueue(), getTranslations("experience")]);
  return (
    <section aria-label={t("moderation.responseQueueTitle")} data-testid="experience-response-queue" data-readiness={responses.state}>
      {responses.state !== "list" ? (
        <p role="status">{t("moderation.unavailable")}</p>
      ) : (
        <QueueItems
          view="experience-responses"
          rows={responses.items}
          item={item}
          emptyLabel={t("moderation.responseQueueEmpty")}
          render={(r) => (
            <ExperienceResponseModerationItem
              id={r.id}
              body={r.body}
              moderationStatus={r.moderationStatus}
              recordBody={r.recordBody}
              conflict={r.conflict}
            />
          )}
        />
      )}
    </section>
  );
}
