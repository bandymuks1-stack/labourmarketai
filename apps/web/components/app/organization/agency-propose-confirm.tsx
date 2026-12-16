"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useFormStatus } from "react-dom";
import { MessageSquare } from "lucide-react";

import { submitOfferAction, type BridgeActionState } from "@/lib/agency/bridge-actions";
import { Button } from "@/components/ui/Button";
import { DisplayedWorkspaceField } from "@/components/app/workspace/displayed-workspace-field";
import { openAgencyConnectionConversationAction } from "@/lib/agency/bridge-conversation";

export interface AgencyProposeLabels {
  /** "Propose {worker}" — already filled in by the server. */
  readonly prepare: string;
  /** "Propose {worker} for {need}? The client sees the proposal." */
  readonly confirmQuestion: string;
  readonly confirm: string;
  readonly cancel: string;
  readonly working: string;
  readonly done: string;
  readonly refused: string;
  readonly rateLimited: string;
  readonly failed: string;
}

const IDLE: BridgeActionState = { status: "idle" };

/**
 * PREPARE → CONFIRM for the home's "propose this person" step. The first
 * click only PREPARES (states who goes to which need); nothing is written
 * until the person confirms. The write is the ONE existing offer action
 * (`submitOfferAction` — the partners page's and the chat's same path, with
 * its abuse limits, roster check and client notification). No second path.
 */
export function AgencyProposeConfirm({
  shareId,
  workerId,
  labels,
}: {
  readonly shareId: string;
  readonly workerId: string;
  readonly labels: AgencyProposeLabels;
}) {
  const [prepared, setPrepared] = useState(false);
  const [state, action, pending] = useActionState(submitOfferAction, IDLE);
  const router = useRouter();
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (prepared) confirmRef.current?.focus();
  }, [prepared]);
  useEffect(() => {
    // The home re-reads: the need leaves "to fill" and the pipeline moves.
    if (state.status === "ok") router.refresh();
  }, [state, router]);

  if (state.status === "ok") {
    return (
      <p role="status" className="text-sm text-state-success" data-testid="agency-business-propose-done">
        {labels.done}
      </p>
    );
  }

  const failure =
    state.status === "idle"
      ? null
      : state.status === "forbidden" || state.status === "not-found" || state.status === "invalid"
        ? labels.refused
        : state.status === "rate-limited"
          ? labels.rateLimited
          : labels.failed;

  return (
    <div className="flex flex-col gap-2">
      {!prepared ? (
        <Button
          type="button"
          variant="primary"
          size="sm"
          className="min-h-11 w-fit"
          onClick={() => setPrepared(true)}
          data-testid="agency-business-propose-prepare"
        >
          {labels.prepare}
        </Button>
      ) : (
        <form action={action} className="flex flex-col gap-2" data-testid="agency-business-propose-confirm">
          <input type="hidden" name="shareId" value={shareId} />
          <input type="hidden" name="workerId" value={workerId} />
          <p className="text-sm text-text-primary">{labels.confirmQuestion}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              ref={confirmRef}
              type="submit"
              variant="primary"
              size="sm"
              className="min-h-11"
              disabled={pending}
              data-testid="agency-business-propose-submit"
            >
              {pending ? labels.working : labels.confirm}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-11"
              disabled={pending}
              onClick={() => setPrepared(false)}
            >
              {labels.cancel}
            </Button>
          </div>
        </form>
      )}
      {failure ? (
        <p role="alert" className="text-sm text-state-danger">
          {failure}
        </p>
      ) : null}
    </div>
  );
}

function FollowUpSubmit({ label }: { readonly label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="secondary" size="sm" className="min-h-11 w-fit" disabled={pending} aria-busy={pending || undefined}>
      <MessageSquare className="h-4 w-4" aria-hidden /> {label}
    </Button>
  );
}

/**
 * FOLLOW UP an unanswered proposal: opens the conversation with the client
 * through the existing `openAgencyConnectionConversationAction`, which
 * re-verifies the active connection and the caller's side server-side and
 * lands on the conversation (or on the messages list's honest notice).
 */
export function AgencyFollowUpForm({
  connectionId,
  locale,
  label,
}: {
  readonly connectionId: string;
  readonly locale: string;
  readonly label: string;
}) {
  return (
    <form action={openAgencyConnectionConversationAction}>
      <DisplayedWorkspaceField />
      <input type="hidden" name="connectionId" value={connectionId} />
      <input type="hidden" name="locale" value={locale} />
      <FollowUpSubmit label={label} />
    </form>
  );
}
