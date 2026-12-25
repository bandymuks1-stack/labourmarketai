"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { requestWorkerConversationAction } from "@/lib/communication/request-worker-conversation";
import { useDisplayedWorkspaceId } from "@/components/app/workspace/displayed-workspace-field";
import { Button } from "@/components/ui/Button";

/**
 * Step 4A — "Request to communicate" on a scouting candidate. Sends only the
 * (safe) requestId + workerId; the worker's profile/identity is resolved
 * server-side and never reaches this component. Honest states only: opening,
 * opened (waiting for the worker's reply — NOT an acceptance), or an error
 * reason. No contact is ever shown. Renders nothing actionable unless the
 * worker is contactable (the parent passes canContact, the server re-checks).
 */
export function RequestCommunicationButton({
  locale,
  requestId,
  workerId,
  labels,
}: {
  locale: string;
  requestId: string;
  workerId: string;
  labels: {
    button: string;
    opening: string;
    opened: string;
    view: string;
    error: string;
    /** Honest bounded-budget note (Wagon 1) — shown when the daily
     *  conversation-request limit is reached, instead of a generic error. */
    limitReached: string;
  };
}) {
  const router = useRouter();
  const tRecheck = useTranslations("candidatePipeline.recheck");
  const expectedWorkspaceId = useDisplayedWorkspaceId();
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "opened"; conversationId: string }
    | { kind: "rate_limited" }
    | { kind: "withdrew" }
    | { kind: "interest_unreadable" }
    | { kind: "error" }
  >({ kind: "idle" });

  function onRequest() {
    setState({ kind: "idle" });
    startTransition(async () => {
      const res = await requestWorkerConversationAction({
        locale,
        requestId,
        workerId,
        expectedWorkspaceId,
      });
      if (res.ok) {
        setState({ kind: "opened", conversationId: res.conversationId });
      } else if (res.reason === "rate_limited") {
        setState({ kind: "rate_limited" });
      } else if (res.reason === "worker_unavailable") {
        setState({ kind: "withdrew" });
      } else if (res.reason === "interest_unreadable") {
        setState({ kind: "interest_unreadable" });
      } else {
        setState({ kind: "error" });
      }
    });
  }

  if (state.kind === "opened") {
    return (
      <div className="flex flex-wrap items-center gap-2 text-meta">
        <span className="text-state-success">{labels.opened}</span>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => router.push(`/${locale}/dashboard/communication/${state.conversationId}`)}
          className="min-h-11 w-fit"
        >
          {labels.view}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={onRequest}
        disabled={pending}
        data-testid={`request-communication-${workerId}`}
        className="min-h-11 w-fit"
      >
        {pending ? labels.opening : labels.button}
      </Button>
      {state.kind === "rate_limited" ? (
        <span className="text-meta text-state-warning" data-testid="request-communication-limit">
          {labels.limitReached}
        </span>
      ) : null}
      {state.kind === "withdrew" || state.kind === "interest_unreadable" ? (
        <span className="text-meta text-state-warning" data-testid="request-communication-refused">
          {tRecheck(state.kind === "withdrew" ? "notAvailable" : "interestUnread")}
        </span>
      ) : null}
      {state.kind === "error" ? (
        <span className="text-meta text-state-danger">{labels.error}</span>
      ) : null}
    </div>
  );
}
