import { useTranslations } from "next-intl";

import type { EngagementRow } from "@/lib/engagements/engagements-result-contract";

export function EngagementReadback({ row }: { row: EngagementRow }) {
  const t = useTranslations("conversation.results");
  const ended = row.status === "ended";

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="text-basis font-semibold text-text-primary">
          {/* An unreadable counterparty is stated, never replaced by an id. */}
          {row.counterpartyName ?? t("engagementsUnknownParty")}
        </span>
        <span
          className="font-mono text-meta uppercase tracking-label text-text-muted"
          data-testid={`engagement-status-${row.engagementId}`}
          data-status={row.status}
        >
          {ended ? t("engagementsStatusEnded") : t("engagementsStatusActive")}
        </span>
      </div>

      <dl className="flex flex-col gap-1 text-support">
        <Row label={t("engagementsStarted")} value={row.startedAt.slice(0, 10)} />
        {/* Only the STORED value. An ended row without one shows no date
            rather than a guessed one. */}
        {ended && row.endedAt && (
          <Row
            label={t("engagementsEndedOn")}
            value={row.endedAt.slice(0, 10)}
            testId={`engagement-ended-at-${row.engagementId}`}
          />
        )}
      </dl>
    </>
  );
}

function Row({
  label,
  value,
  testId,
}: {
  label: string;
  value: string;
  testId?: string;
}) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-text-muted">{label}</dt>
      <dd className="text-text-primary" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}
