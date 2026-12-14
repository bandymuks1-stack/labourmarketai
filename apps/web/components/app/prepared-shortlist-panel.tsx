"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { StatusChip } from "@/components/app/status-chip";
import { savePreparedShortlistAction } from "@/lib/scouting/scouting-actions";

/**
 * The PREPARED SHORTLIST on a need's scouting page: the people the platform
 * picked as the best fit that the company has not decided on yet, saved to
 * the shortlist in one click (draft -> confirm). The selection is made on the
 * server (lib/scouting/prepared-shortlist.ts) and selected again when the
 * company confirms; this component only shows it and asks once. Each
 * decision stays editable on the candidate's own card below.
 */
export interface PreparedShortlistRow {
  readonly workerId: string;
  /** The name the page already shows for this person (anonymised handle
   *  unless the database released the applicant's name). */
  readonly name: string;
  readonly profession: string | null;
  /** Localised fit verdict ("Strong fit" / "Possible fit"). */
  readonly fit: string;
  /** Up to two localised reasons the engine gave. */
  readonly reasons: readonly string[];
}

export function PreparedShortlistPanel({
  locale,
  requestId,
  rows,
  labels,
}: {
  locale: string;
  requestId: string;
  rows: readonly PreparedShortlistRow[];
  labels: {
    readonly title: string;
    readonly body: string;
    readonly confirm: string;
    readonly editable: string;
    /** Already formatted for rows.length people. */
    readonly done: string;
    readonly partial: string;
    readonly closed: string;
    readonly error: string;
  };
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  // After a confirm the refreshed page proposes nobody new; the result line
  // stays until the company leaves the page, then the panel is gone.
  if (rows.length === 0 && message === null) return null;

  function confirm() {
    setMessage(null);
    startTransition(async () => {
      const res = await savePreparedShortlistAction(
        locale,
        requestId,
        rows.map((r) => r.workerId),
      );
      if (res.kind === "ok" && res.failed === 0 && res.dropped === 0) {
        setMessage({ tone: "ok", text: labels.done });
        router.refresh();
      } else if (res.kind === "ok") {
        // Some were decided on meanwhile or no longer fit: the fresh page
        // below is the truth, so say so and refresh it.
        setMessage({ tone: res.saved > 0 ? "ok" : "error", text: labels.partial });
        router.refresh();
      } else if (res.kind === "closed") {
        setMessage({ tone: "error", text: labels.closed });
      } else {
        setMessage({ tone: "error", text: labels.error });
      }
    });
  }

  return (
    <Card compact className="flex flex-col gap-3" data-testid="prepared-shortlist">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold text-text-primary">{labels.title}</h2>
        {rows.length > 0 ? (
          <p className="text-sm leading-relaxed text-text-secondary">{labels.body}</p>
        ) : null}
      </div>
      {rows.length > 0 ? (
        <>
          <ul className="flex flex-col gap-2" data-testid="prepared-shortlist-rows">
            {rows.map((r) => (
              <li
                key={r.workerId}
                className="flex flex-wrap items-center gap-2 text-sm text-text-primary"
                data-testid={`prepared-shortlist-row-${r.workerId}`}
              >
                <span className="font-semibold">{r.name}</span>
                {r.profession ? <span className="text-text-secondary">{r.profession}</span> : null}
                <StatusChip variant="success">{r.fit}</StatusChip>
                {r.reasons.map((reason) => (
                  <span key={reason} className="text-meta text-text-muted">
                    {reason}
                  </span>
                ))}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={confirm}
              loading={pending}
              disabled={pending}
              data-testid="prepared-shortlist-confirm"
            >
              {labels.confirm}
            </Button>
            <p className="text-meta text-text-muted">{labels.editable}</p>
          </div>
        </>
      ) : null}
      {message ? (
        <p
          role="status"
          className={message.tone === "ok" ? "text-sm text-state-success" : "text-sm text-state-warning"}
          data-testid="prepared-shortlist-result"
        >
          {message.text}
        </p>
      ) : null}
    </Card>
  );
}
